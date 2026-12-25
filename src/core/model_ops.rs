//! 模型视图「写操作」的纯逻辑 TMSL builder + async apply 层。
//!
//! 设计说明（重要，供接线方阅读）：
//! ------------------------------------------------------------------
//! `crate::core::tom_write::execute_tmsl(port, catalog, &tmsl)` 接受**单个**
//! `serde_json::Value`，把它序列化为一条 TMSL 语句通过 XMLA `<Execute>` 提交。
//! TMSL 的 JSON 语法本身没有可靠的「多条命令打包」形式，因此本模块的所有
//! `*_tmsl` builder 都返回一个 `Value::Array`，数组的**每一个元素都是一条独立的、
//! 可直接交给 execute_tmsl 的 TMSL 命令对象**（create / alter / delete）。
//! 对应的 `*_apply` 函数会遍历该数组，逐条调用 execute_tmsl：
//!   - 全部成功 → 返回 `{ success: true, applied: N, message: "...中文..." }`
//!   - 任一条失败 → 立即返回 `{ success: false, msg: "第 i 个操作失败：..." }`（中文）
//! builder 自身的参数校验错误以 `Err(String)` 传播（也是中文）。
//!
//! 本模块只依赖 serde_json（Rust 2021，无新增 Cargo 依赖），全部 builder 均为
//! 纯逻辑，可脱离网络单测。

use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/// Python 版 add_last_refresh_info 使用的汇总表名。
const LAST_REFRESH_TABLE: &str = "最后更新时间表";
const LAST_REFRESH_MEASURE: &str = "最后刷新时间";
/// Python 版节假日表名。
const HOLIDAY_TABLE: &str = "Dim_Holidays";
const HOLIDAY_MEASURE: &str = "节假日";
/// 日期表名。
const DATE_TABLE: &str = "Date";

// ---------------------------------------------------------------------------
// 本地小工具（不依赖 tom_write.rs 的私有函数）
// ---------------------------------------------------------------------------

fn require_catalog(catalog: &str) -> Result<(), String> {
    if catalog.trim().is_empty() {
        Err("写入操作必须显式指定数据库名称（catalog）".to_string())
    } else {
        Ok(())
    }
}

/// 从 Value 里取字符串；非字符串/缺失一律当空串。
fn s(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(x)) => x.clone(),
        Some(Value::Number(x)) => x.to_string(),
        _ => String::new(),
    }
}

fn opt(v: Option<&Value>) -> Option<&str> {
    match v {
        Some(Value::String(x)) if !x.is_empty() => Some(x.as_str()),
        _ => None,
    }
}

/// 构造度量值定义对象（字段顺序与 tom_write.rs 的 measure_definition 一致）。
fn measure_def(
    name: &str,
    expression: &str,
    description: Option<&str>,
    display_folder: Option<&str>,
    format_string: Option<&str>,
) -> Value {
    let mut m = Map::new();
    m.insert("name".to_string(), json!(name));
    m.insert("expression".to_string(), json!(expression));
    if let Some(v) = description {
        m.insert("description".to_string(), json!(v));
    }
    if let Some(v) = display_folder {
        m.insert("displayFolder".to_string(), json!(v));
    }
    if let Some(v) = format_string {
        m.insert("formatString".to_string(), json!(v));
    }
    Value::Object(m)
}

fn tmsl_create_measure(catalog: &str, table: &str, def: &Value) -> Value {
    json!({
        "create": {
            "parentObject": { "database": catalog, "table": table },
            "measure": def
        }
    })
}

/// object_name 与 def["name"] 分开：重命名时 object 必须引用**旧**名字，
/// def 里放**新**名字，否则 TMSL 找不到要改的对象。
fn tmsl_alter_measure(catalog: &str, table: &str, object_name: &str, def: &Value) -> Value {
    json!({
        "alter": {
            "object": { "database": catalog, "table": table, "measure": object_name },
            "measure": def
        }
    })
}

fn tmsl_delete_measure(catalog: &str, table: &str, name: &str) -> Value {
    json!({
        "delete": {
            "object": { "database": catalog, "table": table, "measure": name }
        }
    })
}

// ---------------------------------------------------------------------------
// 1. 批量替换度量值
// ---------------------------------------------------------------------------

/// 批量替换 / 批量新建度量值。
///
/// - `items`：来自 model_tree 的度量值快照，字段 {table,name,type,expression,
///   description,display_folder,format_string}。
/// - `rules`：`[{find, replace}]`。`replace` 可为字符串或字符串数组；数组时
///   `create_new=true` 会按旧版 Python 语义做笛卡尔积展开。
/// - `create_new=true`：生成 create 命令（新度量值，自动去重加 `(1)`、`(2)` 后缀）；
///   `false`：生成 alter 命令（原地改，含重命名）。
/// - `scope`：`(replace_name, replace_expr, replace_desc, replace_folder)`。
///
/// 返回 `Value::Array`，每个元素是一条独立 TMSL 命令。
pub fn batch_replace_tmsl(
    catalog: &str,
    items: &[Value],
    rules: &[Value],
    create_new: bool,
    scope: (bool, bool, bool, bool),
) -> Result<Value, String> {
    require_catalog(catalog)?;
    let (do_name, do_expr, do_desc, do_folder) = scope;

    // 归一化规则：丢弃空 find。
    let mut norm: Vec<(String, Vec<String>)> = Vec::new();
    for r in rules {
        let find = match r.get("find") {
            Some(Value::String(x)) => x.trim().to_string(),
            Some(Value::Number(x)) => x.to_string(),
            _ => String::new(),
        };
        if find.is_empty() {
            continue;
        }
        let targets: Vec<String> = match r.get("replace") {
            Some(Value::Array(a)) => a
                .iter()
                .map(|x| match x {
                    Value::String(t) => t.clone(),
                    other => other.to_string(),
                })
                .collect(),
            Some(Value::String(t)) => vec![t.clone()],
            Some(other) => vec![other.to_string()],
            None => Vec::new(),
        };
        if targets.is_empty() {
            continue;
        }
        norm.push((find, targets));
    }
    if norm.is_empty() {
        return Ok(json!([]));
    }

    // 现有名字（按表）用于新度量值去重 / 重命名冲突检测。
    let mut used: HashMap<String, Vec<String>> = HashMap::new();
    for it in items {
        let t = s(it.get("table"));
        let n = s(it.get("name"));
        if !t.is_empty() && !n.is_empty() {
            used.entry(t).or_default().push(n);
        }
    }

    let mut ops: Vec<Value> = Vec::new();

    if create_new {
        // 笛卡尔积：每条规则贡献一个目标值。
        let mut combos: Vec<Vec<String>> = vec![Vec::new()];
        for (_, targets) in &norm {
            let mut next: Vec<Vec<String>> = Vec::new();
            for prefix in &combos {
                for t in targets {
                    let mut c = prefix.clone();
                    c.push(t.clone());
                    next.push(c);
                }
            }
            combos = next;
        }
        let expanding = norm.iter().any(|(_, t)| t.len() > 1);

        for it in items {
            let table = s(it.get("table"));
            let old_name = s(it.get("name"));
            if table.is_empty() || old_name.is_empty() {
                continue;
            }
            let expr0 = s(it.get("expression"));
            let desc0 = s(it.get("description"));
            let folder0 = s(it.get("display_folder"));
            let fmt0 = opt(it.get("format_string"));

            for combo in &combos {
                let mut ne = expr0.clone();
                let mut nn = old_name.clone();
                let mut nd = desc0.clone();
                let mut nf = folder0.clone();
                for (i, tgt) in combo.iter().enumerate() {
                    let find = &norm[i].0;
                    if do_expr {
                        ne = ne.replace(find, tgt);
                    }
                    if do_name {
                        nn = nn.replace(find, tgt);
                    }
                    if do_desc {
                        nd = nd.replace(find, tgt);
                    }
                    if do_folder {
                        nf = nf.replace(find, tgt);
                    }
                }
                if nn == old_name {
                    nn = if expanding {
                        format!(
                            "{} - {}",
                            old_name,
                            combo.first().cloned().unwrap_or_default()
                        )
                    } else {
                        format!("{} (Copy)", old_name)
                    };
                }
                // 去重：同名则追加 (1) (2) ...
                let names = used.entry(table.clone()).or_default();
                let base = nn.clone();
                let mut idx = 1;
                while names.iter().any(|x| x == &nn) {
                    nn = format!("{} ({})", base, idx);
                    idx += 1;
                }
                names.push(nn.clone());

                let def = measure_def(&nn, &ne, Some(&nd), Some(&nf), fmt0);
                ops.push(tmsl_create_measure(catalog, &table, &def));
            }
        }
    } else {
        let names_by_table: HashMap<&str, HashSet<&str>> = {
            let mut h: HashMap<&str, HashSet<&str>> = HashMap::new();
            for (t, ns) in &used {
                h.insert(t.as_str(), ns.iter().map(|x| x.as_str()).collect());
            }
            h
        };

        for it in items {
            let table = s(it.get("table"));
            let old_name = s(it.get("name"));
            if table.is_empty() || old_name.is_empty() {
                continue;
            }
            let expr0 = s(it.get("expression"));
            let desc0 = s(it.get("description"));
            let folder0 = s(it.get("display_folder"));
            let fmt0 = opt(it.get("format_string"));

            let mut ne = expr0.clone();
            let mut nn = old_name.clone();
            let mut nd = desc0.clone();
            let mut nf = folder0.clone();
            for (find, targets) in &norm {
                let tgt = targets.first().cloned().unwrap_or_default();
                if do_expr {
                    ne = ne.replace(find, &tgt);
                }
                if do_name {
                    nn = nn.replace(find, &tgt);
                }
                if do_desc {
                    nd = nd.replace(find, &tgt);
                }
                if do_folder {
                    nf = nf.replace(find, &tgt);
                }
            }
            let changed = ne != expr0 || nn != old_name || nd != desc0 || nf != folder0;
            if !changed {
                continue;
            }
            // 新名字若已存在，则不重命名（对齐 Python 行为）。
            if nn != old_name
                && names_by_table
                    .get(table.as_str())
                    .map(|set| set.contains(nn.as_str()))
                    .unwrap_or(false)
            {
                nn = old_name.clone();
            }
            let def = measure_def(&nn, &ne, Some(&nd), Some(&nf), fmt0);
            ops.push(tmsl_alter_measure(catalog, &table, &old_name, &def));
        }
    }

    Ok(Value::Array(ops))
}

