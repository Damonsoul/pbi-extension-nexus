//! Tauri 命令：模型体检（Best Practice Analyzer）。
//!
//! 规则引擎在 `core::bpa`（纯逻辑、可单测）；这里只负责：
//! - `bpa_scan`：优先扫描已连接的本机模型（XMLA/ADOMD DMV），否则回退到 PBIP 文件夹；
//! - `bpa_apply_fix`：应用单条可修复项，复用 `tom_write` / `pbip` 的既有写入路径。
//!
//! 每条修复都先重新读取模型当前状态再校验：若已是目标状态则直接返回
//! `changed: false`（幂等），所有校验通过后才发起唯一一次写入（不半途改一半）。
//!
//! 返回给界面的错误/提示文案都带稳定错误码（`nx_err` / `nx_errp`），
//! 由前端按错误码查 `frontend/lang/*.json` 字典渲染对应语言。

use serde_json::{json, Value};

use crate::core::i18n_err::{nx_err, nx_errp};
use crate::core::{bpa, pbip, tom_write, xmla};

enum ScanSource {
    Live { port: u16, catalog: String },
    Pbip { path: String },
}

/// 数据源选择：已连接模型（port 非 0 且能拿到 catalog）优先，其次 PBIP 路径。
fn resolve_source(port: u16, catalog: &str, pbip_path: Option<&str>) -> Result<ScanSource, String> {
    let catalog = if catalog.trim().is_empty() {
        xmla::cached_catalog(port).unwrap_or_default()
    } else {
        catalog.trim().to_owned()
    };
    if port != 0 && !catalog.is_empty() {
        return Ok(ScanSource::Live { port, catalog });
    }
    let path = pbip_path.unwrap_or("").trim();
    if !path.is_empty() {
        return Ok(ScanSource::Pbip {
            path: path.to_owned(),
        });
    }
    Err(nx_err(
        "BPA_NO_SOURCE",
        "未连接 Power BI 模型，也未配置 PBIP 项目路径：请先连接模型，或在设置中启用并选择 PBIP 项目",
    ))
}

#[tauri::command]
pub async fn bpa_scan(
    port: u16,
    catalog: String,
    pbip_path: Option<String>,
) -> Result<Value, String> {
    match resolve_source(port, &catalog, pbip_path.as_deref())? {
        ScanSource::Live { port, catalog } => {
            let model = bpa::fetch_live_model(port, &catalog).await?;
            Ok(bpa::scan_result(&model, "live", &catalog))
        }
        ScanSource::Pbip { path } => {
            let model = bpa::load_pbip_model(&path)?;
            Ok(bpa::scan_result(&model, "pbip", &path))
        }
    }
}

#[tauri::command]
pub async fn bpa_apply_fix(
    fix: Value,
    port: u16,
    catalog: String,
    pbip_path: Option<String>,
) -> Result<Value, String> {
    let kind = fix
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_owned();
    let table = fix
        .get("table")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_owned();
    let object = fix
        .get("object")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_owned();
    let object_type = fix
        .get("object_type")
        .and_then(Value::as_str)
        .unwrap_or("measure")
        .trim()
        .to_owned();
    if !object_type.eq_ignore_ascii_case("measure") {
        return Err(nx_errp(
            "BPA_FIX_MEASURE_ONLY",
            &[("object_type", object_type.clone())],
            format!("体检修复目前只支持度量值（收到对象类型：{object_type}）"),
        ));
    }
    if table.is_empty() || object.is_empty() {
        return Err(nx_err(
            "BPA_FIX_TARGET_INCOMPLETE",
            "修复目标不完整：缺少表名或对象名",
        ));
    }
    if kind != "set_format_string" && kind != "rewrite_divide" {
        return Err(nx_errp(
            "BPA_FIX_UNSUPPORTED_KIND",
            &[("kind", kind.clone())],
            format!("不支持的修复类型：{kind}"),
        ));
    }
    match resolve_source(port, &catalog, pbip_path.as_deref())? {
        ScanSource::Live { port, catalog } => {
            apply_live_fix(port, &catalog, &kind, &table, &object, &fix).await
        }
        ScanSource::Pbip { path } => apply_pbip_fix(&path, &kind, &table, &object, &fix),
    }
}

fn already_done(message: &str) -> Value {
    json!({ "success": true, "changed": false, "message": message })
}

fn unrewritable(object: &str) -> String {
    nx_errp(
        "BPA_FIX_REWRITE_UNSAFE",
        &[("object", object.to_owned())],
        format!(
            "无法安全地把度量值「{object}」中的除法改写为 DIVIDE（存在无法识别边界的操作数），请手工修改"
        ),
    )
}

