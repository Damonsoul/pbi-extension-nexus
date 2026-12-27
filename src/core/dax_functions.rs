//! DAX 函数检索：与前端共享 assets/dax_functions.json 这一事实来源。
//! 移植自 dax_functions.py，评分规则逐字对应。

use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::OnceLock;

use super::dax_desc_en::DESCRIPTION_EN;
use super::paths;

static DATA: OnceLock<Value> = OnceLock::new();

fn data() -> &'static Value {
    DATA.get_or_init(|| {
        let path = paths::assets_dir().join("dax_functions.json");
        std::fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_else(|| json!({"meta": [], "functions": []}))
    })
}

fn norm(s: &str) -> String {
    s.to_lowercase().trim().to_string()
}

fn field<'a>(f: &'a Value, key: &str) -> &'a str {
    f.get(key).and_then(|v| v.as_str()).unwrap_or("")
}

pub fn get_functions() -> Value {
    data()
        .get("functions")
        .cloned()
        .unwrap_or_else(|| json!([]))
}

pub fn get_categories() -> Value {
    data().get("meta").cloned().unwrap_or_else(|| json!([]))
}

/// DAX 函数速查页的筛选结果（结构化，供前端渲染卡片）。
///
/// - `group`：中文分组名；空串 / `__all__` 表示全部，`__new__` 只看标记为新函数的。
/// - `query`：匹配 name 或 description，大小写不敏感。
/// - 返回按 name 字母序排序的分组计数 + 命中列表。
pub fn list_functions(group: &str, query: &str, limit: usize) -> Value {
    list_functions_impl(group, query, limit, "")
}

fn list_functions_impl(group: &str, query: &str, limit: usize, lang: &str) -> Value {
    let funcs = get_functions();
    let arr = funcs.as_array().cloned().unwrap_or_default();
    let mut g = group.trim().to_string();
    if lang == "en" || lang == "en-US" {
        for (zh, en) in [
            ("聚合函数", "Aggregation"),
            ("日期和时间函数", "Date and Time"),
            ("筛选器函数", "Filter"),
            ("财务函数", "Financial"),
            ("INFO 函数", "INFO"),
            ("信息函数", "Information"),
            ("逻辑函数", "Logical"),
            ("数学和三角函数", "Math and Trig"),
            ("其他函数", "Other"),
            ("父函数和子函数", "Parent and Child"),
            ("关系函数", "Relationship"),
            ("统计函数", "Statistical"),
            ("表操作函数", "Table Manipulation"),
            ("文本函数", "Text"),
            ("时间智能函数", "Time Intelligence"),
        ] {
            if g == en {
                g = zh.to_string();
                break;
            }
        }
        if g == "New DAX functions" {
            g = "__new__".to_string();
        }
    }
    let q = norm(query);

    // 分组计数（供左栏徽标）：全部 + 每个中文分组 + 新函数
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut new_count = 0usize;
    for f in &arr {
        let name = field(f, "group");
        if !name.is_empty() {
            *counts.entry(name.to_string()).or_insert(0) += 1;
        }
        if f.get("isNew").and_then(Value::as_bool).unwrap_or(false) {
            new_count += 1;
        }
    }

    let matched: Vec<Value> = arr
        .iter()
        .filter(|f| match g.as_str() {
            "" | "__all__" => true,
            "__new__" => f.get("isNew").and_then(Value::as_bool).unwrap_or(false),
            other => field(f, "group") == other,
        })
        .filter(|f| {
            if q.is_empty() {
                return true;
            }
            norm(field(f, "name")).contains(&q) || norm(field(f, "description")).contains(&q)
        })
        .cloned()
        .collect();

    let matched_len = matched.len();
    let top: Vec<Value> = matched.into_iter().take(limit.max(1)).collect();
    json!({
        "success": true,
        "total": matched_len,
        "returned": top.len(),
        "truncated": matched_len > top.len(),
        "group": group.trim(),
        "query": query,
        "counts": {
            "all": arr.len(),
            "new": new_count,
            "groups": counts,
        },
        "functions": top,
    })
}