// ---------------------------------------------------------------------------
// 2. 批量改 displayFolder
// ---------------------------------------------------------------------------

/// 把给定度量值的 displayFolder 统一设为 `target_folder`。
/// `measures` 中每项至少含 `{table?, name, expression?, description?, format_string?}`；
/// 未给 table 时使用 `target_table`。
pub fn set_measures_folder_tmsl(
    catalog: &str,
    measures: &[Value],
    target_table: &str,
    target_folder: &str,
) -> Result<Value, String> {
    require_catalog(catalog)?;
    if target_table.trim().is_empty() {
        return Err("目标表不能为空".to_string());
    }
    let mut ops: Vec<Value> = Vec::new();
    for m in measures {
        let name = s(m.get("name"));
        if name.is_empty() {
            continue;
        }
        let table = {
            let t = s(m.get("table"));
            if t.is_empty() {
                target_table.to_string()
            } else {
                t
            }
        };
        // 只改 displayFolder：TMSL 的 Alter 是整对象替换，缺省字段会被清空。
        // 前端拖拽只带 {table, name}，因此这里绝不能把 expression/description/
        // formatString 写成空值，否则会把原度量值的内容抹掉。
        // 用 CreateOrReplace + 显式 expression 会覆盖用户公式，故仅当调用方
        // 明确提供了完整字段时才生成 TMSL（否则交给 TOM 降级，只改文件夹）。
        let expr = s(m.get("expression"));
        if expr.trim().is_empty() {
            return Err(
                "设置文件夹：缺少度量值表达式，无法安全生成 TMSL（将改用 TOM 路径）".to_string(),
            );
        }
        let desc = s(m.get("description"));
        let fmt = opt(m.get("format_string"));
        let def = measure_def(&name, &expr, Some(&desc), Some(target_folder), fmt);
        ops.push(tmsl_alter_measure(catalog, &table, &name, &def));
    }
    Ok(Value::Array(ops))
}

// ---------------------------------------------------------------------------
// 3. 批量删除
// ---------------------------------------------------------------------------

/// 批量删除度量值；`measures` 每项需含 `{table, name}`，不完整项跳过。
pub fn batch_delete_tmsl(catalog: &str, measures: &[Value]) -> Result<Value, String> {
    require_catalog(catalog)?;
    let mut ops: Vec<Value> = Vec::new();
    for m in measures {
        let table = s(m.get("table"));
        let name = s(m.get("name"));
        if table.is_empty() || name.is_empty() {
            continue;
        }
        ops.push(tmsl_delete_measure(catalog, &table, &name));
    }
    Ok(Value::Array(ops))
}

// ---------------------------------------------------------------------------
// 4. 新增「最后刷新时间」度量值
// ---------------------------------------------------------------------------

/// 新增度量值「最后刷新时间」：表达式 `NOW()`，格式 `yyyy-mm-dd hh:nn:ss`，
/// 放在汇总表「最后更新时间表」中（对齐旧版 Python 的表名约定）。
pub fn add_last_refresh_tmsl(catalog: &str) -> Result<Value, String> {
    require_catalog(catalog)?;
    let def = measure_def(
        LAST_REFRESH_MEASURE,
        "NOW()",
        Some("最后刷新时间（Nexus 自动生成）"),
        None,
        Some("yyyy-mm-dd hh:nn:ss"),
    );
    Ok(json!([tmsl_create_measure(
        catalog,
        LAST_REFRESH_TABLE,
        &def
    )]))
}

// ---------------------------------------------------------------------------
// 5. 更新「节假日」
// ---------------------------------------------------------------------------

/// 生成「节假日」度量值 DAX：用 `CALENDAR(DATE(start,1,1), DATE(end,12,31))`
/// 生成日期序列，统计周末天数（简单可编译）。`start > end` 时自动交换。
pub fn update_holidays_tmsl(catalog: &str, start: i32, end: i32) -> Result<Value, String> {
    require_catalog(catalog)?;
    let (a, b) = if start <= end {
        (start, end)
    } else {
        (end, start)
    };
    let expr = format!(
        "VAR Dates = CALENDAR(DATE({},1,1), DATE({},12,31))\nRETURN COUNTROWS(FILTER(Dates, WEEKDAY([Date], 2) > 5))",
        a, b
    );
    let def = measure_def(
        HOLIDAY_MEASURE,
        &expr,
        Some("节假日（Nexus 自动生成）"),
        None,
        Some("0"),
    );
    Ok(json!([tmsl_create_measure(catalog, HOLIDAY_TABLE, &def)]))
}

// ---------------------------------------------------------------------------
// 6. 创建日期表
// ---------------------------------------------------------------------------

/// 用 `CALENDAR(DATE(start_year,1,1), DATE(end_year,12,31))` 创建计算日期表，
/// 含 Date / Year / Month / Day / MonthName 等列，dataCategory = Time。
pub fn create_date_table_tmsl(
    catalog: &str,
    start_year: i32,
    end_year: i32,
) -> Result<Value, String> {
    require_catalog(catalog)?;
    let (a, b) = if start_year <= end_year {
        (start_year, end_year)
    } else {
        (end_year, start_year)
    };
    let calendar = format!("CALENDAR(DATE({},1,1), DATE({},12,31))", a, b);
    let table = json!({
        "name": DATE_TABLE,
        "dataCategory": "Time",
        "columns": [
            { "name": "Date", "dataType": "dateTime", "sourceColumn": "[Date]" },
            { "name": "Year", "dataType": "int64", "isCalculated": true, "expression": "YEAR('Date'[Date])" },
            { "name": "Month", "dataType": "int64", "isCalculated": true, "expression": "MONTH('Date'[Date])" },
            { "name": "Day", "dataType": "int64", "isCalculated": true, "expression": "DAY('Date'[Date])" },
            { "name": "MonthName", "dataType": "string", "isCalculated": true, "expression": "FORMAT('Date'[Date], \"mmm\")" }
        ],
        "partitions": [
            { "name": "Partition", "source": { "type": "calculated", "expression": calendar } }
        ]
    });
    Ok(json!([{
        "create": {
            "parentObject": { "database": catalog },
            "table": table
        }
    }]))
}

// ---------------------------------------------------------------------------
// 7. 生成时间智能度量值
// ---------------------------------------------------------------------------

