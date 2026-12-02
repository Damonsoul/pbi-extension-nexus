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
    let date_ref = if date_column.contains(']') {
        date_column.to_string()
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
    let groups: Vec<String> = if groups.is_empty() {
        vec![String::new()]
    } else {
        groups.to_vec()
    };

    let mut ops: Vec<Value> = Vec::new();
    for g in &groups {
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
                let name = if g.is_empty() {
                    format!("{} {}", base, suffix)
                } else {
                    format!("{} {} {}", g, base, suffix)
                };
                let folder = if folder_prefix.is_empty() {
                    g.clone()
                } else {
                    format!("{}{}", folder_prefix, g)
                };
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

    // 名字 -> 索引（首个命中）
    let mut key_to_idx: HashMap<String, usize> = HashMap::new();
    for (i, (_, mn, _)) in entries.iter().enumerate() {
        key_to_idx.entry(canon(mn)).or_insert(i);
    }

    // 反向边：被引用者 -> [引用它的度量值]
    let mut used_by: Vec<Vec<usize>> = vec![Vec::new(); entries.len()];
    for (i, (_, _, expr)) in entries.iter().enumerate() {
        let mut rest = expr.as_str();
        while let Some(p) = rest.find('[') {
            let after = &rest[p + 1..];
            match after.find(']') {
                Some(q) => {
                    let token = &after[..q];
                    let k = format!("[{}]", token.to_lowercase());
                    if let Some(&j) = key_to_idx.get(&k) {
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
            "message": format!("{}：未发生任何更改。", action)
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
    Ok(json!({
        "success": true,
        "applied": arr.len(),
        "message": format!("{}：已提交 {} 个 TMSL 操作。", action, arr.len())
    }))
}

pub async fn batch_replace_apply(
    port: u16,
    catalog: &str,
    items: &[Value],
    rules: &[Value],
    create_new: bool,
    scope: (bool, bool, bool, bool),
) -> Result<Value, String> {
    let ops = batch_replace_tmsl(catalog, items, rules, create_new, scope)?;
    let arr = ops.as_array().cloned().unwrap_or_default();
    if arr.is_empty() {
        return Ok(json!({"success": true, "applied": 0, "message": "批量替换度量值：未发生任何更改。"}));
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
            let table = s(body.get("parentObject").and_then(|x| x.get("table"))
                .or_else(|| body.get("object").and_then(|x| x.get("table"))));
            let obj = body.get("object");
            let old_name = s(obj.and_then(|x| x.get("measure")));
            let def = body.get("measure").ok_or_else(|| format!("批量替换失败（第 {} / {} 个操作）：缺少度量值定义", i + 1, arr.len()))?;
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
            "message": format!("批量替换度量值：已提交 {} 个 TOM 操作。", applied)
        }));
    }
    apply_tmsl_batch(port, catalog, "批量替换度量值", &ops).await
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

pub async fn batch_delete_apply(
    port: u16,
    catalog: &str,
    measures: &[Value],
) -> Result<Value, String> {
    let ops = batch_delete_tmsl(catalog, measures)?;
    let http_result = apply_tmsl_batch(port, catalog, "批量删除度量值", &ops)
        .await
        .unwrap_or_else(|e| json!({"success": false, "msg": e}));
    if http_result.get("success").and_then(Value::as_bool) == Some(true) {
        return Ok(http_result);
    }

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
        return Ok(json!({"success": true, "applied": 0, "message": "批量删除度量值：未发生任何更改。"}));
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
    Ok(json!({
        "success": true,
        "applied": deleted,
        "transport": "dotnet-native",
        "message": format!("批量删除度量值：已提交 {deleted} 个 TMSL 操作。")
    }))
}

pub async fn add_last_refresh_apply(port: u16, catalog: &str) -> Result<Value, String> {
    let ops = add_last_refresh_tmsl(catalog)?;
    apply_tmsl_batch(port, catalog, "新增最后刷新时间", &ops).await
}

pub async fn update_holidays_apply(
    port: u16,
    catalog: &str,
    start: i32,
    end: i32,
) -> Result<Value, String> {
    let ops = update_holidays_tmsl(catalog, start, end)?;
    apply_tmsl_batch(port, catalog, "更新节假日", &ops).await
}

pub async fn create_date_table_apply(
    port: u16,
    catalog: &str,
    start_year: i32,
    end_year: i32,
) -> Result<Value, String> {
    let ops = create_date_table_tmsl(catalog, start_year, end_year)?;
    apply_tmsl_batch(port, catalog, "创建日期表", &ops).await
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
    let ops = generate_time_intelligence_tmsl(
        catalog,
        base_measures,
        date_column,
        groups,
        folder_prefix,
        target_table,
    )?;
    apply_tmsl_batch(port, catalog, "生成时间智能度量值", &ops).await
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
        let bases = [json!({"name":"销售额"})];
        let groups = vec!["Y".to_string()];
        let v =
            generate_time_intelligence_tmsl("Model", &bases, "Date", &groups, "时间智能/", "Sales")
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
        assert_eq!(arr[0]["create"]["measure"]["displayFolder"], "时间智能/Y");
        assert_eq!(arr[0]["create"]["parentObject"]["table"], "Sales");
    }

    #[test]
    fn generate_time_intelligence_multiates_groups() {
        let bases = [json!("销售额"), json!("利润")];
        let groups = vec!["A".to_string(), "B".to_string()];
        let v =
            generate_time_intelligence_tmsl("Model", &bases, "'Date'[Date]", &groups, "", "Sales")
                .unwrap();
        assert_eq!(v.as_array().unwrap().len(), 2 * 2 * 5);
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
}