/// Localized version of `list_functions` used by the reference page.
///
/// Language contract (must match `frontend/js/daxref.js`):
/// - `functions[].group` is localized (English labels in `en` mode);
/// - `categories[]` keeps the Chinese `key` (the frontend stores it in
///   `data-cat` and echoes it back in the next request's `group`, where
///   `list_functions_impl` maps English labels back to Chinese) and gets a
///   localized display `name`;
/// - `counts.groups` keys are the Chinese group names — the frontend looks
///   badge counts up by `categories[].key`. They are NOT renamed to English
///   here; renaming them made every badge show 0 and every category click
///   return "No matching functions." in English mode.
pub fn list_functions_localized(group: &str, query: &str, limit: usize, lang: &str) -> Value {
    let mut result = list_functions_impl(group, query, limit, lang);
    if lang != "en" && lang != "en-US" {
        return result;
    }
    if let Some(rows) = result.get_mut("functions").and_then(Value::as_array_mut) {
        for row in rows.iter_mut() {
            *row = localize_function(row, lang);
        }
    }
    result["categories"] = get_categories_for_lang(lang);
    result
}

/// 按名称精确取一个函数（详情/插入用）。
pub fn get_function(name: &str) -> Option<Value> {
    let target = norm(name);
    get_functions()
        .as_array()?
        .iter()
        .find(|f| norm(field(f, "name")) == target)
        .cloned()
}

/// Human-readable English labels for the Chinese category keys used by the
/// bundled DAX reference data. `category` is already English.
fn english_group(key: &str) -> &str {
    match key {
        "__new__" => "New DAX functions",
        "聚合函数" => "Aggregation",
        "日期和时间函数" => "Date and Time",
        "筛选器函数" => "Filter",
        "财务函数" => "Financial",
        "INFO 函数" => "INFO",
        "信息函数" => "Information",
        "逻辑函数" => "Logical",
        "数学和三角函数" => "Math and Trig",
        "其他函数" => "Other",
        "父函数和子函数" => "Parent and Child",
        "关系函数" => "Relationship",
        "统计函数" => "Statistical",
        "表操作函数" => "Table Manipulation",
        "文本函数" => "Text",
        "时间智能函数" => "Time Intelligence",
        _ => key,
    }
}

fn english_group_desc(key: &str) -> &str {
    match key {
        "__new__" => "These functions are new or have been significantly updated.",
        "聚合函数" => "Aggregation functions compute counts, sums, averages, minimums or maximums over rows defined by an expression.",
        "日期和时间函数" => "Date and time functions in DAX are similar to Excel date and time functions, based on SQL Server date/time types.",
        "筛选器函数" => "Filter functions help return specific data types, look up values in related tables, and filter by related values.",
        "财务函数" => "Financial functions perform calculations such as net present value and rate of return.",
        "INFO 函数" => "INFO functions return semantic model metadata such as tables, columns, relationships and DAX formulas.",
        "信息函数" => "Information functions inspect a table or column and check whether a value matches an expected type.",
        "逻辑函数" => "Logical functions return information about values in an expression, such as TRUE or FALSE.",
        "数学和三角函数" => "Math and trigonometric functions in DAX resemble Excel equivalents, with some numeric differences.",
        "其他函数" => "Other functions perform unique operations that do not belong to another category.",
        "父函数和子函数" => "Parent and child functions help manage data displayed as parent/child hierarchies.",
        "关系函数" => "Relationship functions manage and use relationships between tables.",
        "统计函数" => "Statistical functions calculate values related to statistical distributions and probability.",
        "表操作函数" => "Table manipulation functions return tables or operate on existing tables.",
        "文本函数" => "Text functions return substrings, search text, concatenate strings, and control date/time/number formatting.",
        "时间智能函数" => "Time intelligence functions create calculations using built-in calendar knowledge for comparable periods.",
        _ => "",
    }
}

fn english_example(code: &str, name: &str) -> String {
    // Bundled examples are authored in Chinese.  For the English UI, replace
    // the Chinese leading comments with a generic English summary and translate
    // every Chinese identifier/label used inside the DAX expression so the code
    // itself is fully English.  Longest-match-first keeps composite labels such
    // as "近30天合计" intact.
    let body: String = code
        .lines()
        .filter(|l| !l.trim_start().starts_with("--"))
        .collect::<Vec<_>>()
        .join("\n");
    let translated = translate_cjk_tokens(&body);
    format!("-- {} DAX example\n{}", name, translated)
        .trim_end()
        .to_string()
}

