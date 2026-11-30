//! 时间智能度量值生成引擎：移植 Bravo/SQLBI 的 JSON 模板展开逻辑。
//! 后端无关，输入模型上下文，输出 TMDL 度量值块。

use serde_json::{json, Value};
use std::collections::HashMap;

use super::paths;

const PRESETS: &[(&str, &str)] = &[
    ("Standard", "TimeIntelligence-01.json"),
    ("Fiscal", "TimeIntelligence-02.json"),
    ("Weekly", "TimeIntelligence-03.json"),
    ("Standard-Fiscal-Quarter", "TimeIntelligence-04.json"),
    ("Standard-53Week", "TimeIntelligence-05.json"),
    ("Fiscal-53Week", "TimeIntelligence-06.json"),
    ("Weekly-53Week", "TimeIntelligence-07.json"),
];

pub fn list_presets() -> Vec<String> {
    PRESETS.iter().map(|(k, _)| k.to_string()).collect()
}

pub fn load_preset(preset: &str) -> Result<Value, String> {
    let file = PRESETS
        .iter()
        .find(|(k, _)| *k == preset)
        .map(|(_, f)| *f)
        .ok_or_else(|| format!("未知预设 '{preset}'"))?;
    let path = paths::assets_dir().join("time_intelligence").join(file);
    let text = std::fs::read_to_string(&path)
        .map_err(|e| format!("模板文件读取失败 {}: {e}", path.display()))?;
    serde_json::from_str(&text).map_err(|e| format!("模板解析失败: {e}"))
}

/// 从模型上下文推断日期表 / 日期列 / 日期期间列的引用（形如 'Table'[Column]）。
fn detect_columns(ctx: &Value) -> (String, String, String) {
    let mut date_ref = String::new();
    let mut duration_ref = String::new();
    let mut date_table = String::new();

    if let Some(tables) = ctx.get("tables").and_then(|v| v.as_array()) {
        for t in tables {
            let tname = t.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let low = tname.to_lowercase();
            let is_date_table = matches!(
                low.as_str(),
                "date" | "dim_date" | "dimdate" | "calendar" | "dim_calendar" | "时间" | "日期"
            ) || low.contains("date")
                || low.contains("calendar")
                || low.contains("日期");
            let cols = t
                .get("columns")
                .and_then(|v| v.as_array())
                .cloned()
                .unwrap_or_default();
            for c in &cols {
                let cname = c.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let types: Vec<String> = c
                    .get("attributeTypes")
                    .and_then(|v| v.as_array())
                    .map(|a| {
                        a.iter()
                            .filter_map(|x| x.as_str().map(str::to_string))
                            .collect()
                    })
                    .unwrap_or_default();
                let cref = format!("'{}'[{}]", tname, cname);
                if types.iter().any(|x| x == "Date") && date_ref.is_empty() {
                    date_ref = cref.clone();
                }
                if types.iter().any(|x| x == "DateDuration") && duration_ref.is_empty() {
                    duration_ref = cref.clone();
                }
                if is_date_table && low_eq(cname, "date") && date_ref.is_empty() {
                    date_ref = cref.clone();
                }
            }
            if is_date_table && date_table.is_empty() {
                date_table = tname.to_string();
            }
        }
    }
    (date_ref, duration_ref, date_table)
}

fn low_eq(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
}

/// 展开一行表达式中的占位符。
fn resolve_line(
    line: &str,
    fuel: &str,
    base: &str,
    variant: &str,
    ctx_map: &HashMap<String, String>,
) -> String {
    let mut s = line.to_string();
    // 日期列 / 期间列占位符
    for (k, v) in ctx_map {
        let token = format!("@_C-SQLBI_AttributeTypes-{}_@", k);
        s = s.replace(&token, v);
    }
    // @@GETMAXDATE() → 日期列上的 MAX
    if s.contains("@@GETMAXDATE()") {
        let maxexpr = ctx_map
            .get("Date")
            .map(|d| format!("MAX ( {d} )"))
            .unwrap_or_else(|| "MAX ( 'Date'[Date] )".into());
        s = s.replace("@@GETMAXDATE()", &maxexpr);
    }
    // @@GETMEASURE( Variant ) / @@GETMEASURE() → 实际度量名
    while let Some(start) = s.find("@@GETMEASURE(") {
        let rest = &s[start + "@@GETMEASURE(".len()..];
        let end = match rest.find(')') {
            Some(e) => e,
            None => break,
        };
        let arg = rest[..end].trim();
        let measure = if arg.is_empty() {
            base.to_string()
        } else {
            // 变体名可能带空格（如 "YOY %"），作为后缀拼到基础度量名
            format!("{base} {arg}")
        };
        s.replace_range(start..start + "@@GETMEASURE(".len() + end + 1, &measure);
    }
    let _ = (fuel, variant);
    s
}