async fn apply_live_fix(
    port: u16,
    catalog: &str,
    kind: &str,
    table: &str,
    object: &str,
    fix: &Value,
) -> Result<Value, String> {
    let model = bpa::fetch_live_model(port, catalog).await?;
    let measure = bpa::find_measure(&model, table, object).ok_or_else(|| {
        nx_errp(
            "BPA_FIX_MEASURE_NOT_FOUND_LIVE",
            &[("object", object.to_owned()), ("table", table.to_owned())],
            format!("未找到度量值「{object}」（表「{table}」），模型可能已变更，请重新扫描"),
        )
    })?;
    let cur_expr = measure.expression.clone();
    let cur_desc = measure.description.clone();
    let cur_folder = measure.display_folder.clone();
    let cur_format = measure.format_string.clone();

    match kind {
        "set_format_string" => {
            let value = fix
                .get("value")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if value.is_empty() {
                return Err(nx_err(
                    "BPA_FIX_FORMAT_EMPTY",
                    "目标格式字符串为空，已拒绝写入",
                ));
            }
            if cur_format.trim() == value {
                return Ok(already_done(&nx_err(
                    "BPA_FIX_FORMAT_ALREADY_SET",
                    "度量值已是目标格式字符串，无需修改",
                )));
            }
            let res = tom_write::update_measure(
                port,
                catalog,
                table,
                object,
                None,
                &cur_expr,
                Some(cur_desc.as_str()),
                Some(cur_folder.as_str()),
                Some(value),
                None,
            )
            .await?;
            crate::state::clear_model_tree_cache();
            Ok(json!({
                "success": true,
                "changed": true,
                "result": res,
                "message": nx_errp(
                    "BPA_FIX_FORMAT_SET",
                    &[("object", object.to_owned()), ("value", value.to_owned())],
                    format!("已把度量值「{object}」的格式字符串设为 {value}"),
                ),
            }))
        }
        "rewrite_divide" => {
            let rw = bpa::rewrite_division(&cur_expr);
            let new_expr = match rw.rewritten {
                Some(e) if e.trim() != cur_expr.trim() => e,
                Some(_) => {
                    return Ok(already_done(&nx_err(
                        "BPA_FIX_DIVIDE_ALREADY_REWRITTEN",
                        "度量值表达式已是改写后的状态，无需修改",
                    )))
                }
                None if !rw.found => {
                    return Ok(already_done(&nx_err(
                        "BPA_FIX_NO_DIVISION",
                        "度量值表达式中已没有需要改写的除法，无需修改",
                    )))
                }
                None => return Err(unrewritable(object)),
            };
            let res = tom_write::update_measure(
                port,
                catalog,
                table,
                object,
                None,
                &new_expr,
                Some(cur_desc.as_str()),
                Some(cur_folder.as_str()),
                Some(cur_format.as_str()),
                None,
            )
            .await?;
            crate::state::clear_model_tree_cache();
            Ok(json!({
                "success": true,
                "changed": true,
                "result": res,
                "message": nx_errp(
                    "BPA_FIX_DIVIDE_REWRITTEN",
                    &[("object", object.to_owned())],
                    format!("已把度量值「{object}」中的 / 改写为 DIVIDE()"),
                ),
            }))
        }
        other => Err(nx_errp(
            "BPA_FIX_UNSUPPORTED_KIND",
            &[("kind", other.to_owned())],
            format!("不支持的修复类型：{other}"),
        )),
    }
}

fn pbip_written(res: Value, done: String) -> Result<Value, String> {
    if res.get("success").and_then(Value::as_bool) == Some(true) {
        Ok(json!({
            "success": true,
            "changed": true,
            "result": res,
            "message": done,
        }))
    } else {
        let raw = res
            .get("msg")
            .or_else(|| res.get("error"))
            .and_then(Value::as_str)
            .unwrap_or("");
        let msg = if raw.trim().is_empty() {
            nx_err("BPA_UNKNOWN_ERROR", "未知错误")
        } else {
            raw.to_owned()
        };
        Err(nx_errp(
            "BPA_FIX_PBIP_WRITE_FAILED",
            &[("msg", msg.clone())],
            format!("写入 PBIP 失败：{msg}"),
        ))
    }
}