/// 为 `groups` x `base_measures` 的组合各生成 5 类时间智能度量值：
/// To-date 累计 / To-date 增长 / 同比增长 / 全期增长 / 滚动年增长。
///
/// - `date_column`：日期列引用。若已含 `]` 视为完整 DAX 引用（如 `'Date'[Date]`），
///   否则按 `'Date'[{date_column}]` 包装。
/// - `groups`：分组标签（用于名称前缀与 displayFolder 后缀）；空时视为一个空组。
/// - `folder_prefix`：displayFolder 前缀。
/// - `target_table`：新度量值所属表。
///
/// 全部返回 create 命令数组。
pub fn generate_time_intelligence_tmsl(
    catalog: &str,
    base_measures: &[Value],
    date_column: &str,
    groups: &[String],
    folder_prefix: &str,
    target_table: &str,
) -> Result<Value, String> {
    require_catalog(catalog)?;
    if target_table.trim().is_empty() {
        return Err("目标表不能为空".to_string());
    }
    // 日期列引用归一化：
    //   - 已含 `]`（如 `'Date'[Date]`）→ 视为完整 DAX 引用，原样保留；
    //   - `Table.Column`（UI 下拉的 value 形如 `Calendar.Date`）→ 转 `'Table'[Column]`；
    //     表名可能带点，按**第一个点**切分（与前端 `_tiMeasureNameOf` 的拆分约定一致）。
    //   - 其余（纯列名）→ 默认表 `Date`。
    let date_ref = if date_column.contains(']') {
        date_column.to_string()
    } else if let Some(dot) = date_column.find('.') {
        let (t, c) = date_column.split_at(dot);
        format!("'{}'[{}]", t, &c[1..])
    } else {
        format!("'Date'[{}]", date_column)
    };

    let mut bases: Vec<String> = Vec::new();
    for m in base_measures {
        let name = match m {
            Value::String(x) => x.clone(),
            Value::Object(_) => s(m.get("name")),
            _ => String::new(),
        };
        if !name.is_empty() {
            bases.push(name);
        }
    }
    // groups 是「变体选择器」而非名称前缀：UI 上 5 个复选框（value 为英文标签）
    // 决定生成哪些变体组。空数组或全部选中 = 生成全部 5 组；非空 = 只生成选中的组。
    // 映射同时接受英文 UI 标签与内部中文 suffix（大小写不敏感），避免把 UI 标签
    // 误拼进度量值名称（2026-12-25 夜检发现的语义丢失）。
    // 变体顺序固定为 specs 数组顺序，保证生成结果稳定。
    const VARIANT_KEYS: [(&str, &[&str]); 5] = [
        ("To-date 累计", &["To-date total", "to-date 累计"]),
        ("To-date 增长", &["To-date growth", "to-date 增长"]),
        ("同比增长", &["Growth", "同比增长"]),
        ("全期增长", &["Growth over full period", "全期增长"]),
        ("滚动年增长", &["Moving annual growth", "滚动年增长"]),
    ];
    let selected: Vec<&str> = if groups.is_empty() {
        VARIANT_KEYS.iter().map(|(k, _)| *k).collect()
    } else {
        let lowered: Vec<String> = groups.iter().map(|g| g.trim().to_lowercase()).collect();
        VARIANT_KEYS
            .iter()
            .filter(|(_, aliases)| {
                aliases
                    .iter()
                    .any(|a| lowered.iter().any(|g| g == &a.to_lowercase()))
            })
            .map(|(k, _)| *k)
            .collect()
    };
    // 传入非空但一个也没匹配上（例如旧调用方把 groups 当分组标签传了自定义前缀）：
    // 按空集处理会静默生成 0 个，与「生成全部」的直觉相反，这里回退为全部，
    // 保持向后兼容（旧行为是每组生成 5 个，至少不会空手而归）。
    let selected: Vec<&str> = if selected.is_empty() {
        VARIANT_KEYS.iter().map(|(k, _)| *k).collect()
    } else {
        selected
    };

    let mut ops: Vec<Value> = Vec::new();
    for base in &bases {
        let b = format!("[{}]", base);
        let e_ytd = format!("TOTALYTD({}, {})", b, date_ref);
        let e_ytd_prev = format!(
            "CALCULATE(TOTALYTD({}, {}), SAMEPERIODLASTYEAR({}))",
            b, date_ref, date_ref
        );
        let e_prev = format!("CALCULATE({}, SAMEPERIODLASTYEAR({}))", b, date_ref);
        let e_full = format!("CALCULATE({}, ALL({}))", b, date_ref);
        let e_ytd_growth = format!(
            "VAR Cur = {}\nVAR Prev = {}\nRETURN DIVIDE(Cur - Prev, Prev)",
            e_ytd, e_ytd_prev
        );
        let e_growth = format!(
            "VAR Cur = {}\nVAR Prev = {}\nRETURN DIVIDE(Cur - Prev, Prev)",
            b, e_prev
        );
        let e_full_growth = format!(
            "VAR Cur = {}\nVAR Full = {}\nRETURN DIVIDE(Cur - Full, Full)",
            b, e_full
        );
        let e_mag = format!(
            "VAR Cur = {}\nVAR Prev = CALCULATE({}, DATEADD({}, -12, MONTH))\nRETURN DIVIDE(Cur - Prev, Prev)",
            b, b, date_ref
        );

        let specs: [(&str, &str, Option<&str>); 5] = [
            ("To-date 累计", &e_ytd, None),
            ("To-date 增长", &e_ytd_growth, Some("0.00%")),
            ("同比增长", &e_growth, Some("0.00%")),
            ("全期增长", &e_full_growth, Some("0.00%")),
            ("滚动年增长", &e_mag, Some("0.00%")),
        ];
        for (suffix, expr, fmt) in specs {
            if !selected.iter().any(|k| *k == suffix) {
                continue;
            }
            let name = format!("{} {}", base, suffix);
            let folder = folder_prefix.to_string();
            let desc = format!("{} · {}", base, suffix);
            let def = measure_def(
                &name,
                expr,
                Some(&desc),
                if folder.is_empty() {
                    None
                } else {
                    Some(&folder)
                },
                fmt,
            );
            ops.push(tmsl_create_measure(catalog, target_table, &def));
        }
    }
    Ok(Value::Array(ops))
}

// ---------------------------------------------------------------------------
// 8. 度量值依赖（纯逻辑）
// ---------------------------------------------------------------------------

/// 从 model_tree 的 `tables[].measures[].expression` 中按 `[name]` 文本匹配，
/// 找出传递依赖（上游引用者）。返回 `{success, dependents:[{table,name}]}`。
/// 大小写不敏感，结果按 (table,name) 排序；找不到目标返回 success:false。
pub fn measures_dependents(model: &Value, table: &str, name: &str) -> Value {
    // (table, name, expression)
    let mut entries: Vec<(String, String, String)> = Vec::new();
    if let Some(tables) = model.get("tables").and_then(Value::as_array) {
        for t in tables {
            let tn = s(t.get("name"));
            if let Some(ms) = t.get("measures").and_then(Value::as_array) {
                for m in ms {
                    let mn = s(m.get("name"));
                    if mn.is_empty() {
                        continue;
                    }
                    let ex = s(m.get("expression"));
                    entries.push((tn.clone(), mn, ex));
                }
            }
        }
    }

    let lower = |x: &str| x.to_lowercase();
    let canon = |x: &str| format!("[{}]", x.to_lowercase());
    let target_l = lower(name);
    let table_l = lower(table);

    let mut target_idx: Option<usize> = None;
    for (i, (tn, mn, _)) in entries.iter().enumerate() {
        if lower(mn) == target_l && (table_l.is_empty() || lower(tn) == table_l) {
            target_idx = Some(i);
            break;
        }
    }
    let ti = match target_idx {
        Some(i) => i,
        None => {
            return json!({
                "success": false,
                "msg": "未找到指定度量值",
                "dependents": []
            })
        }
    };

    // 名字 -> 索引（首个命中）；同时建立 (表, 名字) -> 索引，用于同表优先解析。
    let mut key_to_idx: HashMap<String, usize> = HashMap::new();
    let mut scoped_to_idx: HashMap<(String, String), usize> = HashMap::new();
    for (i, (tn, mn, _)) in entries.iter().enumerate() {
        key_to_idx.entry(canon(mn)).or_insert(i);
        scoped_to_idx.entry((lower(tn), canon(mn))).or_insert(i);
    }

    // 反向边：被引用者 -> [引用它的度量值]。
    // DAX 语义：未限定的 `[Measure]` 在当前表的度量值上下文里优先解析，因此
    // 先查同表 (table, name)，再回退全局首个命中。否则跨表同名时会把 B[User]
    // 里的 `[Base]` 错挂到 A[Base]，导致 B[Base] 的 dependents 漏报（2026-12-25）。
    // 扫描前剥离字符串字面量与注释（与 core::lineage 同语义）：
    // `"…[Base]…"`、`-- [Base]`、`// [Base]` 不是真实依赖（2026-12-26）。
    let mut used_by: Vec<Vec<usize>> = vec![Vec::new(); entries.len()];
    for (i, (tn, _, expr)) in entries.iter().enumerate() {
        let expr = crate::core::lineage::strip_dax_literals(expr);
        let mut rest = expr.as_str();
        while let Some(p) = rest.find('[') {
            let after = &rest[p + 1..];
            match after.find(']') {
                Some(q) => {
                    let token = &after[..q];
                    let k = format!("[{}]", token.to_lowercase());
                    let hit = scoped_to_idx
                        .get(&(lower(tn), k.clone()))
                        .or_else(|| key_to_idx.get(&k));
                    if let Some(&j) = hit {
                        if j != i {
                            used_by[j].push(i);
                        }
                    }
                    rest = &after[q + 1..];
                }
                None => break,
            }
        }
    }

    // BFS 收集所有上游（传递）依赖。
    let mut visited = vec![false; entries.len()];
    visited[ti] = true;
    let mut queue = vec![ti];
    let mut deps: Vec<Value> = Vec::new();
    while let Some(cur) = queue.pop() {
        for &d in &used_by[cur] {
            if !visited[d] {
                visited[d] = true;
                deps.push(json!({ "table": entries[d].0, "name": entries[d].1 }));
                queue.push(d);
            }
        }
    }
    deps.sort_by(|a, b| {
        let at = a["table"].as_str().unwrap_or("");
        let an = a["name"].as_str().unwrap_or("");
        let bt = b["table"].as_str().unwrap_or("");
        let bn = b["name"].as_str().unwrap_or("");
        (at, an).cmp(&(bt, bn))
    });

    json!({ "success": true, "dependents": deps })
}