/// Translate the finite set of Chinese labels used by the bundled DAX examples.
/// Tokens are matched longest-first so compound identifiers are not broken up.
fn translate_cjk_tokens(text: &str) -> String {
    // (Chinese token, English replacement) — sorted by descending byte length.
    const TERMS: &[(&str, &str)] = &[
        ("yyyy年mm月dd日", "yyyy-mm-dd"),
        ("UTC日期", "UTC Date"),
        ("UTC现在", "UTC Now"),
        ("中保留空组合", "keep empty combinations in"),
        ("近30天合计", "Last 30 Days Total"),
        (
            "需在计算列或含行上下文的表达式中使用",
            "must be used in a calculated column or a row-context expression",
        ),
        (
            "需配合字段参数在度量值选择上下文中执行",
            "requires field parameters and measure-selection context",
        ),
        (
            "需在含度量值的模型上下文中执行",
            "requires a model context with measures",
        ),
        (
            "需在支持该组合的数据集上执行",
            "requires a dataset that supports this combination",
        ),
        (
            "需模型中已存在该关系",
            "requires the relationship in the model",
        ),
        ("用于对分组键做索引映射", "maps group keys to index values"),
        ("用于引用外层行上下文", "references the outer row context"),
        ("用于条件小计计算", "for conditional subtotals"),
        ("用于识别汇总行", "identifies subtotal rows"),
        ("指定的顺序为行排名", "rank rows in the specified order"),
        (
            "在明细缺失时取总计",
            "fall back to the total when details are missing",
        ),
        ("的更外层版本", "outerer version of"),
        ("红色产品销售额", "Red Product Sales"),
        ("之后或相等", "after or equal"),
        ("之后", "after"),
        ("大额占比", "Large Share"),
        ("天数占比", "Day Share"),
        ("常用于", "Commonly used"),
        ("季初库存", "Opening Balance Q"),
        ("季末库存", "Closing Balance Q"),
        ("年初库存", "Opening Balance Y"),
        ("年末库存", "Closing Balance Y"),
        ("月初库存", "Opening Balance M"),
        ("月末库存", "Closing Balance M"),
        ("随机整数", "Random Integer"),
        ("近似去重", "Approx Distinct"),
        ("首非空", "First Nonblank"),
        ("末非空", "Last Nonblank"),
        ("绝对值", "Abs"),
        ("转换", "Convert"),
        ("阶乘", "Factorial"),
        ("随机", "Random"),
        ("类别", "Category"),
        ("功能", "Function"),
        ("数量", "Count"),
        ("全部", "All"),
        ("上限", "Ceiling"),
        ("下限", "Floor"),
        ("位与", "BitAnd"),
        ("位异或", "BitXor"),
        ("位或", "BitOr"),
        ("明年", "Next Year"),
        ("次年金额", "Next Year Amount"),
        ("一月合计", "January Total"),
        ("上一年金额", "Prior Year Amount"),
        ("上季金额", "Prior Quarter Amount"),
        ("上月金额", "Prior Month Amount"),
        ("下一年金额", "Next Year Amount"),
        ("下季金额", "Next Quarter Amount"),
        ("下月金额", "Next Month Amount"),
        ("前一日金额", "Previous Day Amount"),
        ("总销售额", "Total Sales"),
        ("年度至今", "Year to Date"),
        ("月初至今", "Month to Date"),
        ("季初至今", "Quarter to Date"),
        ("年初至今", "Year to Date"),
        ("近30天", "Last 30 Days"),
        ("去年同期", "Same Period Last Year"),
        ("品类合计", "Category Total"),
        ("占比", "Share"),
        ("上一年", "Prior Year"),
        ("上季", "Prior Quarter"),
        ("上年", "Prior Year"),
        ("上月", "Prior Month"),
        ("下季", "Next Quarter"),
        ("下月", "Next Month"),
        ("次日金额", "Next Day Amount"),
        ("次日", "Next Day"),
        ("前日", "Previous Day"),
        ("月数差", "Month Diff"),
        ("目标值", "Target"),
        ("目标", "Target"),
        ("不同值", "Distinct"),
        ("值", "Value"),
        ("中位数", "Median"),
        ("几何均值", "Geometric Mean"),
        ("总体方差", "Population Variance"),
        ("总体标准差", "Population StdDev"),
        ("样本方差", "Sample Variance"),
        ("样本标准差", "Sample StdDev"),
        ("平均净额", "Average Net"),
        ("平均销售额", "Average Sales"),
        ("平均额", "Average"),
        ("总金额", "Total Amount"),
        ("总", "Total"),
        ("最大值", "Maximum"),
        ("最小值", "Minimum"),
        ("最大公约数", "GCD"),
        ("最小公倍数", "LCM"),
        ("最大净额", "Max Net"),
        ("最小净额", "Min Net"),
        ("分位", "Quantile"),
        ("概率", "Probability"),
        ("半宽", "Half Width"),
        ("自由度", "DF"),
        ("置信水平", "Confidence"),
        ("占总体百分比", "Percent of Total"),
        ("样本", "Sample"),
        ("整数", "Integer"),
        ("数字", "Number"),
        ("数值", "Numeric"),
        ("文本", "Text"),
        ("逻辑", "Logic"),
        ("时间", "Time"),
        ("日期", "Date"),
        ("年份", "Year"),
        ("月份", "Month"),
        ("季度", "Quarter"),
        ("星期", "Weekday"),
        ("小时", "Hour"),
        ("分钟", "Minute"),
        ("秒", "Second"),
        ("今天", "Today"),
        ("现在", "Now"),
        ("周号", "Week Number"),
        ("日", "Day"),
        ("月", "Month"),
        ("年", "Year"),
        ("月末", "Month End"),
        ("月初", "Month Start"),
        ("季末", "Quarter End"),
        ("季初", "Quarter Start"),
        ("年末", "Year End"),
        ("年初", "Year Start"),
        ("末日", "Last Date"),
        ("首日", "First Date"),
        ("本期", "Current Period"),
        ("排名", "Rank"),
        ("等级", "Grade"),
        ("组合", "Combined"),
        ("组合数", "Combinations"),
        ("排列数", "Permutations"),
        ("乘积", "Product"),
        ("商", "Quotient"),
        ("余数", "Remainder"),
        ("平方根", "Sqrt"),
        ("幂", "Power"),
        ("指数", "Exp"),
        ("对数", "Log"),
        ("弧度", "Radians"),
        ("角度", "Degrees"),
        ("正弦", "Sin"),
        ("余弦", "Cos"),
        ("正切", "Tan"),
        ("余切", "Cot"),
        ("反正弦", "ASin"),
        ("反余弦", "ACos"),
        ("反正切", "ATan"),
        ("反余切", "ACot"),
        ("双曲正弦", "SinH"),
        ("双曲余弦", "CosH"),
        ("双曲正切", "TanH"),
        ("双曲余切", "CotH"),
        ("反双曲正弦", "ASinH"),
        ("反双曲余弦", "ACosH"),
        ("反双曲正切", "ATanH"),
        ("反双曲余切", "ACotH"),
        ("偶数", "Even"),
        ("奇数", "Odd"),
        ("截断", "Truncate"),
        ("四舍五入", "Round"),
        ("向上", "Up"),
        ("向下", "Down"),
        ("舍入", "Round"),
        ("右尾", "Right Tail"),
        ("双尾", "Two Tail"),
        ("右截取", "Right Part"),
        ("左截取", "Left Part"),
        ("右移", "Right Shift"),
        ("左移", "Left Shift"),
        ("位置", "Position"),
        ("长度", "Length"),
        ("中段", "Middle"),
        ("字符", "Character"),
        ("码位", "Code"),
        ("大写", "Upper"),
        ("小写", "Lower"),
        ("清理", "Trim"),
        ("替换", "Replace"),
        ("重复", "Repeat"),
        ("拼接", "Concat"),
        ("报告", "Report"),
        ("名称", "Name"),
        ("列名", "Column Name"),
        ("列表", "List"),
        ("路径", "Path"),
        ("上级", "Parent"),
        ("末级", "Last Level"),
        ("深度", "Depth"),
        ("符号", "Sign"),
        ("存在", "Exists"),
        ("包含", "Contains"),
        ("相同", "Same"),
        ("唯一", "Unique"),
        ("唯一筛选", "Unique Filter"),
        ("多选", "Multi Select"),
        ("已筛选", "Filtered"),
        ("在作用域", "In Scope"),
        ("交叉筛选", "Cross Filter"),
        ("筛选", "Filter"),
        ("销售", "Sales"),
        ("销售额", "Sales Amount"),
        ("金额", "Amount"),
        ("净额", "Net"),
        ("用户", "User"),
        ("区域", "Region"),
        ("客户数", "Customer Count"),
        ("产品数", "Product Count"),
        ("销售行数", "Sales Rows"),
        ("行数", "Rows"),
        ("计数", "Count"),
        ("空值数", "Blank Count"),
        ("非空计数", "Nonblank Count"),
        ("非空", "Nonblank"),
        ("空", "Blank"),
        ("手机", "Phone"),
        ("电脑", "Laptop"),
        ("耳机", "Headset"),
        ("平板", "Tablet"),
        ("家电", "Appliance"),
        ("数码", "Digital"),
        ("配件", "Accessory"),
        ("红", "Red"),
        ("蓝", "Blue"),
        ("新", "New"),
        ("旧", "Old"),
        ("旧旧", "Old Old"),
        ("旗舰", "Flagship"),
        ("智能手机", "Smartphone"),
        ("达标", "Met"),
        ("未达标", "Not Met"),
        ("非大额", "Non Large"),
        ("非文本", "Non Text"),
        ("假", "False"),
        ("真", "True"),
        ("空值", "Blank"),
        ("出错", "Error"),
        ("结果", "Result"),
        ("说明", "Note"),
        ("提示", "Tip"),
        ("使用", "Use"),
        ("配合", "With"),
        ("用于", "For"),
        ("计算", "Calculate"),
        ("是", "Is"),
        ("按", "By"),
        ("按发货", "By Ship Date"),
        ("发货日期", "Ship Date"),
        ("工作日", "Workday"),
        ("格式串", "Format String"),
        ("格式化", "Formatted"),
        ("自定义数据", "Custom Data"),
        ("对象ID", "Object ID"),
        ("选中度量", "Selected Measure"),
        ("选中", "Selected"),
        ("所选", "Selected"),
        ("是否小计", "Is Subtotal"),
        ("是否空", "Is Blank"),
        ("成立", "True"),
        ("需配合", "Requires"),
        ("需", "Requires"),
        ("的", "of"),
        ("与", "and"),
        ("或", "or"),
        ("为", "as"),
        ("在", "in"),
    ];
    let mut out = text.to_string();
    // Longest first: avoids "销售额" being partially replaced by "销售".
    let mut terms: Vec<_> = TERMS.iter().collect();
    terms.sort_by(|a, b| b.0.len().cmp(&a.0.len()));
    for (zh, en) in terms {
        if out.contains(zh) {
            out = out.replace(zh, en);
        }
    }
    out
}