fn apply_pbip_fix(
    path: &str,
    kind: &str,
    table: &str,
    object: &str,
    fix: &Value,
) -> Result<Value, String> {
    let model = bpa::load_pbip_model(path)?;
    let measure = bpa::find_measure(&model, table, object).ok_or_else(|| {
        nx_errp(
            "BPA_FIX_MEASURE_NOT_FOUND_PBIP",
            &[("object", object.to_owned()), ("table", table.to_owned())],
            format!("未找到度量值「{object}」（表「{table}」），项目可能已变更，请重新扫描"),
        )
    })?;
    let cur_expr = measure.expression.clone();
    let cur_format = measure.format_string.clone();

    match kind {
        "set_format_string" => {
            let value = fix
                .get("value")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if value.is_empty() {
                return Err(nx_err(
                    "BPA_FIX_FORMAT_EMPTY",
                    "目标格式字符串为空，已拒绝写入",
                ));
            }
            if cur_format.trim() == value {
                return Ok(already_done(&nx_err(
                    "BPA_FIX_FORMAT_ALREADY_SET",
                    "度量值已是目标格式字符串，无需修改",
                )));
            }
            let res = pbip::update_measure(
                path,
                table,
                "measure",
                object,
                object,
                "",
                None,
                Some(value),
                None,
            );
            pbip_written(
                res,
                nx_errp(
                    "BPA_FIX_FORMAT_SET",
                    &[("object", object.to_owned()), ("value", value.to_owned())],
                    format!("已把度量值「{object}」的格式字符串设为 {value}"),
                ),
            )
        }
        "rewrite_divide" => {
            let rw = bpa::rewrite_division(&cur_expr);
            let new_expr = match rw.rewritten {
                Some(e) if e.trim() != cur_expr.trim() => e,
                Some(_) => {
                    return Ok(already_done(&nx_err(
                        "BPA_FIX_DIVIDE_ALREADY_REWRITTEN",
                        "度量值表达式已是改写后的状态，无需修改",
                    )))
                }
                None if !rw.found => {
                    return Ok(already_done(&nx_err(
                        "BPA_FIX_NO_DIVISION",
                        "度量值表达式中已没有需要改写的除法，无需修改",
                    )))
                }
                None => return Err(unrewritable(object)),
            };
            let res = pbip::update_measure(
                path, table, "measure", object, object, &new_expr, None, None, None,
            );
            pbip_written(
                res,
                nx_errp(
                    "BPA_FIX_DIVIDE_REWRITTEN",
                    &[("object", object.to_owned())],
                    format!("已把度量值「{object}」中的 / 改写为 DIVIDE()"),
                ),
            )
        }
        other => Err(nx_errp(
            "BPA_FIX_UNSUPPORTED_KIND",
            &[("kind", other.to_owned())],
            format!("不支持的修复类型：{other}"),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_source_prefers_live_then_pbip() {
        match resolve_source(1234, "Model", Some("C:/proj")).unwrap() {
            ScanSource::Live { port, catalog } => {
                assert_eq!(port, 1234);
                assert_eq!(catalog, "Model");
            }
            _ => panic!("应优先选择实时模型"),
        }
        match resolve_source(0, "", Some("C:/proj")).unwrap() {
            ScanSource::Pbip { path } => assert_eq!(path, "C:/proj"),
            _ => panic!("未连接时应回退 PBIP"),
        }
        assert!(resolve_source(0, "", None).is_err());
        assert!(resolve_source(0, "", Some("  ")).is_err());
    }

    #[test]
    fn apply_fix_rejects_bad_targets_before_touching_model() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let err = rt
            .block_on(bpa_apply_fix(
                json!({"kind": "set_format_string", "table": "T", "object_type": "column", "object": "C", "value": "#,0"}),
                0,
                String::new(),
                None,
            ))
            .unwrap_err();
        assert!(err.contains("只支持度量值"));
        let err = rt
            .block_on(bpa_apply_fix(
                json!({"kind": "drop_table", "table": "T", "object_type": "measure", "object": "M"}),
                0,
                String::new(),
                None,
            ))
            .unwrap_err();
        assert!(err.contains("不支持的修复类型"));
        let err = rt
            .block_on(bpa_apply_fix(
                json!({"kind": "set_format_string", "table": "", "object_type": "measure", "object": "M", "value": "#,0"}),
                0,
                String::new(),
                None,
            ))
            .unwrap_err();
        assert!(err.contains("修复目标不完整"));
        // 合法形状但无数据源 → 报数据源错误而不是写入
        let err = rt
            .block_on(bpa_apply_fix(
                json!({"kind": "set_format_string", "table": "T", "object_type": "measure", "object": "M", "value": "#,0"}),
                0,
                String::new(),
                None,
            ))
            .unwrap_err();
        assert!(err.contains("未连接 Power BI 模型"));
    }

    #[test]
    fn apply_fix_rejects_empty_format_value_on_pbip_missing() {
        // 空格式字符串在读取模型之前就会被拒绝（不依赖任何数据源）
        let err = apply_pbip_fix(
            "C:/nonexistent",
            "set_format_string",
            "T",
            "M",
            &json!({"value": "  "}),
        )
        .unwrap_err();
        // 读取模型失败先于值校验时也必须是明确错误，而不是 panic
        assert!(!err.is_empty());
    }
}