// ---------------------------------------------------------------------------
// async apply（逐条执行 TMSL，失败返回中文 success:false）
// ---------------------------------------------------------------------------

async fn apply_tmsl_batch(
    port: u16,
    catalog: &str,
    action: &str,
    ops: &Value,
) -> Result<Value, String> {
    let arr = ops
        .as_array()
        .ok_or_else(|| format!("{}：TMSL 操作集格式错误（应为数组）", action))?;
    if arr.is_empty() {
        return Ok(json!({
            "success": true,
            "applied": 0,
            "deleted": 0,
            "message": format!("{}：未发生任何更改。", action),
            "msg": format!("{}：未发生任何更改。", action)
        }));
    }
    // 本地 PBI Desktop 不提供 HTTP XMLA；模型视图工具统一走进程内 TOM Execute。
    // Python 原版也是全程 TOM，这里保持一致，避免“工具页全部失败”。
    if crate::core::native_dotnet::native_available() {
        for (i, op) in arr.iter().enumerate() {
            if let Err(e) = crate::core::native_dotnet::execute_tmsl_native(port, catalog, op) {
                return Ok(json!({
                    "success": false,
                    "msg": format!("{}失败（第 {} / {} 个操作）：{}", action, i + 1, arr.len(), e)
                }));
            }
        }
        crate::state::clear_model_tree_cache();
        let msg = format!("{}：已提交 {} 个 TMSL 操作。", action, arr.len());
        return Ok(json!({
            "success": true,
            "applied": arr.len(),
            "deleted": arr.len(),
            "transport": "dotnet-native",
            "message": msg,
            "msg": msg
        }));
    }
    for (i, op) in arr.iter().enumerate() {
        if let Err(e) = crate::core::tom_write::execute_tmsl(port, catalog, op).await {
            return Ok(json!({
                "success": false,
                "msg": format!("{}失败（第 {} / {} 个操作）：{}", action, i + 1, arr.len(), e)
            }));
        }
    }
    let msg = format!("{}：已提交 {} 个 TMSL 操作。", action, arr.len());
    Ok(json!({
        "success": true,
        "applied": arr.len(),
        "deleted": arr.len(),
        "message": msg,
        "msg": msg
    }))
}

/// 用实时模型树补全 items 的表达式/描述/文件夹/格式串。
/// 前端勾选只带 {table,name}；Python 版直接从实时 TOM 读取，这里同样对齐。
async fn enrich_items_from_live_model(port: u16, catalog: &str, items: &[Value]) -> Vec<Value> {
    let mut live: HashMap<(String, String), Value> = HashMap::new();
    // 这里必须读实时模型（不走 60 秒缓存）：批量替换以当前 DAX 为基准生成新表达式，
    // 用缓存快照可能覆盖用户刚做的手工修改。
    let tree = match crate::core::tom_write::model_tree(port, catalog).await {
        Ok(t) => Ok(t),
        Err(_) => crate::core::xmla::model_tree_via_adomd(port, catalog).await,
    };
    if let Ok(tree) = tree {
        if let Some(tables) = tree.get("tables").and_then(Value::as_array) {
            for t in tables {
                let tn = s(t.get("name"));
                if tn.is_empty() {
                    continue;
                }
                if let Some(ms) = t.get("measures").and_then(Value::as_array) {
                    for m in ms {
                        let mn = s(m.get("name"));
                        if mn.is_empty() {
                            continue;
                        }
                        live.insert((tn.clone(), mn), m.clone());
                    }
                }
            }
        }
    }
    items
        .iter()
        .map(|it| {
            let table = s(it.get("table"));
            let name = s(it.get("name"));
            let mut merged = it.clone();
            if let Some(obj) = merged.as_object_mut() {
                obj.insert("table".into(), json!(table));
                obj.insert("name".into(), json!(name));
                if let Some(m) = live.get(&(table.clone(), name.clone())) {
                    for k in [
                        "expression",
                        "description",
                        "display_folder",
                        "format_string",
                    ] {
                        if let Some(v) = m.get(k) {
                            obj.insert(k.to_string(), v.clone());
                        }
                    }
                }
            }
            merged
        })
        .collect()
}

pub async fn batch_replace_apply(
    port: u16,
    catalog: &str,
    items: &[Value],
    rules: &[Value],
    create_new: bool,
    scope: (bool, bool, bool, bool),
) -> Result<Value, String> {
    let items = enrich_items_from_live_model(port, catalog, items).await;
    let ops = batch_replace_tmsl(catalog, &items, rules, create_new, scope)?;
    let arr = ops.as_array().cloned().unwrap_or_default();
    if arr.is_empty() {
        return Ok(json!({
            "success": true,
            "applied": 0,
            "message": "批量替换度量值：未发生任何更改。",
            "msg": "批量替换度量值：未发生任何更改。"
        }));
    }

    // 本地 PBI Desktop 通常只有 MSOLAP TCP，没有 HTTP XMLA；优先进程内 TOM。
    if crate::core::native_dotnet::native_available() {
        crate::core::native_dotnet::connect_tom(port)?;
        let mut applied = 0usize;
        for (i, op) in arr.iter().enumerate() {
            let (action, body) = match (op.get("create"), op.get("alter")) {
                (Some(c), _) => ("create", c),
                (_, Some(a)) => ("alter", a),
                _ => {
                    return Ok(json!({
                        "success": false,
                        "msg": format!("批量替换失败（第 {} / {} 个操作）：不支持的 TMSL 命令", i + 1, arr.len())
                    }))
                }
            };
            let table = s(body
                .get("parentObject")
                .and_then(|x| x.get("table"))
                .or_else(|| body.get("object").and_then(|x| x.get("table"))));
            let obj = body.get("object");
            let old_name = s(obj.and_then(|x| x.get("measure")));
            let def = body.get("measure").ok_or_else(|| {
                format!(
                    "批量替换失败（第 {} / {} 个操作）：缺少度量值定义",
                    i + 1,
                    arr.len()
                )
            })?;
            let name = s(def.get("name"));
            let mut payload = json!({
                "op": "tom.apply",
                "action": action,
                "port": port,
                "catalog": catalog,
                "table": table,
                "name": name,
            });
            if action == "alter" && !old_name.is_empty() && old_name != name {
                payload["oldName"] = json!(old_name);
            }
            for k in ["expression", "description", "displayFolder", "formatString"] {
                if let Some(v) = def.get(k) {
                    payload[k] = v.clone();
                }
            }
            if let Err(e) = crate::core::native_dotnet::tom_measure_apply(&payload) {
                return Ok(json!({
                    "success": false,
                    "msg": format!("批量替换失败（第 {} / {} 个操作）：{}", i + 1, arr.len(), e)
                }));
            }
            applied += 1;
        }
        crate::state::clear_model_tree_cache();
        return Ok(json!({
            "success": true,
            "applied": applied,
            "transport": "dotnet-native",
            "message": format!("批量替换度量值：已完成 {} 个度量值。", applied),
            "msg": format!("批量替换度量值：已完成 {} 个度量值。", applied)
        }));
    }
    let mut result = apply_tmsl_batch(port, catalog, "批量替换度量值", &ops).await?;
    if let Some(msg) = result
        .get("message")
        .and_then(Value::as_str)
        .map(str::to_string)
    {
        if let Some(obj) = result.as_object_mut() {
            obj.insert("msg".to_string(), json!(msg));
        }
    }
    Ok(result)
}