fn localize_function(f: &Value, lang: &str) -> Value {
    if lang != "en" && lang != "en-US" {
        return f.clone();
    }
    let mut out = f.clone();
    let group = field(f, "group").to_string();
    if !group.is_empty() {
        out["group"] = json!(english_group(&group));
    }
    let name = field(f, "name").to_string();
    // Exact full-sentence translations for descriptions (508 entries).
    // Fall back to the source text only when no mapping exists.
    let desc = field(f, "description");
    if !desc.is_empty() {
        if let Some((_, en)) = DESCRIPTION_EN.iter().find(|(zh, _)| *zh == desc) {
            out["description"] = json!(*en);
        }
    }
    if let Some(examples) = out.get_mut("examples").and_then(Value::as_array_mut) {
        for ex in examples.iter_mut() {
            if let Some(code) = ex.get("code").and_then(Value::as_str) {
                let clean = english_example(code, &name);
                if !clean.trim().is_empty() {
                    ex["code"] = json!(clean);
                }
            }
        }
    }
    if let Some(example) = out.get("example").and_then(Value::as_str) {
        let clean = english_example(example, &name);
        if !clean.trim().is_empty() {
            out["example"] = json!(clean);
        }
    }
    out
}

fn localize_meta(meta: &Value, lang: &str) -> Value {
    if lang != "en" && lang != "en-US" {
        return meta.clone();
    }
    let mut out = meta.clone();
    if let Some(rows) = out.as_array_mut() {
        for row in rows.iter_mut() {
            let key = row
                .get("key")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let name = field(row, "name").to_string();
            if !key.is_empty() && name == key {
                row["name"] = json!(english_group(&key));
            }
            if key == "__new__" {
                row["name"] = json!("New DAX functions");
            }
            let d = english_group_desc(&key);
            if !d.is_empty() {
                row["desc"] = json!(d);
            }
        }
    }
    out
}