/// 生成时间智能 TMDL。
/// base_measures: 基础度量名数组；ctx: 模型上下文（tables->columns->attributeTypes）。
pub fn build_time_intelligence_tmdl(
    preset: &str,
    base_measures: &[String],
    ctx: &Value,
    include_single_instance: bool,
    display_folder_prefix: &str,
) -> Result<String, String> {
    let tpl = load_preset(preset)?;
    let (date_ref, duration_ref, date_table) = detect_columns(ctx);
    let mut ctx_map = HashMap::new();
    ctx_map.insert(
        "Date".into(),
        if date_ref.is_empty() {
            "'Date'[Date]".into()
        } else {
            date_ref.clone()
        },
    );
    ctx_map.insert(
        "DateDuration".into(),
        if duration_ref.is_empty() {
            "'Date'[DateDuration]".into()
        } else {
            duration_ref
        },
    );

    let target_table = tpl
        .get("TargetTable")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("Date")
        .to_string();
    let annotations = tpl
        .get("TemplateAnnotations")
        .cloned()
        .unwrap_or_else(|| json!({}));
    let templates = tpl
        .get("MeasureTemplates")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let mut out = Vec::new();
    let mut single_done = false;
    for measure in &templates {
        let is_single = measure
            .get("IsSingleInstance")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        if is_single && (!include_single_instance || single_done) {
            continue;
        }
        if is_single {
            single_done = true;
        }
        let name_tpl = measure.get("Name").and_then(|v| v.as_str()).unwrap_or("");
        let folder = measure
            .get("DisplayFolder")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let fmt = measure
            .get("FormatString")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        let lines = measure
            .get("MultiLineExpression")
            .and_then(|v| v.as_array())
            .map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>())
            .unwrap_or_default();

        for base in base_measures {
            let measure_name = if is_single {
                name_tpl.to_string()
            } else {
                format!("{base} {name_tpl}")
            };
            let target = if is_single {
                &date_table
            } else {
                &target_table
            };
            let _ = target;
            let folder_line = if folder.is_empty() {
                String::new()
            } else {
                format!("\tdisplayFolder: {display_folder_prefix}{folder}\n")
            };
            let fmt_line = if fmt.is_empty() {
                String::new()
            } else {
                format!("\tformatString: {fmt}\n")
            };
            let mut ann = String::new();
            if let Some(obj) = annotations.as_object() {
                for (k, v) in obj {
                    if let Some(val) = v.as_str() {
                        ann.push_str(&format!("\tannotation {k}: \"{val}\"\n"));
                    }
                }
            }
            let expr = lines
                .iter()
                .map(|l| resolve_line(l, &date_ref, base, name_tpl, &ctx_map))
                .collect::<Vec<_>>()
                .join("\n\t");
            out.push(format!(
                "measure '{measure_name}' =\n{folder_line}{fmt_line}{ann}\texpression =\n\t\t{expr}"
            ));
        }
    }
    Ok(out.join("\n\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presets_are_seven() {
        assert_eq!(list_presets().len(), 7);
    }

    #[test]
    fn generated_tmdl_contains_measure_names() {
        let ctx = json!({"tables": []});
        let tmdl =
            build_time_intelligence_tmdl("Standard", &["Sales".into()], &ctx, true, "时间智能/")
                .unwrap();
        assert!(tmdl.contains("Sales YTD"));
        assert!(tmdl.contains("_ShowValueForDates"));
    }
}