pub async fn set_measures_folder_apply(
    port: u16,
    catalog: &str,
    measures: &[Value],
    target_table: &str,
    target_folder: &str,
) -> Result<Value, String> {
    // 只保留目标表内的度量值（跨表项在 UI 侧已提示；这里再做一次防御）。
    let names: Vec<String> = measures
        .iter()
        .filter(|m| {
            let t = s(m.get("table"));
            t.is_empty() || t == target_table
        })
        .filter_map(|m| {
            let n = s(m.get("name"));
            if n.is_empty() {
                None
            } else {
                Some(n)
            }
        })
        .collect();
    if names.is_empty() {
        return Err("没有可移动的度量值（需与目标表一致）".to_string());
    }

    // 拖拽只带 {table, name}，无法安全构造 TMSL（Alter 是整对象替换，会清空
    // 未给出的表达式/格式/描述）。此时优先走 PowerShell + TOM/CLR —— 与
    // Python 原版 tom_handler.set_measures_folder 完全同路径，只改 DisplayFolder。
    // 仅当调用方提供了完整字段（能安全生成 TMSL）时才尝试 HTTP XMLA。
    let http_result = match set_measures_folder_tmsl(catalog, measures, target_table, target_folder)
    {
        Ok(ops) => apply_tmsl_batch(port, catalog, "设置度量值文件夹", &ops)
            .await
            .and_then(|v| {
                if v.get("success").and_then(Value::as_bool) == Some(true) {
                    Ok(v)
                } else {
                    Err(v
                        .get("msg")
                        .and_then(Value::as_str)
                        .unwrap_or("XMLA 写入失败")
                        .to_string())
                }
            }),
        // 无需 TMSL：字段不全，直接走 TOM。
        Err(_) => Err(String::new()),
    };

    match http_result {
        Ok(v) => Ok(v),
        Err(http_msg) => {
            let native_payload = json!({
                "op": "tom.apply",
                "action": "movefolder",
                "port": port,
                "catalog": catalog,
                "table": target_table,
                "folder": target_folder,
                "names": names.clone(),
            });
            let native_result = crate::core::native_dotnet::tom_measure_apply(&native_payload);
            let result = match native_result {
                Ok(v) => Ok(v),
                Err(native_err) => {
                    if !crate::core::native_dotnet::native_available() {
                        crate::core::tom_write::move_measures_to_folder_via_powershell(
                            port,
                            catalog,
                            target_table,
                            names.clone(),
                            target_folder,
                        )
                        .await
                    } else {
                        Err(native_err)
                    }
                }
            };
            match result {
                Ok(v) => Ok(v),
                Err(tom_err) => Ok(json!({
                    "success": false,
                    // 字段不全时本来就没有 HTTP 尝试（http_msg 为空），不要凭空
                    // 加一句 “XMLA 失败”，让用户只看到真正的 TOM 错误。
                    "msg": if http_msg.is_empty() {
                        format!("移动度量值到文件夹失败：{tom_err}")
                    } else {
                        format!("移动度量值到文件夹失败：{http_msg}；TOM/CLR 也失败：{tom_err}")
                    }
                })),
            }
        }
    }
}

/// 读取实时模型里的 (表名, 度量值名) 集合，用于删除后核验。
/// 不走缓存：删除刚发生时 60 秒 TTL 的旧快照会把已删除的度量值报成仍在。
async fn live_measure_names(port: u16, catalog: &str) -> Result<Vec<(String, String)>, String> {
    let tree = match crate::core::tom_write::model_tree(port, catalog).await {
        Ok(t) => t,
        Err(_) => crate::core::xmla::model_tree_via_adomd(port, catalog).await?,
    };
    let mut out = Vec::new();
    if let Some(tables) = tree.get("tables").and_then(Value::as_array) {
        for t in tables {
            let tn = s(t.get("name"));
            if tn.is_empty() {
                continue;
            }
            if let Some(ms) = t.get("measures").and_then(Value::as_array) {
                for m in ms {
                    let mn = s(m.get("name"));
                    if !mn.is_empty() {
                        out.push((tn.clone(), mn));
                    }
                }
            }
        }
    }
    Ok(out)
}

pub async fn batch_delete_apply(
    port: u16,
    catalog: &str,
    measures: &[Value],
) -> Result<Value, String> {
    let requested: Vec<(String, String)> = measures
        .iter()
        .map(|m| (s(m.get("table")), s(m.get("name"))))
        .filter(|(table, name)| !table.is_empty() && !name.is_empty())
        .collect();
    if requested.is_empty() {
        return Ok(
            json!({"success": true, "applied": 0, "deleted": 0, "message": "批量删除度量值：未发生任何更改。", "msg": "批量删除度量值：未发生任何更改。"}),
        );
    }

    // 关键：TMSL 的 delete 对不存在的对象是幂等的——命令照样返回成功，
    // 模型却没变。此前这里用 TMSL 批量删除并直接按 requested.len() 报成功，
    // 于是「删一个不存在的度量值」也会弹“已删除 1 个”（2026-12-14 用户报告的
    // 假删除）。改为走 C# 桥的 deletemany：它按名字精确 Find，只对真正移除的
    // 度量值计数；下面再与请求数比对，数量不符就明确失败。
    //
    // native 桥不可用时才走 XMLA-over-HTTP（仅 Analysis Services / 云端）。
    // 本地 Power BI Desktop 只有 MSOLAP TCP，桥接可用时全程走下面的
    // deletemany 精确删除，绝不能再先跑一遍 TMSL——TMSL 真的把度量值删掉后，
    // 后续 deletemany 会数到 0 而把一次成功的删除误报成失败。
    let http_result = if crate::core::native_dotnet::native_available() {
        json!({"success": false, "msg": "本地实例走 TOM 精确删除"})
    } else {
        let ops = batch_delete_tmsl(catalog, measures)?;
        let r = apply_tmsl_batch(port, catalog, "批量删除度量值", &ops)
            .await
            .unwrap_or_else(|e| json!({"success": false, "msg": e}));
        if r.get("success").and_then(Value::as_bool) == Some(true) {
            // HTTP XMLA 路径：TMSL 的 delete 对不存在的对象是幂等的，
            // 成功响应不代表真的删掉了，必须回读模型树核验。
            let remaining = live_measure_names(port, catalog).await;
            let still_there = match remaining {
                Ok(names) => requested
                    .iter()
                    .filter(|(t, n)| names.iter().any(|(rt, rn)| rt == t && rn == n))
                    .count(),
                Err(_) => 0,
            };
            let really_deleted = requested.len().saturating_sub(still_there);
            if really_deleted == requested.len() {
                return Ok(json!({
                    "success": true,
                    "applied": really_deleted,
                    "deleted": really_deleted,
                    "transport": "xmla-http",
                    "message": format!("批量删除度量值：已删除 {really_deleted} 个度量值。"),
                    "msg": format!("批量删除度量值：已删除 {really_deleted} 个度量值。"),
                }));
            }
            return Ok(json!({
                "success": false,
                "applied": really_deleted,
                "deleted": really_deleted,
                "failed": requested.len().saturating_sub(really_deleted),
                "msg": format!("批量删除度量值失败：请求删除 {} 个，实际删除 {} 个（目标可能已不存在，或名称/表不匹配）。",
                    requested.len(), really_deleted)
            }));
        }
        r
    };

    // 本地 PBI Desktop 只有 MSOLAP TCP，HTTP XMLA 通常不可用。此时走进程内
    // TOM 桥接一次删除多个度量值；桥接不可用时逐个降级 PowerShell。
    let mut grouped: HashMap<String, Vec<String>> = HashMap::new();
    for m in measures {
        let table = s(m.get("table"));
        let name = s(m.get("name"));
        if table.is_empty() || name.is_empty() {
            continue;
        }
        grouped.entry(table).or_default().push(name);
    }
    if grouped.is_empty() {
        return Ok(
            json!({"success": true, "applied": 0, "message": "批量删除度量值：未发生任何更改。"}),
        );
    }

    // 删除前先确认目标真实存在。C# 桥的 deletemany 对找不到的名字静默跳过、
    // 只返回实际删除数，若不先核对，用户删错表或名字里有隐藏空格时只会看到
    // “实际删除 0 个”，很难判断原因。这里把缺失项直接列出来。
    let known = live_measure_names(port, catalog).await.unwrap_or_default();
    let missing: Vec<String> = if known.is_empty() {
        Vec::new()
    } else {
        requested
            .iter()
            .filter(|(t, n)| !known.iter().any(|(kt, kn)| kt == t && kn == n))
            .map(|(t, n)| format!("[{t}].[{n}]"))
            .collect()
    };
    if !missing.is_empty() {
        return Ok(json!({
            "success": false,
            "applied": 0,
            "deleted": 0,
            "failed": missing.len(),
            "missing": missing,
            "msg": format!("批量删除度量值失败：模型里找不到 {} 个目标：{}。请确认表名与度量值名（可能已被删除或改名）。",
                missing.len(), missing.join("、"))
        }));
    }

    let mut deleted = 0usize;
    for (table, names) in grouped {
        let payload = json!({
            "op": "tom.apply",
            "action": "deletemany",
            "port": port,
            "catalog": catalog,
            "table": table,
            "names": names,
        });
        let result = crate::core::native_dotnet::tom_measure_apply(&payload);
        let result = match result {
            Ok(v) => Ok(v),
            Err(native_err) => {
                if !crate::core::native_dotnet::native_available() {
                    let mut ok = 0usize;
                    for n in &names {
                        crate::core::tom_write::delete_measure_via_powershell(
                            port, catalog, &table, n,
                        )
                        .await?;
                        ok += 1;
                    }
                    Ok(json!({"success": true, "deleted": ok, "transport": "tom-powershell"}))
                } else {
                    Err(native_err)
                }
            }
        };
        match result {
            Ok(v) => deleted += v.get("deleted").and_then(Value::as_u64).unwrap_or(0) as usize,
            Err(e) => {
                return Ok(json!({
                    "success": false,
                    "msg": format!("批量删除度量值失败：{e}；XMLA：{}",
                        http_result.get("msg").and_then(Value::as_str).unwrap_or("不可用"))
                }))
            }
        }
    }
    // 严格核验：桥接返回 0（表/名称不匹配、SaveChanges 未生效等）时不能再报成功，
    // 否则界面会弹“Deleted N”但模型没有任何变化。
    if deleted == requested.len() {
        // 计数对上还不够：回读一次模型，确认这些度量值真的不在树里。
        // 缓存必须清掉，否则 60 秒内的旧快照会让用户看到“删了又回来”。
        crate::state::clear_model_tree_cache();
        if let Ok(after) = live_measure_names(port, catalog).await {
            let leftover: Vec<String> = requested
                .iter()
                .filter(|(t, n)| after.iter().any(|(at, an)| at == t && an == n))
                .map(|(t, n)| format!("[{t}].[{n}]"))
                .collect();
            if !leftover.is_empty() {
                return Ok(json!({
                    "success": false,
                    "applied": requested.len() - leftover.len(),
                    "deleted": requested.len() - leftover.len(),
                    "failed": leftover.len(),
                    "msg": format!("批量删除度量值未完全生效：仍有 {} 个度量值存在于模型中：{}。",
                        leftover.len(), leftover.join("、"))
                }));
            }
        }
    }
    if deleted != requested.len() {
        return Ok(json!({
            "success": false,
            "applied": deleted,
            "deleted": deleted,
            "failed": requested.len().saturating_sub(deleted),
            "msg": format!("批量删除度量值失败：请求删除 {} 个，实际删除 {} 个；XMLA：{}",
                requested.len(), deleted,
                http_result.get("msg").and_then(Value::as_str).unwrap_or("不可用"))
        }));
    }

    Ok(json!({
        "success": true,
        "applied": deleted,
        "deleted": deleted,
        "transport": "dotnet-native",
        "message": format!("批量删除度量值：已删除 {deleted} 个度量值。"),
        "msg": format!("批量删除度量值：已删除 {deleted} 个度量值。")
    }))
}