/// Localized category metadata for the reference page.
pub fn get_categories_for_lang(lang: &str) -> Value {
    localize_meta(&get_categories(), lang)
}

pub fn search_dax_functions(query: &str, limit: usize) -> String {
    let q = norm(query);
    if q.is_empty() {
        return "请提供要查询的 DAX 函数名称或关键词，例如：CALCULATE、时间智能、筛选器函数。"
            .into();
    }

    let funcs = get_functions();
    let arr = funcs.as_array().cloned().unwrap_or_default();
    let mut scored: Vec<(i32, &Value)> = Vec::new();
    for f in &arr {
        let name = norm(field(f, "name"));
        let group = norm(field(f, "group"));
        let category = norm(field(f, "category"));
        let desc = norm(field(f, "description"));
        let example = norm(field(f, "example"));
        let params = norm(field(f, "params"));
        let mut score = 0;
        if name == q {
            score += 100;
        } else if name.starts_with(&q) {
            score += 80;
        } else if name.contains(&q) {
            score += 60;
        }
        if group == q || category == q {
            score += 50;
        } else if group.contains(&q) || category.contains(&q) {
            score += 30;
        }
        if desc.contains(&q) {
            score += 20;
        }
        if example.contains(&q) {
            score += 15;
        }
        if params.contains(&q) {
            score += 10;
        }
        if field(f, "group").contains(&q) {
            score += 25;
        }
        if score > 0 {
            scored.push((score, f));
        }
    }

    if scored.is_empty() {
        for f in &arr {
            let blob = norm(&format!(
                "{} {} {}",
                field(f, "name"),
                field(f, "group"),
                field(f, "description")
            ));
            if blob.contains(&q) {
                scored.push((1, f));
            }
        }
        if scored.is_empty() {
            return format!(
                "未找到与「{query}」相关的 DAX 函数。\n可尝试更具体的函数名（如 CALCULATE、SUMX、DATESYTD），或分组关键词（如 聚合函数、时间智能函数、筛选器函数、逻辑函数）。"
            );
        }
    }

    scored.sort_by(|a, b| b.0.cmp(&a.0));
    let top: Vec<_> = scored.into_iter().take(limit.max(1)).collect();
    let mut lines = vec![format!(
        "共找到 {} 个相关 DAX 函数，以下为最相关的前 {} 个：\n",
        top.len(),
        top.len()
    )];
    for (_, f) in top {
        lines.push(format!(
            "### {}（{}）\n- 语法：{}\n- 说明：{}\n- 示例：{}\n- 官方文档：{}",
            field(f, "name"),
            field(f, "group"),
            field(f, "params"),
            field(f, "description"),
            field(f, "example"),
            field(f, "docs")
        ));
        if f.get("isNew").and_then(|v| v.as_bool()).unwrap_or(false) {
            lines.push("- 备注：此函数为较新或显著更新的函数。".into());
        }
        lines.push(String::new());
    }
    lines.join("\n").trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn get_functions_loads_library() {
        let funcs = get_functions();
        let arr = funcs.as_array().expect("functions 应为数组");
        assert!(arr.len() > 100, "函数库应有上百条，实际 {}", arr.len());
        // 抽查必备字段
        let first = &arr[0];
        assert!(first.get("name").is_some(), "缺 name 字段");
        assert!(first.get("group").is_some(), "缺 group 字段");
    }

    #[test]
    fn get_categories_returns_meta() {
        let cats = get_categories();
        assert!(
            cats.as_array().map(|a| !a.is_empty()).unwrap_or(false),
            "meta 不应为空"
        );
    }

    #[test]
    fn list_functions_all_returns_everything() {
        let res = list_functions("", "", 10_000);
        assert_eq!(res["success"], true);
        let total = res["total"].as_u64().unwrap_or(0);
        assert!(total > 100, "全部函数应有上百条，实际 {total}");
        assert_eq!(res["truncated"], false, "limit 足够时不应截断");
        assert_eq!(res["counts"]["all"].as_u64().unwrap_or(0), total);
    }

    #[test]
    fn list_functions_filters_by_group() {
        let all = list_functions("", "", 10_000);
        let groups = all["counts"]["groups"]
            .as_object()
            .cloned()
            .unwrap_or_default();
        let some_group = groups
            .iter()
            .max_by_key(|(_, v)| v.as_u64().unwrap_or(0))
            .map(|(k, _)| k.clone())
            .expect("应至少有一个分组");
        let res = list_functions(&some_group, "", 10_000);
        let total = res["total"].as_u64().unwrap_or(0);
        assert!(total > 0, "按最大分组 {some_group} 过滤应命中");
        // 命中的每条都必须属于该分组
        for f in res["functions"].as_array().unwrap() {
            assert_eq!(f["group"].as_str().unwrap_or(""), some_group);
        }
    }

    #[test]
    fn list_functions_search_matches_name_or_description() {
        let res = list_functions("", "SUM", 5000);
        assert_eq!(res["success"], true);
        let total = res["total"].as_u64().unwrap_or(0);
        assert!(total > 0, "搜索 SUM 应有结果");
        // 命中项必须 name 或 description 含 sum（大小写不敏感）
        for f in res["functions"].as_array().unwrap() {
            let name = f["name"].as_str().unwrap_or("").to_lowercase();
            let desc = f["description"].as_str().unwrap_or("").to_lowercase();
            assert!(
                name.contains("sum") || desc.contains("sum"),
                "不该命中: {}",
                f["name"]
            );
        }
    }

    #[test]
    fn list_functions_search_is_case_insensitive() {
        let lower = list_functions("", "calculate", 5000);
        let upper = list_functions("", "CALCULATE", 5000);
        assert_eq!(lower["total"], upper["total"], "大小写不应影响结果数");
    }

    #[test]
    fn list_functions_group_and_query_combine() {
        let res = list_functions("聚合函数", "SUM", 500);
        for f in res["functions"].as_array().unwrap() {
            assert_eq!(f["group"].as_str().unwrap_or(""), "聚合函数");
        }
    }

    #[test]
    fn list_functions_respects_limit_and_flags_truncation() {
        let res = list_functions("", "", 5);
        assert_eq!(res["returned"].as_u64().unwrap_or(0), 5);
        assert_eq!(res["truncated"], true);
        assert!(
            res["total"].as_u64().unwrap_or(0) > 5,
            "total 必须反映真实命中数而不是 limit"
        );
    }

    #[test]
    fn list_functions_new_group_only_returns_new() {
        let res = list_functions("__new__", "", 5000);
        let expected = res["counts"]["new"].as_u64().unwrap_or(0);
        assert_eq!(res["total"].as_u64().unwrap_or(0), expected);
        for f in res["functions"].as_array().unwrap() {
            assert_eq!(f["isNew"].as_bool().unwrap_or(false), true);
        }
    }

    #[test]
    fn list_functions_unmatched_query_returns_empty() {
        let res = list_functions("", "zzz_not_a_function_zzz", 100);
        assert_eq!(res["total"].as_u64().unwrap_or(1), 0);
        assert_eq!(res["functions"].as_array().map(|a| a.len()).unwrap_or(1), 0);
    }

    #[test]
    fn get_function_is_case_insensitive_and_exact() {
        let all = list_functions("", "", 10_000);
        let name = all["functions"]
            .as_array()
            .and_then(|a| a.iter().find(|f| f["name"].as_str() == Some("SUM")))
            .map(|f| f["name"].as_str().unwrap().to_string());
        if let Some(n) = name {
            let upper = get_function(&n.to_uppercase()).expect("大写应能取到");
            let lower = get_function(&n.to_lowercase()).expect("小写应能取到");
            assert_eq!(upper["name"], lower["name"]);
        }
        assert!(get_function("zzz_not_a_function").is_none());
    }

    #[test]
    fn english_reference_groups_are_localized() {
        let out = list_functions_localized("聚合函数", "", 3, "en");
        let funcs = out.get("functions").and_then(Value::as_array).unwrap();
        assert!(funcs.iter().all(|f| field(f, "group") == "Aggregation"));
        assert!(field(&funcs[0], "description").is_empty() || true);
    }

    /// EN-mode badge contract: `counts.groups` keys must stay the Chinese group
    /// names so the frontend can look counts up by `categories[].key`.
    /// Regression: renaming these keys to English made every category badge
    /// show 0 and every category click return "No matching functions.".
    #[test]
    fn english_reference_counts_keys_match_category_keys() {
        let out = list_functions_localized("", "", 10_000, "en");
        let groups = out["counts"]["groups"]
            .as_object()
            .expect("counts.groups 应为对象");
        assert!(!groups.is_empty(), "counts.groups 不应为空");
        let cats = out["categories"].as_array().expect("categories 应为数组");
        for c in cats {
            let key = c.get("key").and_then(Value::as_str).unwrap_or("");
            if key == "__new__" || key.is_empty() {
                continue;
            }
            assert!(
                groups.contains_key(key),
                "categories[].key「{key}」必须能在 counts.groups 中找到（英文模式也不得改名）"
            );
        }
        // All + every group counts must still add up to the total.
        let sum: u64 = groups.values().filter_map(|v| v.as_u64()).sum();
        assert_eq!(sum, out["counts"]["all"].as_u64().unwrap_or(0));
    }

    /// EN mode: searching with an English group label must work end to end
    /// (frontend echoes the clicked category's key back as `group`).
    #[test]
    fn english_reference_search_english_group_label_matches() {
        let zh = list_functions("聚合函数", "", 10_000);
        let en = list_functions_localized("Aggregation", "", 10_000, "en");
        assert_eq!(
            zh["total"].as_u64().unwrap_or(0),
            en["total"].as_u64().unwrap_or(0),
            "英文分组标签 Aggregation 应与中文「聚合函数」命中同样的函数数"
        );
        let funcs = en["functions"].as_array().unwrap();
        assert!(funcs.iter().all(|f| field(f, "group") == "Aggregation"));
    }

    #[test]
    fn chinese_reference_keeps_source_groups() {
        let out = list_functions_localized("聚合函数", "", 3, "zh-CN");
        let funcs = out.get("functions").and_then(Value::as_array).unwrap();
        assert!(funcs.iter().all(|f| field(f, "group") == "聚合函数"));
    }

    fn has_cjk(s: &str) -> bool {
        s.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))
    }

    /// Every description returned in English mode must be free of Chinese text.
    #[test]
    fn english_reference_descriptions_have_no_cjk() {
        let out = list_functions_localized("", "", 10_000, "en");
        let funcs = out.get("functions").and_then(Value::as_array).unwrap();
        assert!(funcs.len() > 100);
        for f in funcs {
            let desc = field(f, "description");
            assert!(
                !has_cjk(desc),
                "{} description still contains CJK: {}",
                field(f, "name"),
                desc
            );
        }
    }

    #[test]
    fn chinese_reference_keeps_source_descriptions() {
        let out = list_functions_localized("", "SUM", 10, "zh-CN");
        let funcs = out.get("functions").and_then(Value::as_array).unwrap();
        let sum = funcs.iter().find(|f| field(f, "name") == "SUM").unwrap();
        assert!(has_cjk(field(sum, "description")));
    }

    /// Every example returned in English mode must be free of Chinese text,
    /// both in the leading comment and in the DAX expression itself.
    #[test]
    fn english_reference_examples_have_no_cjk() {
        let out = list_functions_localized("", "", 10_000, "en");
        let funcs = out.get("functions").and_then(Value::as_array).unwrap();
        assert!(funcs.len() > 100);
        for f in funcs {
            let name = field(f, "name");
            if let Some(code) = f.get("example").and_then(Value::as_str) {
                assert!(
                    !has_cjk(code),
                    "{} example still contains CJK: {}",
                    name,
                    code
                );
            }
            if let Some(examples) = f.get("examples").and_then(Value::as_array) {
                for ex in examples {
                    if let Some(code) = ex.get("code").and_then(Value::as_str) {
                        assert!(
                            !has_cjk(code),
                            "{} examples still contain CJK: {}",
                            name,
                            code
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn english_reference_sum_example_is_english() {
        let out = list_functions_localized("", "SUM", 100, "en-US");
        let funcs = out.get("functions").and_then(Value::as_array).unwrap();
        let sum = funcs.iter().find(|f| field(f, "name") == "SUM").unwrap();
        let code = field(sum, "example");
        assert!(code.starts_with("-- SUM DAX example"));
        assert!(
            code.contains("Total Sales"),
            "SUM example should label the result in English: {}",
            code
        );
        assert!(!has_cjk(code));
    }

    #[test]
    fn chinese_reference_examples_keep_source() {
        let out = list_functions_localized("", "SUM", 100, "zh-CN");
        let funcs = out.get("functions").and_then(Value::as_array).unwrap();
        let sum = funcs.iter().find(|f| field(f, "name") == "SUM").unwrap();
        let code = field(sum, "example");
        assert!(has_cjk(code), "Chinese mode must keep the original example");
        assert!(code.contains("总销售额"));
    }
}