pub async fn add_last_refresh_apply(port: u16, catalog: &str) -> Result<Value, String> {
    require_catalog(catalog)?;
    if !crate::core::native_dotnet::native_available() {
        return Err("无法连接本地 Power BI 模型以更新刷新时间".to_string());
    }
    crate::core::native_dotnet::ensure_tom(port)?;
    let value = crate::core::native_dotnet::call_native(&json!({
        "op": "tom.apply",
        "action": "addlastrefresh",
        "port": port,
        "catalog": catalog,
    }))?;
    crate::state::clear_model_tree_cache();
    let mut value = value;
    if let Some(obj) = value.as_object_mut() {
        let count = obj
            .get("processedTables")
            .and_then(Value::as_u64)
            .unwrap_or(0);
        obj.entry("msg")
            .or_insert_with(|| json!(format!("已更新 {count} 张表的时间戳。")));
    }
    Ok(value)
}

pub async fn update_holidays_apply(
    port: u16,
    catalog: &str,
    start: i32,
    end: i32,
) -> Result<Value, String> {
    require_catalog(catalog)?;
    if !crate::core::native_dotnet::native_available() {
        return Err("无法连接本地 Power BI 模型以更新节假日表".to_string());
    }
    crate::core::native_dotnet::ensure_tom(port)?;
    let (a, b) = if start <= end {
        (start, end)
    } else {
        (end, start)
    };
    let years: Vec<i32> = (a..=b).collect();

    // 与 Python fetch_holiday_data 相同的数据源；失败年份跳过。
    #[derive(serde::Deserialize)]
    struct HolidayDay {
        date: String,
        #[serde(default)]
        name: String,
        #[serde(default, rename = "isOffDay")]
        is_off_day: bool,
    }
    let mut rows: Vec<HolidayDay> = Vec::new();
    for year in &years {
        let url = format!("https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/{year}.json");
        let fetched = async {
            let client = reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(5))
                .build()
                .map_err(|e| e.to_string())?;
            let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
            resp.json::<serde_json::Value>()
                .await
                .map_err(|e| e.to_string())
        }
        .await;
        match fetched {
            Ok(data) => {
                if let Some(days) = data.get("days").and_then(Value::as_array) {
                    for d in days {
                        if let Ok(day) = serde_json::from_value::<HolidayDay>(d.clone()) {
                            rows.push(day);
                        }
                    }
                }
            }
            Err(e) => {
                eprintln!("获取 {year} 节假日失败：{e}");
            }
        }
    }
    if rows.is_empty() {
        return Ok(json!({"success": false, "msg": "无法获取节假日数据，请检查网络。"}));
    }
    let row_lines: Vec<String> = rows
        .iter()
        .map(|d| {
            let name = d.name.replace('"', "\"\"");
            let off = if d.is_off_day { "TRUE" } else { "FALSE" };
            format!("{{ \"{}\", \"{}\", {} }}", d.date, name, off)
        })
        .collect();
    let dax = format!(
        "DATATABLE (\n    \"Date\", DATETIME,\n    \"Holiday Name\", STRING,\n    \"Is Holiday\", BOOLEAN,\n    {{\n        {}\n    }}\n)",
        row_lines.join(",\n        ")
    );
    let payload = json!({
        "op": "tom.apply",
        "action": "setcalculatedtable",
        "port": port,
        "catalog": catalog,
        "table": HOLIDAY_TABLE,
        "expression": dax,
    });
    let value = crate::core::native_dotnet::call_native(&payload)?;
    crate::state::clear_model_tree_cache();
    let mut value = value;
    if let Some(obj) = value.as_object_mut() {
        obj.entry("msg")
            .or_insert_with(|| json!(format!("节假日表 {a}-{b} 已更新。")));
    }
    Ok(value)
}

pub async fn create_date_table_apply(
    port: u16,
    catalog: &str,
    start_year: i32,
    end_year: i32,
) -> Result<Value, String> {
    require_catalog(catalog)?;
    let (a, b) = if start_year <= end_year {
        (start_year, end_year)
    } else {
        (end_year, start_year)
    };
    // Python 版通过 TMDL 直接部署 `Date` + `DateAutoTemplate` 两张表；
    // 与原版保持完全一致的结构，不再退化成简易 CALENDAR 表。
    let tmdl = crate::core::date_table_tmdl::DATE_TABLE_TMDL
        .replace("{s_year}", &a.to_string())
        .replace("{e_year_expr}", &b.to_string());
    if crate::core::native_dotnet::native_available() {
        let value =
            crate::core::native_dotnet::deploy_tmdl_structured(port, catalog, &tmdl, "DateTable")?;
        crate::state::clear_model_tree_cache();
        let mut value = value;
        if let Some(obj) = value.as_object_mut() {
            obj.entry("msg").or_insert_with(|| json!("日期表已生成。"));
        }
        return Ok(value);
    }
    Err("无法连接本地 Power BI 模型以生成日期表".to_string())
}

pub async fn generate_time_intelligence_apply(
    port: u16,
    catalog: &str,
    base_measures: &[Value],
    date_column: &str,
    groups: &[String],
    folder_prefix: &str,
    target_table: &str,
) -> Result<Value, String> {
    require_catalog(catalog)?;
    let target_table = target_table.trim();
    if target_table.is_empty() {
        return Err("目标表不能为空".to_string());
    }
    if !crate::core::native_dotnet::table_exists(port, catalog, target_table)? {
        crate::core::native_dotnet::call_native(&json!({
            "op": "tom.apply",
            "action": "createcalculatedtable",
            "port": port,
            "catalog": catalog,
            "table": target_table,
            "expression": "DATATABLE(\"Dummy\", INTEGER, { { 1 } })",
        }))?;
    }
    let ops = generate_time_intelligence_tmsl(
        catalog,
        base_measures,
        date_column,
        groups,
        folder_prefix,
        target_table,
    )?;
    let arr = ops.as_array().cloned().unwrap_or_default();
    if arr.is_empty() {
        return Ok(json!({"success": true, "applied": 0, "msg": "未生成任何时间智能度量值。"}));
    }
    if !crate::core::native_dotnet::native_available() {
        return Err("无法连接本地 Power BI 模型以生成时间智能度量值".to_string());
    }
    crate::core::native_dotnet::ensure_tom(port)?;
    let mut applied = 0usize;
    for (i, op) in arr.iter().enumerate() {
        let body = op.get("create").ok_or_else(|| {
            format!(
                "时间智能第 {} / {} 个操作不是 create 命令",
                i + 1,
                arr.len()
            )
        })?;
        let table = s(body
            .get("parentObject")
            .and_then(|x| x.get("table"))
            .or_else(|| body.get("object").and_then(|x| x.get("table"))));
        let def = body
            .get("measure")
            .ok_or_else(|| format!("时间智能第 {} / {} 个操作缺少度量值定义", i + 1, arr.len()))?;
        let name = s(def.get("name"));
        let mut payload = json!({
            "op": "tom.apply",
            "action": "upsertmeasureglobal",
            "port": port,
            "catalog": catalog,
            "table": table,
            "name": name,
        });
        for k in ["expression", "description", "displayFolder", "formatString"] {
            if let Some(v) = def.get(k) {
                payload[k] = v.clone();
            }
        }
        if let Err(e) = crate::core::native_dotnet::call_native(&payload) {
            return Ok(json!({
                "success": false,
                "msg": format!("生成时间智能度量值失败（第 {} / {} 个）：{}", i + 1, arr.len(), e)
            }));
        }
        applied += 1;
    }
    crate::state::clear_model_tree_cache();
    Ok(json!({
        "success": true,
        "applied": applied,
        "transport": "dotnet-native",
        "msg": format!("已生成 {applied} 个时间智能度量值。")
    }))
}

// ---------------------------------------------------------------------------
// 纯逻辑单测
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn item(table: &str, name: &str, expr: &str, desc: &str, folder: &str) -> Value {
        json!({
            "table": table,
            "name": name,
            "type": "measure",
            "expression": expr,
            "description": desc,
            "display_folder": folder,
            "format_string": "#,0"
        })
    }

    fn rule(find: &str, replace: &str) -> Value {
        json!({ "find": find, "replace": replace })
    }

    #[test]
    fn batch_replace_alter_basic() {
        let items = [item(
            "Sales",
            "销售额",
            "SUM(Sales[Amount])",
            "销售额说明",
            "A",
        )];
        let rules = [rule("Amount", "Value")];
        let v =
            batch_replace_tmsl("Model", &items, &rules, false, (true, true, true, true)).unwrap();
        let arr = v.as_array().unwrap();
        assert_eq!(arr.len(), 1);
        let alter = &arr[0]["alter"];
        assert_eq!(alter["object"]["database"], "Model");
        assert_eq!(alter["object"]["table"], "Sales");
        assert_eq!(alter["object"]["measure"], "销售额");
        assert_eq!(alter["measure"]["expression"], "SUM(Sales[Value])");
    }

    #[test]
    fn batch_replace_scope_selective() {
        let items = [item(
            "Sales",
            "销售额",
            "SUM(Sales[Amount])",
            "Amount说明",
            "Amount组",
        )];
        let rules = [rule("Amount", "Value")];
        // 只改表达式，名字/说明/文件夹保持
        let v = batch_replace_tmsl("Model", &items, &rules, false, (false, true, false, false))
            .unwrap();
        let m = &v[0]["alter"]["measure"];
        assert_eq!(m["name"], "销售额");
        assert_eq!(m["expression"], "SUM(Sales[Value])");
        assert_eq!(m["description"], "Amount说明");
        assert_eq!(m["displayFolder"], "Amount组");
    }

    #[test]
    fn batch_replace_create_new_cartesian() {
        let items = [item("Sales", "销售额", "SUM(Sales[Amount])", "", "")];
        let rules = [json!({ "find": "Amount", "replace": ["Value", "Qty"] })];
        let v =
            batch_replace_tmsl("Model", &items, &rules, true, (true, true, false, false)).unwrap();
        let arr = v.as_array().unwrap();
        assert_eq!(arr.len(), 2);
        let n0 = arr[0]["create"]["measure"]["name"].as_str().unwrap();
        let n1 = arr[1]["create"]["measure"]["name"].as_str().unwrap();
        assert!(n0.starts_with("销售额 - "));
        assert!(n1.starts_with("销售额 - "));
        assert_ne!(n0, n1);
    }

    #[test]
    fn batch_replace_rename_uses_old_object_name() {
        let items = [item("Sales", "销售额", "SUM(Amount)", "", "")];
        let rules = [rule("销售额", "营业额")];
        let v = batch_replace_tmsl("Model", &items, &rules, false, (true, false, false, false))
            .unwrap();
        assert_eq!(v[0]["alter"]["object"]["measure"], "销售额");
        assert_eq!(v[0]["alter"]["measure"]["name"], "营业额");
    }

    #[test]
    fn batch_replace_no_valid_rules_is_empty() {
        let items = [item("Sales", "销售额", "SUM(Amount)", "", "")];
        let rules = [rule("", "X")];
        let v =
            batch_replace_tmsl("Model", &items, &rules, false, (true, true, true, true)).unwrap();
        assert_eq!(v.as_array().unwrap().len(), 0);
    }

    #[test]
    fn batch_replace_requires_catalog() {
        let err = batch_replace_tmsl("", &[], &[], false, (true, true, true, true)).unwrap_err();
        assert!(err.contains("catalog"));
    }

    #[test]
    fn set_measures_folder_all() {
        let measures = [
            json!({"table":"Sales","name":"M1","expression":"1","description":"d","format_string":"0"}),
            json!({"name":"M2","expression":"2"}),
        ];
        let v = set_measures_folder_tmsl("Model", &measures, "Target", "新文件夹").unwrap();
        let arr = v.as_array().unwrap();
        assert_eq!(arr.len(), 2);
        assert_eq!(arr[0]["alter"]["object"]["table"], "Sales");
        assert_eq!(arr[1]["alter"]["object"]["table"], "Target");
        assert_eq!(arr[0]["alter"]["measure"]["displayFolder"], "新文件夹");
        assert_eq!(arr[1]["alter"]["measure"]["displayFolder"], "新文件夹");
    }

    #[test]
    fn set_measures_folder_empty_target_table_errors() {
        let err = set_measures_folder_tmsl("Model", &[], "", "F").unwrap_err();
        assert!(err.contains("目标表"));
    }

    #[test]
    fn batch_delete_multiple() {
        let measures = [
            json!({"table":"Sales","name":"M1"}),
            json!({"table":"Cost","name":"M2"}),
        ];
        let v = batch_delete_tmsl("Model", &measures).unwrap();
        let arr = v.as_array().unwrap();
        assert_eq!(arr.len(), 2);
        assert_eq!(arr[0]["delete"]["object"]["table"], "Sales");
        assert_eq!(arr[1]["delete"]["object"]["measure"], "M2");
    }

    #[test]
    fn batch_delete_skips_incomplete() {
        let measures = [
            json!({"table":"Sales","name":"M1"}),
            json!({"table":"Sales","name":""}),
            json!({"name":"M3"}),
        ];
        let v = batch_delete_tmsl("Model", &measures).unwrap();
        assert_eq!(v.as_array().unwrap().len(), 1);
    }

    #[test]
    fn add_last_refresh_def() {
        let v = add_last_refresh_tmsl("Model").unwrap();
        let m = &v[0]["create"]["measure"];
        assert_eq!(m["name"], "最后刷新时间");
        assert_eq!(m["expression"], "NOW()");
        assert_eq!(m["formatString"], "yyyy-mm-dd hh:nn:ss");
        assert_eq!(v[0]["create"]["parentObject"]["table"], "最后更新时间表");
    }

    #[test]
    fn update_holidays_contains_years() {
        let v = update_holidays_tmsl("Model", 2024, 2025).unwrap();
        let expr = v[0]["create"]["measure"]["expression"].as_str().unwrap();
        assert_eq!(v[0]["create"]["measure"]["name"], "节假日");
        assert!(expr.contains("DATE(2024,1,1)"));
        assert!(expr.contains("DATE(2025,12,31)"));
    }

    #[test]
    fn update_holidays_swaps_reversed_range() {
        let v = update_holidays_tmsl("Model", 2026, 2020).unwrap();
        let expr = v[0]["create"]["measure"]["expression"].as_str().unwrap();
        assert!(expr.contains("DATE(2020,1,1)"));
        assert!(expr.contains("DATE(2026,12,31)"));
    }

    #[test]
    fn create_date_table_columns_and_calendar() {
        let v = create_date_table_tmsl("Model", 2020, 2025).unwrap();
        let t = &v[0]["create"]["table"];
        assert_eq!(t["name"], "Date");
        assert_eq!(t["dataCategory"], "Time");
        let cols = t["columns"].as_array().unwrap();
        assert!(cols.len() >= 4);
        assert_eq!(
            t["partitions"][0]["source"]["expression"],
            "CALENDAR(DATE(2020,1,1), DATE(2025,12,31))"
        );
    }

    #[test]
    fn generate_time_intelligence_five_types_per_group() {
        // 空 groups = 全部 5 组；displayFolder 直接用 folder_prefix。
        let bases = [json!({"name":"销售额"})];
        let v = generate_time_intelligence_tmsl("Model", &bases, "Date", &[], "时间智能/", "Sales")
            .unwrap();
        let arr = v.as_array().unwrap();
        assert_eq!(arr.len(), 5);
        let exprs: Vec<String> = arr
            .iter()
            .map(|x| {
                x["create"]["measure"]["expression"]
                    .as_str()
                    .unwrap()
                    .to_string()
            })
            .collect();
        assert!(exprs.iter().any(|e| e.contains("TOTALYTD")));
        assert!(exprs.iter().any(|e| e.contains("SAMEPERIODLASTYEAR")));
        assert!(exprs.iter().any(|e| e.contains("DATEADD")));
        assert_eq!(arr[0]["create"]["measure"]["displayFolder"], "时间智能/");
        assert_eq!(arr[0]["create"]["parentObject"]["table"], "Sales");
    }

    #[test]
    fn generate_time_intelligence_multiates_groups() {
        // 空 groups = 全部 5 组；多个 base 各生成 5 个。
        let bases = [json!("销售额"), json!("利润")];
        let v = generate_time_intelligence_tmsl("Model", &bases, "'Date'[Date]", &[], "", "Sales")
            .unwrap();
        assert_eq!(v.as_array().unwrap().len(), 2 * 5);
    }

    #[test]
    fn generate_time_intelligence_groups_select_variants() {
        // UI 只勾选 Growth + Moving annual growth：应只生成这两组，且名称不含 UI 英文标签。
        let bases = [json!({"name": "销售额"})];
        let groups = vec!["Growth".to_string(), "Moving annual growth".to_string()];
        let v = generate_time_intelligence_tmsl(
            "Model",
            &bases,
            "'Date'[Date]",
            &groups,
            "Time Intelligence",
            "Sales",
        )
        .unwrap();
        let arr = v.as_array().unwrap();
        assert_eq!(arr.len(), 2, "只应生成 2 个变体，实际: {}", arr.len());
        let names: Vec<&str> = arr
            .iter()
            .map(|x| x["create"]["measure"]["name"].as_str().unwrap())
            .collect();
        assert!(names.contains(&"销售额 同比增长"), "names: {names:?}");
        assert!(names.contains(&"销售额 滚动年增长"), "names: {names:?}");
        assert!(
            !names.iter().any(|n| n.contains("Growth")),
            "名称不应包含 UI 英文标签: {names:?}"
        );
        assert!(
            !names.iter().any(|n| n.contains("To-date")),
            "未勾选 To-date 组不应生成: {names:?}"
        );
    }

    #[test]
    fn generate_time_intelligence_groups_accepts_chinese_aliases() {
        let bases = [json!({"name": "销售额"})];
        let groups = vec!["同比增长".to_string()];
        let v =
            generate_time_intelligence_tmsl("Model", &bases, "'Date'[Date]", &groups, "", "Sales")
                .unwrap();
        let arr = v.as_array().unwrap();
        assert_eq!(arr.len(), 1);
        assert_eq!(arr[0]["create"]["measure"]["name"], "销售额 同比增长");
    }

    #[test]
    fn generate_time_intelligence_unknown_groups_fallback_all() {
        // 旧调用方可能传自定义标签（非合法变体名）：回退为全部，避免静默生成 0 个。
        let bases = [json!({"name": "销售额"})];
        let groups = vec!["A".to_string(), "B".to_string()];
        let v =
            generate_time_intelligence_tmsl("Model", &bases, "'Date'[Date]", &groups, "", "Sales")
                .unwrap();
        assert_eq!(v.as_array().unwrap().len(), 5);
    }

    #[test]
    fn generate_time_intelligence_date_column_table_dot_column() {
        // UI 下拉 value 形如 `Calendar.Date`，应解析为 'Calendar'[Date]。
        let bases = [json!({"name": "销售额"})];
        let v = generate_time_intelligence_tmsl("Model", &bases, "Calendar.Date", &[], "", "Sales")
            .unwrap();
        let e = v[0]["create"]["measure"]["expression"].as_str().unwrap();
        assert!(
            e.contains("'Calendar'[Date]"),
            "Table.Column 应转为 'Table'[Column]，实际: {e}"
        );
        assert!(
            !e.contains("[Calendar.Date]"),
            "不应出现 [Calendar.Date]: {e}"
        );
    }

    #[test]
    fn generate_time_intelligence_date_column_full_ref_preserved() {
        let bases = [json!({"name": "销售额"})];
        let v =
            generate_time_intelligence_tmsl("Model", &bases, "'Calendar'[Date]", &[], "", "Sales")
                .unwrap();
        let e = v[0]["create"]["measure"]["expression"].as_str().unwrap();
        assert!(e.contains("'Calendar'[Date]"), "完整引用应原样保留: {e}");
    }

    #[test]
    fn generate_time_intelligence_date_column_plain_name() {
        let bases = [json!({"name": "销售额"})];
        let v = generate_time_intelligence_tmsl("Model", &bases, "Date", &[], "", "Sales").unwrap();
        let e = v[0]["create"]["measure"]["expression"].as_str().unwrap();
        assert!(e.contains("'Date'[Date]"), "纯列名默认 Date 表: {e}");
    }

    #[test]
    fn measures_dependents_direct_and_transitive() {
        let model = json!({
            "tables": [{
                "name": "T",
                "measures": [
                    {"name":"Base","expression":"1"},
                    {"name":"Mid","expression":"[Base] * 2"},
                    {"name":"Top","expression":"SUMX(Values, [Mid])"}
                ]
            }]
        });
        let v = measures_dependents(&model, "T", "Base");
        assert_eq!(v["success"], true);
        let d = v["dependents"].as_array().unwrap();
        assert_eq!(d.len(), 2);
        assert_eq!(d[0]["name"], "Mid");
        assert_eq!(d[1]["name"], "Top");
    }

    #[test]
    fn measures_dependents_case_insensitive() {
        let model = json!({
            "tables": [{
                "name": "T",
                "measures": [
                    {"name":"Base","expression":"1"},
                    {"name":"User","expression":"CALCULATE([base])"}
                ]
            }]
        });
        let v = measures_dependents(&model, "", "BASE");
        assert_eq!(v["dependents"].as_array().unwrap().len(), 1);
    }

    #[test]
    fn measures_dependents_not_found() {
        let model = json!({"tables": []});
        let v = measures_dependents(&model, "T", "Ghost");
        assert_eq!(v["success"], false);
        assert_eq!(v["msg"], "未找到指定度量值");
    }

    #[test]
    fn measures_dependents_prefers_same_table_reference() {
        // B[User] 里的 `[Base]` 应解析为同表 B[Base]，而不是全局首个命中的 A[Base]。
        let model = json!({
            "tables": [
                {"name": "A", "measures": [{"name": "Base", "expression": "1"}]},
                {"name": "B", "measures": [
                    {"name": "Base", "expression": "2"},
                    {"name": "User", "expression": "[Base] * 10"}
                ]}
            ]
        });
        let v = measures_dependents(&model, "B", "Base");
        assert_eq!(v["success"], true);
        let d = v["dependents"].as_array().unwrap();
        assert_eq!(d.len(), 1, "B[Base] 应被 B[User] 依赖，实际: {d:?}");
        assert_eq!(d[0]["table"], "B");
        assert_eq!(d[0]["name"], "User");
        // A[Base] 没有被 B[User] 依赖（DAX 未限定引用优先同表）。
        let va = measures_dependents(&model, "A", "Base");
        assert_eq!(va["dependents"].as_array().unwrap().len(), 0);
    }

    #[test]
    fn measures_dependents_ignores_literals_and_comments() {
        // 删除前风险提示不能把字符串字面量 / 注释里的 [Base] 当成真实依赖（2026-12-26）。
        let model = json!({
            "tables": [{"name": "T", "measures": [
                {"name": "Base", "expression": "1"},
                {"name": "LiteralOnly", "expression": "\"[Base]\" & \" see [Base] \""},
                {"name": "CommentOnly", "expression": "// [Base]\n-- [Base]\n/* [Base] */\n1"},
                {"name": "Real", "expression": "CALCULATE([Base])"}
            ]}]
        });
        let v = measures_dependents(&model, "T", "Base");
        let d = v["dependents"].as_array().unwrap();
        assert_eq!(d.len(), 1, "只有 Real 是真实依赖方: {d:?}");
        assert_eq!(d[0]["name"], "Real");
    }
}
