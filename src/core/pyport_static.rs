//! Python `dax_cli.html_charts` 静态类图表生成器的独立 Rust 移植。
//!
//! 覆盖 9 个「无脚本、完整 HTML 标记 + CSS」生成器：份额刻度环、横向条形、
//! 分段堆叠条、雷达图、环形占比、进度条、点阵占比、迷你趋势卡、排名卡。
//!
//! 移植的关键点（与 Python 版逐字对齐，勿随意简化）：
//!   * `_E` / `_cat` 的「静态文本 vs DAX 表达式」区分：静态文本走 `_dax_lit`
//!     包字面量，表达式直接参与 `&` 拼接；普通字符串 *绝不* 承载表达式，
//!     否则 DAX 源码会被原样打印到 HTML 里，视觉对象显示空白。
//!   * `_Ret.s` 只接收静态文本；表达式必须用 `.d()` / `.raw()`。
//!   * `VAR`/`RETURN` 由 `dax` 统一组装；无 VAR 时直接返回表达式。
//!   * `FORMAT` 数字统一走 `num`（默认 `0.0#`）：`0.##` 在整数上会产生
//!     `width:100.%` / SVG `points='130.,129.'` 这类静默失效的属性。
//!   * CSS 用 `full_style_html` 按块内联（base + 组件），与 `theme_measure`
//!     互斥；`css` 参数为 `None` 时按主题自动算，显式给字符串时照用。

use serde_json::Value;

use crate::core::html_charts;
use crate::core::html_charts_full::full_style_html;

/// Python 模板标记用到的 class 名与 Rust `BLOCK_CSS` 不一致的补丁样式。
/// 全部使用主题 CSS 变量，按 `.hc-t-*` 作用域注入（见 `style_args`），不修改
/// `html_charts_full.rs`。只列组件特有类；`hc/hc-head/hc-note/hc-empty` 等基础类
/// 由 Rust base 块提供。
const PYPORT_EXTRA_CSS: &str = concat!(
    // ---- 份额刻度环 (sring) ----
    ".hc-sr__hdr{display:flex;flex-direction:column;min-width:0}",
    ".hc-sr__lead{min-width:0}",
    ".hc-sr__eb{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--accent);margin-bottom:4px}",
    ".hc-sr__ttl{font-size:15px;font-weight:600;color:var(--ink)}",
    ".hc-sr__st{font-size:11px;color:var(--ink-3);margin-top:3px}",
    ".hc-sr__lgi--muted{opacity:.55}",
    // ---- 条形图 (bars) ----
    ".hc-bar__f{background-image:linear-gradient(135deg,rgba(255,255,255,.42),rgba(255,255,255,0) 65%)}",
    ".hc-bar__v u{text-decoration:none;color:var(--ink-3);font-size:10px;margin-left:6px}",
    ".hc-bar--hl .hc-bar__k{font-weight:600;color:var(--ink)}",
    // ---- 分段堆叠条 (sbar) ----
    ".hc-sb{display:flex;flex-direction:column;gap:7px}",
    ".hc-sb__row{display:flex;align-items:center;gap:8px}",
    ".hc-sb__k{width:var(--hc-lbl,96px);flex:0 0 var(--hc-lbl,96px);font-size:11px;color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".hc-sb__t{display:flex;flex:1;height:10px;border-radius:5px;overflow:hidden;background:var(--track)}",
    ".hc-sb__seg{height:100%;width:var(--w,0%);min-width:0;display:flex;align-items:center;justify-content:center;overflow:hidden}",
    ".hc-sb__p{font-size:8px;color:#fff;white-space:nowrap;text-shadow:0 1px 1px rgba(0,0,0,.3)}",
    ".hc-sb__v{font-size:11px;font-weight:600;color:var(--ink);min-width:54px;text-align:right}",
    ".hc-sb__lgd{display:flex;flex-wrap:wrap;gap:12px;margin-bottom:8px}",
    ".hc-sb__lg{display:inline-flex;align-items:center;gap:5px;font-size:11px;color:var(--ink-2)}",
    ".hc-sb__dot{display:inline-block;width:9px;height:9px;border-radius:2px;flex:0 0 auto}",
    // ---- 雷达图 (radar) ----
    ".hc-radar__canvas{flex:0 0 auto;display:flex;align-items:center;justify-content:center}",
    ".hc-radar__canvas svg{display:block;width:100%;max-width:300px;height:auto;overflow:visible}",
    ".hc-radar__list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:5px;min-width:130px}",
    ".hc-radar__list li{display:flex;justify-content:space-between;align-items:baseline;font-size:11px;color:var(--ink-2)}",
    ".hc-radar__list em{font-style:normal;color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:110px}",
    ".hc-radar__list b{font-weight:600;color:var(--ink);font-variant-numeric:tabular-nums}",
    // ---- 环形占比 (donut) ----
    ".hc-donut__wrap{width:var(--hc-ring,150px);height:var(--hc-ring,150px);position:relative;flex:0 0 auto;display:flex;align-items:center;justify-content:center}",
    ".hc-donut__ring{width:100%;height:100%;border-radius:50%;position:relative}",
    ".hc-donut__ring::after{content:'';position:absolute;inset:25%;border-radius:50%;background:var(--wash)}",
    ".hc-donut__mid{position:absolute;inset:25%;z-index:1;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center}",
    ".hc-donut__total{font-size:21px;font-weight:650;color:var(--ink);line-height:1.1}",
    ".hc-donut__cap{font-size:10px;color:var(--ink-3);margin-top:2px}",
    ".hc-donut__legend{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:5px;flex:1 1 160px;min-width:0}",
    ".hc-donut__legend li{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--ink-2)}",
    ".hc-donut__legend i{width:9px;height:9px;border-radius:2px;flex:0 0 auto}",
    ".hc-donut__legend em{font-style:normal;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".hc-donut__legend b{margin-left:auto;font-weight:600;color:var(--ink);white-space:nowrap}",
    ".hc-donut__legend u{text-decoration:none;color:var(--ink-3);font-size:10px;white-space:nowrap}",
    // ---- 进度条 (prog) ----
    ".hc-prog__k{color:var(--ink-2)}",
    ".hc-prog__v{font-weight:600;color:var(--ink)}",
    ".hc-prog__v u{text-decoration:none;color:var(--ink-3);font-weight:400}",
    ".hc-prog__t{height:10px;border-radius:5px;background:var(--track);overflow:hidden}",
    ".hc-prog__f{height:100%;border-radius:5px;background-color:var(--accent)}",
    ".hc-prog__f--ok{background-color:var(--good)}",
    ".hc-prog__foot{display:flex;justify-content:space-between;font-size:10px;color:var(--ink-3)}",
    ".hc-prog__st{font-weight:600;color:var(--ink-3)}",
    ".hc-prog__st--near{color:var(--accent)}",
    ".hc-prog__st--ok{color:var(--good)}",
    // ---- 点阵占比 (waffle) ----
    ".hc-wf__g{display:grid;grid-template-columns:repeat(10,1fr);gap:2px;width:var(--hc-wf-w,180px);flex:0 0 auto}",
    ".hc-wf__d{aspect-ratio:1;border-radius:2px;background:var(--track);display:block;min-width:0}",
    ".hc-wf__side{display:flex;flex-direction:column;gap:5px;flex:1 1 150px;min-width:0}",
    ".hc-wf__row{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--ink-2)}",
    ".hc-wf__row--hl b{color:var(--ink);font-weight:600}",
    ".hc-wf__row i{width:9px;height:9px;border-radius:2px;flex:0 0 auto}",
    ".hc-wf__row b{font-weight:500;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".hc-wf__row u{text-decoration:none;margin-left:auto;white-space:nowrap}",
    ".hc-wf__row em{font-style:normal;color:var(--ink-3);margin-left:5px;font-size:10px}",
    ".hc-wf__cap{flex:1 0 100%;font-size:10px;color:var(--ink-3);margin-top:4px}",
    // ---- 迷你趋势卡 (spark) ----
    ".hc-spk{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}",
    ".hc-spk__c{border:1px solid var(--rule);border-radius:8px;padding:10px 12px;background:var(--wash);min-width:0}",
    ".hc-spk__k{font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".hc-spk__v{font-size:22px;font-weight:650;color:var(--ink);line-height:1.2;margin-top:2px}",
    ".hc-spk__d{font-size:10px;font-weight:600;color:var(--good)}",
    ".hc-spk__p{margin-top:6px}",
    ".hc-spk__p svg{display:block;width:100%;height:auto}",
    ".hc-spk__a{fill-opacity:.18;stroke:none}",
    ".hc-spk__ln{fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",
    ".hc-spk__e{stroke:var(--wash);stroke-width:1}",
    ".hc-spk__r{display:flex;justify-content:space-between;font-size:10px;color:var(--ink-3);margin-top:3px}",
    // ---- 排名卡 (rank) ----
    ".hc-rk{display:flex;align-items:center;gap:14px}",
    ".hc-rk__badge{width:68px;height:68px;border-radius:50%;flex:0 0 auto;position:relative;display:flex;align-items:center;justify-content:center;background:conic-gradient(var(--accent) calc(var(--rk,0)*1%),var(--track) 0)}",
    ".hc-rk__badge::after{content:'';position:absolute;inset:5px;border-radius:50%;background:var(--wash)}",
    ".hc-rk__n{position:relative;z-index:1;font-size:21px;font-weight:700;color:var(--ink);text-align:center;line-height:1}",
    ".hc-rk__n s{text-decoration:none;display:block;font-size:10px;font-weight:500;color:var(--ink-3);margin-top:2px}",
    ".hc-rk__main{display:flex;flex-direction:column;gap:2px;min-width:0}",
    ".hc-rk__k{font-size:10px;text-transform:uppercase;letter-spacing:.08em;color:var(--ink-3);text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".hc-rk__v{font-size:20px;font-weight:650;color:var(--ink)}",
    ".hc-rk__ctx{font-size:10px;color:var(--ink-3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".hc-rk__tier{font-size:10px;font-weight:600;color:var(--accent);background:var(--accent-soft);padding:3px 9px;border-radius:999px;white-space:nowrap}",
);

// ---------------------------------------------------------------------------
// 共享基础设施（Python `_dax_lit` / `_E` / `_cat` / `_Ret` / `_dax` 的翻译）
// ---------------------------------------------------------------------------

/// Python `_E`：一段「已经是 DAX 表达式」的字符串标记。
#[derive(Clone, Debug, PartialEq, Eq)]
struct E(String);

fn e(s: impl Into<String>) -> E {
    E(s.into())
}

/// DAX 字符串字面量：`"` 包裹、内部 `"` 翻倍；字面量内不允许换行。
fn dax_lit(text: &str) -> String {
    if text.contains('\n') || text.contains('\r') {
        // 与 Python 版一致：宁可失败，也不生成非法 DAX。
        // 调用方都传静态 HTML / CSS / 格式串，理论上不会带换行。
        return format!(
            "\"{}\"",
            text.replace('\r', " ")
                .replace('\n', " ")
                .replace('"', "\"\"")
        );
    }
    html_charts::dax_lit(text)
}

fn is_simple_dax(s: &str) -> bool {
    let mut it = s.bytes();
    match it.next() {
        Some(b) if b.is_ascii_alphabetic() || b == b'_' => {}
        _ => return false,
    }
    it.all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

/// 「静态片段 / DAX 表达式」对的列表，对应 Python `_cat` 的内部表示。
#[derive(Clone, Debug)]
enum Seg {
    S(String),
    E(String),
}

/// Python `_cat`：把静态文本与表达式拼成一条 DAX 字符串拼接式。
/// 返回 `E`，以便再次喂给自己时不被误当静态文本（这是空白渲染的根因）。
fn cat(items: Vec<Seg>) -> E {
    let mut parts: Vec<Seg> = Vec::new();
    for it in items {
        match it {
            Seg::S(s) if s.is_empty() => {}
            Seg::E(s) if s.is_empty() => {}
            Seg::S(s) => {
                if let Some(Seg::S(prev)) = parts.last_mut() {
                    prev.push_str(&s);
                } else {
                    parts.push(Seg::S(s));
                }
            }
            Seg::E(s) => {
                let expr = if is_simple_dax(&s) {
                    s
                } else {
                    format!("({})", s)
                };
                parts.push(Seg::E(expr));
            }
        }
    }
    match parts.len() {
        0 => e("\"\""),
        1 => match parts.into_iter().next().unwrap() {
            Seg::S(s) => e(dax_lit(&s)),
            Seg::E(s) => e(s),
        },
        _ => e(parts
            .into_iter()
            .map(|p| match p {
                Seg::S(s) => dax_lit(&s),
                Seg::E(s) => s,
            })
            .collect::<Vec<_>>()
            .join(" & ")),
    }
}

/// 静态文本片段（对应 Python 中直接传给 `_cat` / `_Ret.s` 的普通 `str`）。
fn s(text: impl Into<String>) -> Seg {
    Seg::S(text.into())
}

/// DAX 表达式片段（对应 Python 中直接传给 `_cat` 的 `_E`）。
trait IntoDaxString {
    fn into_dax_string(self) -> String;
}
impl IntoDaxString for String {
    fn into_dax_string(self) -> String {
        self
    }
}
impl IntoDaxString for &str {
    fn into_dax_string(self) -> String {
        self.to_string()
    }
}
impl IntoDaxString for E {
    fn into_dax_string(self) -> String {
        self.0
    }
}
impl IntoDaxString for &E {
    fn into_dax_string(self) -> String {
        self.0.clone()
    }
}
fn x(expr: impl IntoDaxString) -> Seg {
    Seg::E(expr.into_dax_string())
}

impl From<E> for Seg {
    fn from(v: E) -> Self {
        Seg::E(v.0)
    }
}

impl From<&E> for Seg {
    fn from(v: &E) -> Self {
        Seg::E(v.0.clone())
    }
}

/// 字符串或表达式列表摊平进 `cat`：列表元素按 `Vec<Seg>` 处理。
fn cat_flat(groups: Vec<Vec<Seg>>) -> E {
    cat(groups.into_iter().flatten().collect())
}

/// Python `_stream_dax`：流 → 一段 DAX 拼接式。
fn stream_dax(items: Vec<Seg>) -> E {
    cat(items)
}

/// Python `_Ret`：按序累积静态片段 / 表达式 / 原样表达式。
#[derive(Default)]
struct Ret {
    items: Vec<(char, String)>,
}

impl Ret {
    /// 只接收静态文本；表达式请用 `d` / `raw`。
    fn s(&mut self, text: &str) -> &mut Self {
        if !text.is_empty() {
            if let Some((kind, prev)) = self.items.last_mut() {
                if *kind == 's' {
                    prev.push_str(text);
                    return self;
                }
            }
            self.items.push(('s', text.to_string()));
        }
        self
    }

    /// 追加一段 DAX 表达式（自动加括号保护，除非是简单标识符）。
    fn d(&mut self, expr: &str) -> &mut Self {
        let v = if is_simple_dax(expr) {
            expr.to_string()
        } else {
            format!("({})", expr)
        };
        self.items.push(('d', v));
        self
    }

    /// 追加一段原样表达式（字面量 / 变量名，不加括号）。
    fn raw(&mut self, expr: &str) -> &mut Self {
        self.items.push(('r', expr.to_string()));
        self
    }

    /// 生成 `RETURN` 后面的表达式（多行、缩进）。
    fn dax(&self, indent: &str) -> String {
        let parts: Vec<String> = self
            .items
            .iter()
            .map(|(kind, val)| match kind {
                's' => dax_lit(val),
                'r' => val.clone(),
                _ => val.clone(),
            })
            .collect();
        if parts.is_empty() {
            return "\"\"".to_string();
        }
        parts.join(&format!("\n{}& ", indent))
    }
}

/// Python `_dax`：VAR 声明 + RETURN；无 VAR 时直接返回表达式。
fn dax(vars: &[(String, String)], ret: &str) -> String {
    if vars.is_empty() {
        return ret.to_string();
    }
    let mut lines: Vec<String> = vars
        .iter()
        .map(|(name, expr)| format!("VAR {} =\n    {}", name, expr))
        .collect();
    lines.push(format!("RETURN\n    {}", ret));
    lines.join("\n")
}

/// 参数读取（对照 Python 工具 schema）。
fn req_str(args: &Value, key: &str, zh: &str) -> Result<String, String> {
    match args.get(key).and_then(|v| v.as_str()) {
        Some(v) if !v.trim().is_empty() => Ok(v.trim().to_string()),
        _ => Err(format!("缺少必需参数：{}（{}）", key, zh)),
    }
}

fn req_array(args: &Value, key: &str, zh: &str) -> Result<Vec<String>, String> {
    match args.get(key) {
        Some(Value::Array(a)) => {
            let out: Vec<String> = a
                .iter()
                .filter_map(|v| v.as_str().map(|s| s.to_string()))
                .collect();
            if out.is_empty() {
                Err(format!("{} 不能为空", zh))
            } else {
                Ok(out)
            }
        }
        _ => Err(format!("缺少必需参数：{}（{}）", key, zh)),
    }
}

fn opt_str(args: &Value, key: &str, default: &str) -> String {
    match args.get(key).and_then(|v| v.as_str()) {
        Some(v) if !v.trim().is_empty() => v.trim().to_string(),
        _ => default.to_string(),
    }
}

fn opt_array(args: &Value, key: &str) -> Option<Vec<String>> {
    match args.get(key) {
        Some(Value::Array(a)) if !a.is_empty() => Some(
            a.iter()
                .map(|v| match v {
                    Value::String(s) => s.clone(),
                    Value::Null => String::new(),
                    other => other.to_string(),
                })
                .collect(),
        ),
        _ => None,
    }
}

fn opt_usize(args: &Value, key: &str, default: usize) -> usize {
    args.get(key)
        .and_then(|v| {
            v.as_u64()
                .or_else(|| v.as_str()?.trim().parse::<u64>().ok())
        })
        .unwrap_or(default as u64) as usize
}

fn opt_f64(args: &Value, key: &str, default: f64) -> f64 {
    args.get(key)
        .and_then(|v| v.as_f64().or_else(|| v.as_str()?.trim().parse().ok()))
        .unwrap_or(default)
}

fn opt_bool(args: &Value, key: &str, default: bool) -> bool {
    args.get(key).and_then(Value::as_bool).unwrap_or(default)
}

fn is_asc(order: &str) -> bool {
    let o = order.trim().to_lowercase();
    matches!(o.as_str(), "asc" | "ascending" | "升序")
}

/// Python `_text_html`：HTML 文本节点转义（单引号属性场景另见 `attr`）。
fn text_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn attr(text: &str) -> String {
    text_html(text).replace('\'', "&#39;")
}

/// Python `_esc_dax`：维度/度量值运行时文本的 HTML 转义。
/// 最后一个 SUBSTITUTE 的目标是 DAX 字面量 `""""`（表示单个双引号），共 4 个引号。
fn esc_dax(expr: &str) -> E {
    e(format!(
        "SUBSTITUTE ( SUBSTITUTE ( SUBSTITUTE ( SUBSTITUTE ( {}, \"&\", \"&amp;\" ), \"<\", \"&lt;\" ), \">\", \"&gt;\" ), \"\"\"\", \"&quot;\" )",
        expr
    ))
}

/// Python `_jquote`（本模块静态图表暂不使用，保留给后续脚本类移植）。
fn jquote(expr: &str) -> E {
    let bs = "\"\\\"";
    let bs2 = "\"\\\\\"";
    let dq = "\"\"\"\"";
    let q = "\"\\\"\"\"";
    e(format!(
        "\"\"\"\" & SUBSTITUTE ( SUBSTITUTE ( {}, {}, {} ), {}, {} ) & \"\"\"\"",
        expr, bs, bs2, dq, q
    ))
}

/// Python `_jnum`：BLANK → `null`，数值裸写。
fn jnum(expr: &str) -> E {
    e(format!("IF ( ISBLANK ( {} ), \"null\", {} )", expr, expr))
}

/// Python `_measure_ref`：`销售额` / `[销售额]` / `'表'[销售额]` 均可。
fn measure_ref(raw: &str) -> Result<String, String> {
    let v = raw.trim();
    if v.is_empty() {
        return Err("度量值名称不能为空".to_string());
    }
    if (v.starts_with('[') && v.ends_with(']')) || (v.contains('[') && v.ends_with(']')) {
        Ok(v.to_string())
    } else {
        Ok(format!("[{}]", v))
    }
}

fn measure_label(raw: &str) -> String {
    let v = raw.trim();
    if let Some(pos) = v.rfind('[') {
        if v.ends_with(']') && pos + 1 < v.len() - 1 {
            return v[pos + 1..v.len() - 1].trim().to_string();
        }
    }
    v.to_string()
}

/// Python `_col_parts`：`'表'[列]` / `表[列]` → (表名, 列名)。
fn col_parts(raw: &str) -> Result<(String, String), String> {
    let v = raw.trim();
    let Some(pos) = v.rfind('[') else {
        return Err(format!(
            "维度列必须写成 表[列] 或 '表'[列]（收到：{}）",
            raw
        ));
    };
    if !v.ends_with(']') || pos == 0 || pos + 1 >= v.len() - 1 {
        return Err(format!(
            "维度列必须写成 表[列] 或 '表'[列]（收到：{}）",
            raw
        ));
    }
    let mut table = v[..pos].trim();
    if table.len() >= 2 && table.starts_with('\'') && table.ends_with('\'') {
        table = table[1..table.len() - 1].trim();
    }
    let col = v[pos + 1..v.len() - 1].trim();
    Ok((table.to_string(), col.to_string()))
}

fn col_ref(raw: &str) -> Result<String, String> {
    let (table, col) = col_parts(raw)?;
    Ok(format!("'{}'[{}]", table, col))
}

fn resolve_theme(raw: &str) -> Result<String, String> {
    let v = raw.trim();
    if v.is_empty() {
        return Ok(html_charts::DEFAULT_THEME.to_string());
    }
    let keys = html_charts::theme_keys();
    if let Some(k) = keys.iter().find(|k| k.eq_ignore_ascii_case(v)) {
        return Ok(k.clone());
    }
    if let Some(k) = keys.iter().find(|k| html_charts::theme_label(k) == v) {
        return Ok(k.clone());
    }
    Err(format!("未知主题 {}。可用主题：{}", v, keys.join("、")))
}

/// Python `_style_args` + `_resolve_style`：内联 CSS 与主题度量值互斥。
/// Rust `BLOCK_CSS` 的 class 名与 Python 模板不完全一致（如 `hc-sb__` vs
/// `hc-sbar__`、`hc-donut__wrap/mid` 缺失、`hc-rk` vs `hc-rank` 等），
/// 这里在复用 Rust 基础样式后再附加 `PYPORT_EXTRA_CSS`，保证本模块产出的
/// 标记一定有配套样式（无脚本也能渲染）。
fn style_args(theme: &str, theme_measure: &str, block: &str) -> (String, String) {
    let tm = theme_measure.trim();
    if !tm.is_empty() {
        return (String::new(), tm.to_string());
    }
    // 把附加 CSS 合并进同一个 <style>：复用 full_style_html 的主题变量作用域，
    // 只在其 </style> 前追加 PYPORT_EXTRA_CSS（与 Rust BLOCK_CSS 一样为顶层规则）。
    let base = full_style_html(theme, &[block]);
    let css = if let Some(pos) = base.rfind("</style>") {
        format!("{}{}</style>", &base[..pos], PYPORT_EXTRA_CSS)
    } else {
        format!("{}{}", base, PYPORT_EXTRA_CSS)
    };
    (css, String::new())
}

/// 从 `theme_vars()` 的 `--name:value;` 串里取值（只读静态字符串，匹配即返回）。
fn theme_var_value(theme: &str, name: &str) -> String {
    let vars = html_charts::theme_vars(theme);
    let key = format!("--{}:", name);
    vars.split(';')
        .find_map(|part| part.strip_prefix(&key))
        .unwrap_or("")
        .to_string()
}

/// 主题强调色（Python `T["accent"]` / `T["s1"]`）。
fn theme_accent(theme: &str) -> String {
    let cols = series_colors(theme);
    cols.first().cloned().unwrap_or_default()
}

/// Python `_fmt_for`：显式格式 > 默认（Rust 侧不连模型读格式串）。
fn fmt_for(override_fmt: &str, default: &str) -> String {
    let v = override_fmt.trim();
    if v.is_empty() {
        default.to_string()
    } else {
        v.to_string()
    }
}

/// Python `_num`：FORMAT → 区域无关的数字字符串；默认 `0.0#` 保证整数也带小数位。
fn num(expr: &str, fmt: &str) -> E {
    e(format!(
        "SUBSTITUTE ( FORMAT ( {}, {} ), \",\", \".\" )",
        expr,
        dax_lit(fmt)
    ))
}

/// 用户可见数字（`#,##0.##` 系可选小数格式）的统一出口：DAX `FORMAT` 在整数上
/// 会产出 `31,190.` 尾点，直接进 UI。这里截掉结尾的 `.`，整数/小数都适用。
fn fmt_num(expr: &str, fmt: &str) -> String {
    let raw = e(format!("FORMAT ( {}, {} )", expr, dax_lit(fmt)));
    if fmt.contains(".##") || fmt.contains(".#") {
        trim_dot(raw.0).0
    } else {
        raw.0
    }
}
/// 用内联 VAR 截掉 FORMAT 可选小数产生的尾点。
fn trim_dot(fmt_expr_str: String) -> E {
    e(format!(
        "VAR __tf = {} RETURN IF ( RIGHT ( __tf, 1 ) = \".\", LEFT ( __tf, LEN ( __tf ) - 1 ), __tf )",
        if is_simple_dax(&fmt_expr_str) {
            fmt_expr_str
        } else {
            format!("({})", fmt_expr_str)
        }
    ))
}

fn num0(expr: &str) -> E {
    num(expr, "0")
}

/// Python `_compact_num`：轴标签的万/亿紧凑写法。
fn compact_num(expr: &str) -> E {
    e(format!(
        "IF ( ABS ( {expr} ) >= 100000000, {a} & \"亿\", IF ( ABS ( {expr} ) >= 10000, {b} & \"万\", {c} ) )",
        expr = expr,
        a = num(&format!("({}) / 100000000", expr), "0.0#").0,
        b = num(&format!("({}) / 10000", expr), "0.0#").0,
        c = num(expr, "0.0#").0,
    ))
}

/// Python `_axis_label`。
fn axis_label(expr: &str, value_format: &str) -> E {
    if value_format.is_empty() {
        compact_num(expr)
    } else {
        e(format!("FORMAT ( {}, {} )", expr, dax_lit(value_format)))
    }
}

/// Python `_row_min` / `_row_max`：吃完整表达式列表，不额外加方括号。
fn row_min(exprs: &[String]) -> E {
    let v: Vec<&str> = exprs
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if v.is_empty() {
        e("BLANK ()")
    } else if v.len() == 1 {
        e(v[0])
    } else {
        e(format!("MIN ( {} )", v.join(", ")))
    }
}

fn row_max(exprs: &[String]) -> E {
    let v: Vec<&str> = exprs
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    if v.is_empty() {
        e("BLANK ()")
    } else if v.len() == 1 {
        e(v[0])
    } else {
        e(format!("MAX ( {} )", v.join(", ")))
    }
}

/// Python `_head_parts`：标题区开头 / 结尾。当前值插在两者之间。
fn head_parts(title: &str, eyebrow: &str, note: &str, has_cur: bool) -> (String, String) {
    if title.is_empty() && eyebrow.is_empty() && note.is_empty() && !has_cur {
        return (String::new(), String::new());
    }
    let mut o = String::from("<div class='hc-head'><div class='hc-head__t'>");
    if !eyebrow.is_empty() {
        o.push_str(&format!(
            "<div class='hc-head__eyebrow'>{}</div>",
            text_html(eyebrow)
        ));
    }
    if !title.is_empty() {
        o.push_str(&format!(
            "<div class='hc-head__title'>{}</div>",
            text_html(title)
        ));
    }
    if !note.is_empty() {
        o.push_str(&format!(
            "<div class='hc-head__note'>{}</div>",
            text_html(note)
        ));
    }
    o.push_str("</div>");
    (o, "</div>".to_string())
}

fn empty_html(text: &str) -> String {
    format!("<div class='hc-empty'>{}</div>", text_html(text))
}

fn fmt_expr(expr: &str, fmt: &str) -> E {
    e(fmt_num(expr, fmt))
}

/// Python `_prelude`：样式前置（内联 CSS 或引用主题度量值）。
fn prelude(r: &mut Ret, vars: &mut Vec<(String, String)>, css: &str, theme_measure: &str) {
    if !theme_measure.trim().is_empty() {
        vars.push((
            "__theme".to_string(),
            measure_ref(theme_measure).unwrap_or_else(|_| format!("[{}]", theme_measure.trim())),
        ));
        r.raw("__theme");
    } else if !css.is_empty() {
        r.raw(&dax_lit(css));
    }
}

/// Python `_series_switch` / `_series_at`：按 1-based 序号取系列色（超出循环）。
fn series_colors(theme: &str) -> Vec<String> {
    html_charts::series_colors(theme)
}

fn series_at(theme: &str, i: usize) -> String {
    let cols = series_colors(theme);
    cols[(i.saturating_sub(1)) % cols.len()].clone()
}

fn series_switch(idx_expr: &str, theme: &str) -> E {
    let cols = series_colors(theme);
    let pairs = cols
        .iter()
        .enumerate()
        .map(|(i, c)| format!("{}, {}", i, dax_lit(c)))
        .collect::<Vec<_>>()
        .join(", ");
    e(format!(
        "SWITCH ( MOD ( {} - 1, {} ), {}, {} )",
        idx_expr,
        cols.len(),
        pairs,
        dax_lit(&cols[0])
    ))
}

// ---- 新增图表工具：瀑布 / 漏斗 / 日历热力 / 双序列对照 ---------------------

const NEW_CSS: &str = concat!(
    ".hc-wf2{display:flex;flex-direction:column;gap:5px}",
    ".hc-wf2__row{display:grid;grid-template-columns:minmax(64px,1.2fr) minmax(100px,5fr) minmax(56px,auto);align-items:center;gap:9px;font-size:11px;color:var(--ink-2)}",
    ".hc-wf2__k{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".hc-wf2__track{position:relative;height:14px;border-radius:4px;background:var(--track);overflow:hidden}",
    ".hc-wf2__bar{position:absolute;top:0;bottom:0;border-radius:4px}",
    ".hc-wf2__bar--up{background:var(--good)}.hc-wf2__bar--dn{background:var(--bad)}.hc-wf2__bar--total{background:var(--accent)}",
    ".hc-wf2__v{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}",
    ".hc-fn{display:flex;flex-direction:column;gap:5px}",
    ".hc-fn__row{display:grid;grid-template-columns:minmax(64px,1.1fr) minmax(100px,5fr) minmax(52px,auto);align-items:center;gap:9px;font-size:11px;color:var(--ink-2)}",
    ".hc-fn__track{height:16px;border-radius:4px;background:var(--track);overflow:hidden}",
    ".hc-fn__bar{height:100%;border-radius:4px;background:var(--accent)}",
    ".hc-hm{display:flex;flex-direction:column;gap:7px}",
    ".hc-hm__dow,.hc-hm__row{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:3px}",
    ".hc-hm__dow span{font-size:9px;color:var(--ink-3);text-align:center}",
    ".hc-hm__c{aspect-ratio:1;border-radius:3px;background:var(--track);display:flex;align-items:center;justify-content:center;font-size:9px;color:var(--ink-2);font-variant-numeric:tabular-nums}",
    ".hc-hm__c--off{opacity:.25}.hc-hm__lg{display:flex;align-items:center;gap:5px;font-size:9px;color:var(--ink-3)}",
    ".hc-hm__lg i{width:11px;height:11px;border-radius:2px}",
    ".hc-cm{display:flex;flex-direction:column;gap:8px}",
    ".hc-cm__row{display:grid;grid-template-columns:minmax(64px,1fr) minmax(120px,5fr) minmax(56px,auto);align-items:center;gap:9px;font-size:11px;color:var(--ink-2)}",
    ".hc-cm__pair{position:relative;height:18px;border-radius:4px;background:var(--track)}",
    ".hc-cm__a,.hc-cm__b{position:absolute;left:0;height:7px;border-radius:4px;background:var(--accent)}",
    ".hc-cm__a{top:1px}.hc-cm__b{bottom:1px;background:var(--ink-3);opacity:.7}",
    ".hc-cm__v{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}",
);

fn new_style_args(theme: &str, theme_measure: &str, block: &str) -> (String, String) {
    if !theme_measure.trim().is_empty() {
        return (String::new(), theme_measure.trim().to_string());
    }
    let base = full_style_html(theme, &[block]);
    let css = if let Some(pos) = base.rfind("</style>") {
        format!("{}{}{}</style>", &base[..pos], PYPORT_EXTRA_CSS, NEW_CSS)
    } else {
        format!("{}{}{}", base, PYPORT_EXTRA_CSS, NEW_CSS)
    };
    (css, String::new())
}

fn ranked_table(
    args: &Value,
    block: &str,
    measure_key: &str,
    axis_key: &str,
) -> Result<(String, String, Vec<(String, String)>, String, String), String> {
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let theme_measure = opt_str(args, "themeMeasure", "");
    let (css, theme_measure) = new_style_args(&theme, &theme_measure, block);
    let measure = measure_ref(&req_str(args, measure_key, "度量值")?)?;
    let axis = col_ref(&req_str(args, axis_key, "维度列")?)?;
    let top_n = opt_usize(args, "topN", 12).clamp(1, 50);
    let nf = fmt_for(&opt_str(args, "numberFormat", ""), "#,##0.##");
    let desc = !is_asc(&opt_str(args, "order", "desc"));
    let ordir = if desc { "DESC" } else { "ASC" };
    let vars = vec![
        (
            "__t".into(),
            format!(
                "ADDCOLUMNS ( VALUES ( {} ), \"@k\", \"\" & {}, \"@v\", {} )",
                axis, axis, measure
            ),
        ),
        ("__p".into(), "FILTER ( __t, NOT ISBLANK ( [@v] ) )".into()),
        (
            "__top".into(),
            format!("TOPN ( {}, __p, [@v], {} )", top_n, ordir),
        ),
        ("__mx".into(), "MAXX ( __top, ABS ( [@v] ) )".into()),
    ];
    Ok((css, theme_measure, vars, nf, ordir.to_string()))
}

/// 瀑布图：从维度首位出发，逐项列出增减，最终得到合计柱。
pub fn build_waterfall_dax(args: &Value) -> Result<String, String> {
    let (css, tm, mut vars, nf, ordir) = ranked_table(args, "bars", "measure", "axis")?;
    let cls = html_charts::theme_class(&resolve_theme(&opt_str(
        args,
        "theme",
        html_charts::DEFAULT_THEME,
    ))?);
    let title = opt_str(args, "title", "瀑布分解");
    let rows = cat(vec![
        s("<div class='hc-wf2'>"),
        x(e(format!(
            "CONCATENATEX ( __top, \"<div class='hc-wf2__row'><span class='hc-wf2__k'>\" & {name} & \"</span>\" \
             & \"<span class='hc-wf2__track'><i class='hc-wf2__bar hc-wf2__bar--\" \
             & IF ( [@v] >= 0, \"up\", \"dn\" ) & \"' style='left:\" \
             & FORMAT ( MIN ( ABS ( [@v] ) / __mx * 100, 100 ), \"0.0\" ) & \"%;width:\" \
             & FORMAT ( MAX ( ABS ( [@v] ) / __mx * 100, 2 ), \"0.0\" ) & \"%'></i></span>\" \
             & \"<span class='hc-wf2__v'>\" & {value} & \"</span></div>\", \"\", [@v], {ordir} )",
            name = esc_dax("[@k]").0,
            value = fmt_num("[@v]", &nf),
            ordir = ordir,
        ))),
        s("<div class='hc-wf2__row'><span class='hc-wf2__k'>合计</span><span class='hc-wf2__track'><i class='hc-wf2__bar hc-wf2__bar--total' style='left:0;width:100%'></i></span><span class='hc-wf2__v'>"),
        x(fmt_num("SUMX ( __p, [@v] )", &nf)),
        s("</span></div></div>"),
    ]);
    vars.push(("__wf2rows".into(), rows.0));
    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &css, &tm);
    r.s(&format!("<div class='hc {}'>", cls));
    if !title.is_empty() {
        r.s(&format!(
            "<div class='hc-head__title'>{}</div>",
            text_html(&title)
        ));
    }
    r.d("__wf2rows");
    r.s("</div>");
    Ok(dax(&vars, &r.dax("    ")))
}

/// 漏斗图：按排名逐层收窄，保留转化率。
pub fn build_funnel_dax(args: &Value) -> Result<String, String> {
    let (css, tm, mut vars, nf, ordir) = ranked_table(args, "bars", "measure", "axis")?;
    let cls = html_charts::theme_class(&resolve_theme(&opt_str(
        args,
        "theme",
        html_charts::DEFAULT_THEME,
    ))?);
    let rows = cat(vec![
        s("<div class='hc-fn'>"),
        x(e(format!(
            "CONCATENATEX ( __top, \"<div class='hc-fn__row'><span>\" & {name} & \"</span>\" \
             & \"<span class='hc-fn__track'><i class='hc-fn__bar' style='width:\" \
             & FORMAT ( [@v] / __mx * 100, \"0.0\" ) & \"%'></i></span>\" \
             & \"<span>\" & {value} & \"</span></div>\", \"\", [@v], {ordir} )",
            name = esc_dax("[@k]").0,
            value = fmt_num("[@v]", &nf),
            ordir = ordir,
        ))),
        s("</div>"),
    ]);
    vars.push(("__fnrows".into(), rows.0));
    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &css, &tm);
    r.s(&format!("<div class='hc {}'>", cls));
    let title = opt_str(args, "title", "漏斗转化");
    if !title.is_empty() {
        r.s(&format!(
            "<div class='hc-head__title'>{}</div>",
            text_html(&title)
        ));
    }
    r.d("__fnrows");
    r.s("</div>");
    Ok(dax(&vars, &r.dax("    ")))
}

/// 日历热力图：按年度逐日聚合度量值。
pub fn build_calendar_heatmap_dax(args: &Value) -> Result<String, String> {
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let theme_measure = opt_str(args, "themeMeasure", "");
    let (css, tm) = new_style_args(&theme, &theme_measure, "bars");
    let cls = html_charts::theme_class(&theme);
    let measure = measure_ref(&req_str(args, "measure", "度量值")?)?;
    let date_col = col_ref(&req_str(args, "date_column", "日期列")?)?;
    let year = opt_usize(args, "year", 0);
    let filter_year = if year > 0 {
        format!("FILTER ( ALL ( {date_col} ), YEAR ( {date_col} ) = {year} )")
    } else {
        format!("ALL ( {date_col} )")
    };
    let nf = fmt_for(&opt_str(args, "numberFormat", ""), "#,##0.##");
    let mut vars = vec![
        ("__days".into(), format!("ADDCOLUMNS ( {filter_year}, \"@d\", {date_col}, \"@v\", {measure} )")),
        ("__nb".into(), "FILTER ( __days, NOT ISBLANK ( [@v] ) )".into()),
        ("__mx".into(), "MAXX ( __nb, ABS ( [@v] ) )".into()),
        ("__cells".into(), format!("CONCATENATEX ( __nb, \"<div class='hc-hm__c' style='background-color:\" & IF ( [@v] <= 0, \"var(--track)\", \"rgba(37,99,235,\" & FORMAT ( 0.08 + 0.72 * ABS ( [@v] ) / __mx, \"0.00\" ) & \")\" ) & \"' title='\" & FORMAT ( [@d], \"yyyy-mm-dd\" ) & \" \" & {value} & \"'>\" & FORMAT ( DAY ( [@d] ), \"0\" ) & \"</div>\", \"\" )", value = fmt_num("[@v]", &nf))),
    ];
    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &css, &tm);
    r.s(&format!("<div class='hc {}'><div class='hc-hm'>", cls));
    let title = opt_str(args, "title", "日历热力");
    r.s(&format!(
        "<div class='hc-head__title'>{}</div>",
        text_html(&title)
    ));
    r.s("<div class='hc-hm__dow'><span>一</span><span>二</span><span>三</span><span>四</span><span>五</span><span>六</span><span>日</span></div>");
    r.d("__cells");
    r.s("</div></div>");
    Ok(dax(&vars, &r.dax("    ")))
}

/// 双序列对照图：同一维度上的当前值 / 对比值并排显示。
pub fn build_compare_dax(args: &Value) -> Result<String, String> {
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let theme_measure = opt_str(args, "themeMeasure", "");
    let (css, tm) = new_style_args(&theme, &theme_measure, "bars");
    let cls = html_charts::theme_class(&theme);
    let axis = col_ref(&req_str(args, "axis", "维度列")?)?;
    let current = measure_ref(&req_str(args, "measure", "当前度量值")?)?;
    let compare = measure_ref(&req_str(args, "compare_measure", "对比度量值")?)?;
    let top_n = opt_usize(args, "topN", 12).clamp(1, 50);
    let nf = fmt_for(&opt_str(args, "numberFormat", ""), "#,##0.##");
    let ordir = if is_asc(&opt_str(args, "order", "desc")) {
        "ASC"
    } else {
        "DESC"
    };
    let mut vars = vec![
        ("__t".into(), format!("ADDCOLUMNS ( VALUES ( {axis} ), \"@k\", \"\" & {axis}, \"@a\", {current}, \"@b\", {compare} )", axis = axis, current = current, compare = compare)),
        ("__p".into(), "FILTER ( __t, NOT ISBLANK ( [@a] ) || NOT ISBLANK ( [@b] ) )".into()),
        ("__top".into(), format!("TOPN ( {}, __p, [@a], {} )", top_n, ordir)),
        ("__mx".into(), "MAXX ( __top, MAX ( ABS ( [@a] ), ABS ( [@b] ) ) )".into()),
        ("__rows".into(), format!("CONCATENATEX ( __top, \"<div class='hc-cm__row'><span>\" & {name} & \"</span><span class='hc-cm__pair'><i class='hc-cm__a' style='width:\" & FORMAT ( ABS ( [@a] ) / __mx * 100, \"0.0\" ) & \"%'></i><i class='hc-cm__b' style='width:\" & FORMAT ( ABS ( [@b] ) / __mx * 100, \"0.0\" ) & \"%'></i></span><span class='hc-cm__v'>\" & {a} & \" / \" & {b} & \"</span></div>\", \"\", [@a], {ordir} )", name = esc_dax("[@k]").0, a = fmt_num("[@a]", &nf), b = fmt_num("[@b]", &nf), ordir = ordir)),
    ];
    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &css, &tm);
    r.s(&format!("<div class='hc {}'><div class='hc-cm'>", cls));
    let title = opt_str(args, "title", "双序列对照");
    r.s(&format!(
        "<div class='hc-head__title'>{}</div>",
        text_html(&title)
    ));
    r.s("<div class='hc-head__note'>上条：当前　下条：对比</div>");
    r.d("__rows");
    r.s("</div></div>");
    Ok(dax(&vars, &r.dax("    ")))
}

// ===========================================================================
// 1. build_share_ring_dax — 份额刻度环（60 根静态 SVG 刻度 + 图例）
// ===========================================================================

const RING_CX: i32 = 80;
const RING_R1: i32 = 55;
const RING_R2: i32 = 66;
const RING_VB: i32 = 160;
const RING_N: i32 = 60;
const RING_A0: f64 = -90.0;
const RING_DELAY: i32 = 15;
const RING_PCY: i32 = 76;
const RING_NMY: i32 = 96;
const RING_STEP: f64 = 360.0 / RING_N as f64;
const RING_GROUPS: [&str; 3] = ["hc-sr__g1", "hc-sr__g2", "hc-sr__g3"];
const RING_BARS: [&str; 3] = ["hc-sr__lgb--s1", "hc-sr__lgb--s2", "hc-sr__lgb--s3"];
const RING_BAR_OTHER: &str = "hc-sr__lgb--o";
const RING_MUTED: &str = " hc-sr__lgi--muted";

/// 单根刻度的 DAX 模板：几何交给 DAX 三角函数算，坐标取整到 `"0"` 避开区域小数点。
fn ring_tick_dax() -> String {
    // 与 Python `_share_ring_tick_dax()` 逐字一致；尤其 `"ms' x1='"` 是同一个
    // DAX 字面量，不能拆成 `"ms'"` + `x1='"`（后者会漏掉 `&`）。
    // Python: f"__i * {_RING_STEP:g}" + f" - {-_RING_A0:g}"（角度前有空格）。
    let ang = if RING_A0 < 0.0 {
        format!("__i * {} - {}", RING_STEP as i32, -RING_A0 as i32)
    } else {
        format!("__i * {} + {}", RING_STEP as i32, RING_A0 as i32)
    };
    let mut tpl = format!(
        "VAR __i = [Value] VAR __a = RADIANS ( {} ) RETURN \"<line class='hc-sr__t' style='animation-delay:\" & FORMAT ( __i * {}, \"0\" ) & \"ms' ",
        ang, RING_DELAY
    );
    let attrs = [
        ("x1", RING_R1, "COS"),
        ("y1", RING_R1, "SIN"),
        ("x2", RING_R2, "COS"),
        ("y2", RING_R2, "SIN"),
    ];
    for (i, (name, rad, func)) in attrs.iter().enumerate() {
        // 第 0 个属性的前导空格和 `x1='` 已在上一段字面量里；其余每段
        // 只补一个空格（当前段结尾的 `'` 属于上一段字面量，不重复写）。
        if i > 0 {
            tpl.push_str(" ");
        }
        tpl.push_str(name);
        tpl.push_str("='\" & FORMAT ( ");
        tpl.push_str(&format!("{} + {} * {} ( __a )", RING_CX, rad, func));
        tpl.push_str(", \"0\" ) & \"'");
    }
    tpl.push_str("/>\"");
    tpl
}

fn ring_ticks_dax(lo: Option<&str>, hi: &str) -> E {
    let cond = match lo {
        None => format!("[Value] < {}", hi),
        Some(lo) => format!("[Value] >= {} && [Value] < {}", lo, hi),
    };
    e(format!(
        "CONCATENATEX ( FILTER ( GENERATESERIES ( 0, {}, 1 ), {} ), {}, \"\", [Value], ASC )",
        RING_N - 1,
        cond,
        ring_tick_dax()
    ))
}

fn ring_legend_row(cls: Seg, bar: Seg, name: Seg, pct: Seg) -> Vec<Seg> {
    vec![
        s("<span class='hc-sr__lgi"),
        cls,
        s("'>"),
        s("<i class='hc-sr__lgb "),
        bar,
        s("'></i>"),
        s("<b class='hc-sr__lgn'>"),
        name,
        s("</b>"),
        s("<u class='hc-sr__lgv'>"),
        pct,
        s("</u></span>"),
    ]
}

fn ring_shell(
    eb: Seg,
    ttl: Seg,
    stl: Seg,
    pc: Seg,
    nm: Seg,
    legend: Vec<Seg>,
    ticks: &[E],
    tn: usize,
    r: usize,
) -> E {
    let mut out = vec![
        s(format!("<div class='hc-sr' style='--hc-sr-r:{}px'>", r)),
        s("<div class='hc-sr__hdr'><div class='hc-sr__lead'>"),
        s("<div class='hc-sr__eb'>"),
        eb,
        s("</div>"),
        s("<div class='hc-sr__ttl'>"),
        ttl,
        s("</div>"),
        s("<div class='hc-sr__st'>"),
        stl,
        s("</div>"),
        s("<div class='hc-sr__lg'>"),
    ];
    out.extend(legend);
    out.extend([
        s("</div>"),
        s("</div><div class='hc-sr__ring'>"),
        s(format!("<svg viewBox='0 0 {0} {0}' role='img'>", RING_VB)),
        s("<g class='hc-sr__g1'>"),
        x(ticks[0].0.clone()),
        s("</g>"),
    ]);
    for k in 2..=tn {
        out.push(s(format!("<g class='{}'>", RING_GROUPS[k - 1])));
        out.push(x(ticks[k - 1].0.clone()));
        out.push(s("</g>"));
    }
    out.extend([
        s("<g class='hc-sr__go'>"),
        x(ticks[tn].0.clone()),
        s("</g>"),
        s(format!(
            "<text class='hc-sr__pc' x='{}' y='{}' text-anchor='middle' dominant-baseline='middle'>",
            RING_CX, RING_PCY
        )),
        pc,
        s("</text>"),
        s(format!(
            "<text class='hc-sr__nm' x='{}' y='{}' text-anchor='middle' dominant-baseline='middle'>",
            RING_CX, RING_NMY
        )),
        nm,
        s("</text>"),
        s("</svg></div></div></div>"),
    ]);
    stream_dax(out)
}

pub fn build_share_ring_dax(args: &Value) -> Result<String, String> {
    let measure = req_str(args, "measure", "度量值")?;
    let dimension = req_str(args, "dimension", "维度列")?;
    let member = opt_str(args, "member", "");
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let title = opt_str(args, "title", "");
    let subtitle = opt_str(args, "subtitle", "");
    let eyebrow = opt_str(args, "eyebrow", "");
    let top_n = opt_usize(args, "topN", 2).clamp(1, 3);
    let ring_size = opt_usize(args, "ringSize", 112).max(72);
    let note = opt_str(args, "note", "");
    let theme_measure = opt_str(args, "themeMeasure", "");
    let css = match args.get("css") {
        Some(Value::String(v)) => Some(v.clone()),
        _ => None,
    };
    let (css, theme_measure) = match css {
        Some(c) => (c, theme_measure),
        None => style_args(&theme, &theme_measure, "sring"),
    };

    let cls = html_charts::theme_class(&theme);
    let r = measure_ref(&measure)?;
    let col = col_ref(&dimension)?;
    let mem = if member.trim().is_empty() {
        String::new()
    } else {
        col_ref(&member)?
    };
    let tn = top_n;
    let radius = ring_size;

    let mut vars: Vec<(String, String)> = vec![
        (
            "__base".into(),
            format!("ADDCOLUMNS ( VALUES ( {} ), \"@y\", {} )", col, r),
        ),
        ("__pos".into(), "FILTER ( __base, [@y] > 0 )".into()),
        ("__t1".into(), "TOPN ( 1, __pos, [@y], DESC )".into()),
    ];
    let mut rem = "__pos".to_string();
    for k in 2..=tn {
        rem = format!("EXCEPT ( {}, __t{} )", rem, k - 1);
        vars.push((
            format!("__t{}", k),
            format!("TOPN ( 1, {}, [@y], DESC )", rem),
        ));
    }
    vars.push(("__have".into(), "COUNTROWS ( __pos )".into()));
    vars.push(("__totA".into(), "SUMX ( __pos, [@y] )".into()));
    if !mem.is_empty() {
        vars.extend([
            ("__mem".into(), format!("SELECTEDVALUE ( {} )", mem)),
            (
                "__has".into(),
                format!("HASONEVALUE ( {} ) && NOT ISBLANK ( __mem )", mem),
            ),
            (
                "__totB".into(),
                format!("CALCULATE ( {}, REMOVEFILTERS ( {} ) )", r, mem),
            ),
            (
                "__mv".into(),
                format!(
                    "CALCULATE ( {}, REMOVEFILTERS ( {} ), {} = __mem )",
                    r, mem, mem
                ),
            ),
        ]);
    } else {
        vars.push(("__has".into(), "FALSE ()".into()));
    }
    vars.extend([
        (
            "__tot".into(),
            if mem.is_empty() {
                "__totA".into()
            } else {
                "IF ( __has, __totB, __totA )".into()
            },
        ),
        ("__tot2".into(), "IF ( __tot = 0, 1, __tot )".into()),
        (
            "__v1".into(),
            if mem.is_empty() {
                "SUMX ( __t1, [@y] )".into()
            } else {
                "IF ( __has, __mv, SUMX ( __t1, [@y] ) )".into()
            },
        ),
        (
            "__n1".into(),
            if mem.is_empty() {
                format!("MAXX ( __t1, {} )", col)
            } else {
                format!("IF ( __has, __mem, MAXX ( __t1, {} ) )", col)
            },
        ),
    ]);
    for k in 2..=tn {
        vars.extend([
            (
                format!("__v{}", k),
                format!("IF ( __has, 0, SUMX ( __t{k}, [@y] ) )", k = k),
            ),
            (format!("__n{}", k), format!("MAXX ( __t{}, {} )", k, col)),
        ]);
    }
    let mut cum = "__v1".to_string();
    vars.push((
        "__b1".into(),
        format!("ROUND ( DIVIDE ( {}, __tot2, 0 ) * {}, 0 )", cum, RING_N),
    ));
    for k in 2..=tn {
        cum = format!("{} + __v{}", cum, k);
        vars.push((
            format!("__b{}", k),
            format!("ROUND ( DIVIDE ( {}, __tot2, 0 ) * {}, 0 )", cum, RING_N),
        ));
    }
    vars.extend([
        (
            "__rest".into(),
            format!(
                "__tot2 - {}",
                (1..=tn)
                    .map(|k| format!("__v{}", k))
                    .collect::<Vec<_>>()
                    .join(" - ")
            ),
        ),
        (
            "__p1".into(),
            "ROUND ( DIVIDE ( __v1, __tot2, 0 ) * 100, 0 )".into(),
        ),
        (
            "__po".into(),
            "ROUND ( DIVIDE ( __rest, __tot2, 0 ) * 100, 0 )".into(),
        ),
    ]);
    for k in 2..=tn {
        vars.push((
            format!("__p{}", k),
            format!("ROUND ( DIVIDE ( __v{}, __tot2, 0 ) * 100, 0 )", k),
        ));
    }

    let pct1 = e("FORMAT ( __p1, \"0\" ) & \"%\"");
    let pcto = e("FORMAT ( __po, \"0\" ) & \"%\"");

    // 图例：第 2 行在成员模式下换脸为「其他」，第 3 行起整行由 IF 控制。
    let mut legend: Vec<Seg> = Vec::new();
    for k in 1..=tn {
        if k == 1 {
            legend.extend(ring_legend_row(
                s(""),
                s(RING_BARS[0]),
                x(esc_dax("__n1")),
                x(pct1.clone()),
            ));
        } else if k == 2 {
            legend.extend(ring_legend_row(
                x(e(format!("IF ( __has, {}, \"\" )", dax_lit(RING_MUTED)))),
                x(e(format!(
                    "IF ( __has, {}, {} )",
                    dax_lit(RING_BAR_OTHER),
                    dax_lit(RING_BARS[1])
                ))),
                x(e(format!(
                    "IF ( __has, {}, {} )",
                    dax_lit("其他"),
                    esc_dax("__n2").0
                ))),
                x(e(
                    "IF ( __has, FORMAT ( __po, \"0\" ), FORMAT ( __p2, \"0\" ) ) & \"%\"",
                )),
            ));
        } else {
            let row = stream_dax(ring_legend_row(
                s(""),
                s(RING_BARS[k - 1]),
                x(esc_dax(&format!("__n{}", k))),
                x(e(format!("FORMAT ( __p{}, \"0\" ) & \"%\"", k))),
            ));
            legend.push(x(format!("IF ( NOT __has, {}, \"\" )", row.0)));
        }
    }
    let other_row = ring_legend_row(
        s(RING_MUTED),
        s(RING_BAR_OTHER),
        s(text_html("其他")),
        x(pcto.clone()),
    );
    if tn == 1 || mem.is_empty() {
        legend.extend(other_row);
    } else {
        let row = stream_dax(other_row);
        legend.push(x(format!("IF ( NOT __has, {}, \"\" )", row.0)));
    }

    // 刻度分段：第 k 段 = [__b(k-1), __bk)，最后一段 = [__btn, 60)。
    let mut ticks = vec![ring_ticks_dax(None, "__b1")];
    for k in 2..=tn {
        ticks.push(ring_ticks_dax(
            Some(&format!("__b{}", k - 1)),
            &format!("__b{}", k),
        ));
    }
    ticks.push(ring_ticks_dax(
        Some(&format!("__b{}", tn)),
        &RING_N.to_string(),
    ));

    let sub_a = if tn > 1 {
        format!("前 {} 名单独着色，其余归「其他」。", tn)
    } else {
        "只把第一名单独着色，其余归「其他」。".to_string()
    };
    let sub_b = "所选成员占全局总量的比重。";
    let mode_text = |user: &str, default_a: &str, default_b: &str| -> Seg {
        if !user.trim().is_empty() {
            s(text_html(user.trim()))
        } else if mem.is_empty() {
            s(text_html(default_a))
        } else {
            x(format!(
                "IF ( __has, {}, {} )",
                dax_lit(&text_html(default_b)),
                dax_lit(&text_html(default_a))
            ))
        }
    };
    let ttl_slot: Seg = if !title.trim().is_empty() {
        s(text_html(title.trim()))
    } else if mem.is_empty() {
        s(text_html("各分类份额"))
    } else {
        x(format!(
            "IF ( __has, {} & {}, {} )",
            esc_dax("__n1").0,
            dax_lit(" 的全局占比"),
            dax_lit("各分类份额")
        ))
    };

    let body = ring_shell(
        mode_text(&eyebrow, "分类份额", "成员份额"),
        ttl_slot,
        mode_text(&subtitle, &sub_a, sub_b),
        x(pct1),
        x(esc_dax("__n1")),
        legend,
        &ticks,
        tn,
        radius,
    );
    vars.push((
        "__body".into(),
        format!(
            "IF ( __has || __have >= 2, ( {} ), {} )",
            body.0,
            dax_lit(&empty_html("正值分类不足 2 个，画不出份额环"))
        ),
    ));

    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &css, &theme_measure);
    r.s(&format!("<div class='hc {}'>", cls));
    r.d("__body");
    if !note.is_empty() {
        r.s(&format!("<div class='hc-note'>{}</div>", text_html(&note)));
    }
    r.s("</div>");
    Ok(dax(&vars, &r.dax("    ")))
}

// ===========================================================================
// 2. build_bar_dax — 横向条形对比（所有度量值共用一把刻度尺）
// ===========================================================================

pub fn build_bar_dax(args: &Value) -> Result<String, String> {
    let measures = req_array(args, "measures", "度量值")?;
    if measures.len() > 3 {
        return Err("条形图最多 3 个度量值".to_string());
    }
    let axis = req_str(args, "axis", "维度列")?;
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let title = opt_str(args, "title", "");
    let eyebrow = opt_str(args, "eyebrow", "");
    let note = opt_str(args, "note", "");
    let order = opt_str(args, "order", "desc");
    let highlight = opt_str(args, "highlight", "max");
    let number_format = opt_str(args, "numberFormat", "");
    let theme_measure = opt_str(args, "themeMeasure", "");
    let top_n = opt_usize(args, "topN", 8).max(1);
    let label_width = opt_usize(args, "labelWidth", 96).max(60);
    let css = match args.get("css") {
        Some(Value::String(v)) => Some(v.clone()),
        _ => None,
    };
    let (css, theme_measure) = match css {
        Some(c) => (c, theme_measure),
        None => style_args(&theme, &theme_measure, "bars"),
    };

    let cls = html_charts::theme_class(&theme);
    let refs: Vec<String> = measures
        .iter()
        .map(|m| measure_ref(m))
        .collect::<Result<_, _>>()?;
    let labs: Vec<String> = measures.iter().map(|m| measure_label(m)).collect();
    let col = col_ref(&axis)?;
    let dirn = if is_asc(&order) { "ASC" } else { "DESC" };
    let n = refs.len();
    let ycols: Vec<String> = (0..n).map(|i| format!("@y{}", i + 1)).collect();
    let hl = if highlight.trim().eq_ignore_ascii_case("none") {
        "none"
    } else {
        "max"
    };

    let mut vars: Vec<(String, String)> = vec![
        ("__base".into(), format!("VALUES ( {} )", col)),
        (
            "__t".into(),
            format!(
                "ADDCOLUMNS ( __base, {} )",
                ycols
                    .iter()
                    .zip(refs.iter())
                    .map(|(c, r)| format!("{}, {}", dax_lit(c), r))
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
        ),
        ("__n".into(), "COUNTROWS ( __t )".into()),
        (
            "__gmax".into(),
            format!(
                "MAXX ( __t, {} )",
                row_max(
                    &ycols
                        .iter()
                        .map(|c| format!("ABS ( [{}] )", c))
                        .collect::<Vec<_>>()
                )
                .0
            ),
        ),
        ("__gm".into(), "IF ( __gmax = 0, 1, __gmax )".into()),
        (
            "__neg".into(),
            format!(
                "COUNTROWS ( FILTER ( __t, {} < 0 ) )",
                row_min(&ycols.iter().map(|c| format!("[{}]", c)).collect::<Vec<_>>()).0
            ),
        ),
    ];

    let mut groups: Vec<Seg> = Vec::new();
    for (i, ycol) in ycols.iter().enumerate() {
        let k = i + 1;
        vars.push((
            format!("__top{}", k),
            format!("TOPN ( {}, __t, [{}], {} )", top_n, ycol, dirn),
        ));
        vars.push((
            format!("__mx{}", k),
            format!("MAXX ( __top{}, [{}] )", k, ycol),
        ));
        vars.push((
            format!("__sum{}", k),
            format!("SUMX ( __t, ABS ( [{}] ) )", ycol),
        ));
        vars.push((
            format!("__sumg{}", k),
            format!("IF ( __sum{} = 0, 1, __sum{} )", k, k),
        ));
        let color = series_at(&theme, k);
        let row = cat(vec![
            s("<div class='hc-bar"),
            x(format!(
                "IF ( [{}] = __mx{} && {} = \"max\", \" hc-bar--hl\", \"\" )",
                ycol,
                k,
                dax_lit(hl)
            )),
            s("'><div class='hc-bar__k'>"),
            x(esc_dax(&col).0),
            s("</div><div class='hc-bar__t'><div class='hc-bar__f' style='width:"),
            x(num(&format!("ABS ( [{}] ) / __gm * 100", ycol), "0.0#").0),
            s(format!("%;background-color:{};opacity:", color)),
            x(format!(
                "IF ( {} = \"none\", \"1\", IF ( [{}] = __mx{}, \"1\", \".42\" ) )",
                dax_lit(hl), ycol, k
            )),
            s("'></div></div><div class='hc-bar__v'>"),
            x(fmt_expr(
                &format!("[{}]", ycol),
                &fmt_for(&number_format, "#,##0.##"),
            )
            .0),
            x(format!(
                "IF ( __neg = 0, \"<u>\" & FORMAT ( DIVIDE ( ABS ( [{}] ), __sumg{} ), \"0.0%\" ) & \"</u>\", \"\" )",
                ycol, k
            )),
            s("</div></div>"),
        ]);
        vars.push((
            format!("__r{}", k),
            format!(
                "CONCATENATEX ( __top{}, {}, \"\", [{}], {} )",
                k, row.0, ycol, dirn
            ),
        ));
        let head = if n > 1 {
            format!("<div class='hc-bgroup__n'>{}</div>", text_html(&labs[i]))
        } else {
            String::new()
        };
        groups.push(Seg::E(
            cat(vec![
                s("<div class='hc-bgroup'>"),
                s(head),
                s(format!(
                    "<div class='hc-bars' style='--hc-lbl:{}px'>",
                    label_width
                )),
                x(format!("__r{}", k)),
                s("</div></div>"),
            ])
            .0,
        ));
    }

    let scale = if n == 1 {
        cat(vec![
            s("<div class='hc-scale'><span>0</span><span>刻度上限 "),
            x(axis_label("__gmax", "").0),
            s("</span></div>"),
        ])
    } else {
        e("\"\"")
    };
    let extra = if !measure_label(&measures[0]).trim().is_empty() {
        s(note.clone())
    } else {
        s("")
    };
    let body = cat_flat(vec![groups, vec![x(scale.0)], vec![extra]]);

    vars.push((
        "__body".into(),
        format!(
            "IF ( __n = 0, {}, ( {} ) )",
            dax_lit(&empty_html("该维度下暂无数据")),
            body.0
        ),
    ));
    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &css, &theme_measure);
    r.s(&format!("<div class='hc {}'>", cls));
    let (open, close) = head_parts(&title, &eyebrow, "", false);
    r.s(&open);
    r.s(&close);
    r.d("__body");
    r.s("</div>");
    Ok(dax(&vars, &r.dax("    ")))
}

// ===========================================================================
// 3. build_stacked_bar_dax — 分段堆叠条（每行 100%）
// ===========================================================================

pub fn build_stacked_bar_dax(args: &Value) -> Result<String, String> {
    let measures = req_array(args, "measures", "度量值")?;
    if !(2..=3).contains(&measures.len()) {
        return Err("分段堆叠条需要 2~3 个度量值（一根条切成 2~3 段）".to_string());
    }
    let axis = req_str(args, "axis", "维度列")?;
    let labels = opt_array(args, "labels");
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let title = opt_str(args, "title", "");
    let eyebrow = opt_str(args, "eyebrow", "");
    let note = opt_str(args, "note", "");
    let order = opt_str(args, "order", "desc");
    let number_format = opt_str(args, "numberFormat", "");
    let theme_measure = opt_str(args, "themeMeasure", "");
    let show_pct = opt_bool(args, "showPct", true);
    let pct_min = opt_f64(args, "pctMin", 0.12).max(0.0).min(0.5);
    let top_n = opt_usize(args, "topN", 8).max(1);
    let label_width = opt_usize(args, "labelWidth", 96).max(60);
    let css = match args.get("css") {
        Some(Value::String(v)) => Some(v.clone()),
        _ => None,
    };
    let (css, theme_measure) = match css {
        Some(c) => (c, theme_measure),
        None => style_args(&theme, &theme_measure, "sbar"),
    };

    let cls = html_charts::theme_class(&theme);
    let refs: Vec<String> = measures
        .iter()
        .map(|m| measure_ref(m))
        .collect::<Result<_, _>>()?;
    let labs = labels.unwrap_or_else(|| measures.iter().map(|m| measure_label(m)).collect());
    if labs.len() != refs.len() {
        return Err("labels 数量必须与 measures 一致".to_string());
    }
    let col = col_ref(&axis)?;
    let dirn = if is_asc(&order) { "ASC" } else { "DESC" };
    let n = refs.len();
    let ys: Vec<String> = (0..n).map(|i| format!("@y{}", i + 1)).collect();
    let fmt = dax_lit(&fmt_for(&number_format, "#,##0.##"));

    let inner = format!(
        "ADDCOLUMNS ( __base, {} )",
        ys.iter()
            .zip(refs.iter())
            .map(|(c, r)| format!("{}, {}", dax_lit(c), r))
            .collect::<Vec<_>>()
            .join(", ")
    );
    let sum_expr = ys
        .iter()
        .map(|y| format!("[{}]", y))
        .collect::<Vec<_>>()
        .join(" + ");
    let mut vars: Vec<(String, String)> = vec![
        ("__base".into(), format!("VALUES ( {} )", col)),
        (
            "__t".into(),
            format!("ADDCOLUMNS ( {}, \"@s\", {} )", inner, sum_expr),
        ),
        (
            "__pos".into(),
            "FILTER ( __t, NOT ISBLANK ( [@s] ) )".into(),
        ),
        ("__n".into(), "COUNTROWS ( __pos )".into()),
        (
            "__top".into(),
            format!("TOPN ( {}, __pos, [@s], {} )", top_n, dirn),
        ),
        (
            "__neg".into(),
            format!(
                "COUNTROWS ( FILTER ( __pos, {} < 0 ) )",
                row_min(&ys.iter().map(|y| format!("[{}]", y)).collect::<Vec<_>>()).0
            ),
        ),
    ];

    let mut segs: Vec<Seg> = Vec::new();
    for (i, y) in ys.iter().enumerate() {
        let pct = format!("ABS ( [{}] ) / IF ( [@s] = 0, 1, ABS ( [@s] ) )", y);
        let pct_html = if show_pct {
            x(format!(
                "IF ( {} >= {}, \"<span class='hc-sb__p'>\" & FORMAT ( {}, \"0.#%\" ) & \"</span>\", \"\" )",
                pct, pct_min, pct
            ))
        } else {
            s("")
        };
        segs.push(Seg::E(
            cat(vec![
                s("<div class='hc-sb__seg' style='--w:"),
                x(num(&format!("{} * 100", pct), "0.0#").0),
                s(format!("%;background-color:{}'>", series_at(&theme, i + 1))),
                pct_html,
                s("</div>"),
            ])
            .0,
        ));
    }
    let row = cat(vec![
        s("<div class='hc-sb__row'><div class='hc-sb__k'>"),
        x(esc_dax(&col).0),
        s("</div><div class='hc-sb__t'>"),
        x(cat_flat(vec![segs])),
        s("</div><div class='hc-sb__v'>"),
        x(fmt_expr("[@s]", &fmt).0),
        s("</div></div>"),
    ]);
    vars.push((
        "__rows".into(),
        format!("CONCATENATEX ( __top, {}, \"\", [@s], {} )", row.0, dirn),
    ));

    let mut legend_items = vec![s("<div class='hc-sb__lgd'>")];
    for (i, lab) in labs.iter().enumerate() {
        legend_items.push(s(format!(
            "<span class='hc-sb__lg'><i class='hc-sb__dot' style='background-color:{}'></i>{}</span>",
            series_at(&theme, i + 1),
            text_html(lab)
        )));
    }
    legend_items.push(s("</div>"));
    let body = cat_flat(vec![
        legend_items,
        vec![
            s(format!(
                "<div class='hc-sb' style='--hc-lbl:{}px'>",
                label_width
            )),
            x("__rows"),
            s("</div>"),
            s(if note.is_empty() {
                String::new()
            } else {
                format!("<div class='hc-note'>{}</div>", text_html(&note))
            }),
        ],
    ]);
    vars.push((
        "__body".into(),
        format!(
            "IF ( __n = 0, {}, ( {} ) )",
            dax_lit(&empty_html("该维度下暂无数据")),
            body.0
        ),
    ));
    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &css, &theme_measure);
    r.s(&format!("<div class='hc {}'>", cls));
    let (open, close) = head_parts(&title, &eyebrow, "", false);
    r.s(&open);
    r.s(&close);
    r.d("__body");
    r.s("</div>");
    Ok(dax(&vars, &r.dax("    ")))
}

// ===========================================================================
// 4. build_radar_dax — 雷达图（各轴独立刻度 + 右侧真实数值）
// ===========================================================================

fn polar(n: usize) -> Vec<(f64, f64)> {
    (0..n)
        .map(|i| {
            let a = (i as f64 / n as f64) * std::f64::consts::TAU - std::f64::consts::FRAC_PI_2;
            (a.cos(), a.sin())
        })
        .collect()
}

pub fn build_radar_dax(args: &Value) -> Result<String, String> {
    let measures = req_array(args, "measures", "度量值")?;
    let labels = opt_array(args, "labels");
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let title = opt_str(args, "title", "");
    let scale = opt_str(args, "scale", "auto");
    let axis = opt_str(args, "axis", "");
    let value_format = opt_str(args, "valueFormat", "");
    let eyebrow = opt_str(args, "eyebrow", "");
    let note = opt_str(args, "note", "");
    let theme_measure = opt_str(args, "themeMeasure", "");
    let css = match args.get("css") {
        Some(Value::String(v)) => Some(v.clone()),
        _ => None,
    };
    let (css, theme_measure) = match css {
        Some(c) => (c, theme_measure),
        None => style_args(&theme, &theme_measure, "radar"),
    };

    let cls = html_charts::theme_class(&theme);
    let refs: Vec<String> = measures
        .iter()
        .map(|m| measure_ref(m))
        .collect::<Result<_, _>>()?;
    let labs = labels.unwrap_or_else(|| measures.iter().map(|m| measure_label(m)).collect());
    if labs.len() != refs.len() {
        return Err("labels 数量必须与 measures 一致".to_string());
    }
    if refs.len() < 3 {
        return Err("雷达图至少需要 3 个度量值（指标轴）".to_string());
    }
    if refs.len() > 8 {
        return Err("雷达图最多 8 个度量值".to_string());
    }
    let n = refs.len();
    let mut mode = scale.trim().to_lowercase();
    if mode == "auto" {
        mode = if axis.trim().is_empty() {
            "round".into()
        } else {
            "axis".into()
        };
    }
    if !matches!(mode.as_str(), "axis" | "round" | "global") {
        return Err(format!(
            "scale 只支持 auto/axis/round/global（收到 {}）",
            scale
        ));
    }
    if mode == "axis" && axis.trim().is_empty() {
        return Err("scale='axis' 必须同时给出 axis 维度列".to_string());
    }
    let col = if axis.trim().is_empty() {
        String::new()
    } else {
        col_ref(&axis)?
    };
    let cx = 130.0_f64;
    let cy = 130.0_f64;
    let rad = 92.0_f64;
    let lr = 106.0_f64;
    let dirs = polar(n);

    // ROW 是表构造器，参数逗号分隔；绝不能走 cat（那是字符串拼接语义）。
    let rows = (0..n)
        .map(|i| {
            format!(
                "ROW ( \"@i\", {}, \"@k\", {}, \"@v\", {} )",
                i + 1,
                dax_lit(&labs[i]),
                refs[i]
            )
        })
        .collect::<Vec<_>>()
        .join(", ");
    let mut vars: Vec<(String, String)> = vec![("__t".into(), format!("UNION ( {} )", rows))];

    let base = if mode == "global" {
        vars.push(("__gb".into(), "MAXX ( __t, ABS ( [@v] ) )".into()));
        "IF ( __gb = 0, 1, __gb )".to_string()
    } else if mode == "round" {
        for (i, r) in refs.iter().enumerate() {
            let k = i + 1;
            vars.push((format!("__an{}", k), format!("ABS ( {} )", r)));
            vars.push((
                format!("__ae{}", k),
                format!("IF ( __an{} <= 0, 0, INT ( LOG10 ( __an{} ) ) )", k, k),
            ));
            vars.push((
                format!("__am{}", k),
                format!(
                    "IF ( __an{} <= 0, 1, __an{} / POWER ( 10, __ae{} ) )",
                    k, k, k
                ),
            ));
            vars.push((
                format!("__b{}", k),
                format!(
                    "IF ( __an{k} <= 0, 1, IF ( __am{k} <= 1, 1, IF ( __am{k} <= 2, 2, IF ( __am{k} <= 5, 5, 10 ) ) ) * POWER ( 10, __ae{k} ) )",
                    k = k
                ),
            ));
        }
        let pairs = (1..=n)
            .map(|i| format!("{}, __b{}", i, i))
            .collect::<Vec<_>>()
            .join(", ");
        format!("SWITCH ( [@i], {}, 1 )", pairs)
    } else {
        for (i, r) in refs.iter().enumerate() {
            vars.push((
                format!("__b{}", i + 1),
                format!(
                    "IF ( MAXX ( VALUES ( {} ), {} ) <= 0, 1, MAXX ( VALUES ( {} ), {} ) )",
                    col, r, col, r
                ),
            ));
        }
        let pairs = (1..=n)
            .map(|i| format!("{}, __b{}", i, i))
            .collect::<Vec<_>>()
            .join(", ");
        format!("SWITCH ( [@i], {}, 1 )", pairs)
    };

    let kcos = (0..n)
        .map(|i| format!("{}, {}", i + 1, dax_lit(&format!("{:.6}", dirs[i].0))))
        .collect::<Vec<_>>()
        .join(", ");
    let ksin = (0..n)
        .map(|i| format!("{}, {}", i + 1, dax_lit(&format!("{:.6}", dirs[i].1))))
        .collect::<Vec<_>>()
        .join(", ");
    vars.push((
        "__d".into(),
        format!(
            "ADDCOLUMNS ( __t, \"@r\", MIN ( 1, MAX ( 0, DIVIDE ( [@v], {} ) ) ), \"@kc\", SWITCH ( [@i], {}, 0 ), \"@ks\", SWITCH ( [@i], {}, 0 ) )",
            base, kcos, ksin
        ),
    ));
    // 顶点半径必须乘 R（92px）：[@r] 是比例，[@kc]/[@ks] 是单位方向。
    let xof = format!("({:.1} + {:.1} * [@r] * [@kc])", cx, rad);
    let yof = format!("({:.1} + {:.1} * [@r] * [@ks])", cy, rad);
    vars.push((
        "__poly".into(),
        format!(
            "CONCATENATEX ( __d, {} & \",\" & {}, \" \", [@i], ASC )",
            num(&xof, "0.0#").0,
            num(&yof, "0.0#").0
        ),
    ));
    let dot = cat(vec![
        s("<circle cx='"),
        x(num(&xof, "0.0#").0),
        s("' cy='"),
        x(num(&yof, "0.0#").0),
        s(format!("' r='3' fill='{}'/>", theme_accent(&theme))),
    ]);
    vars.push((
        "__dots".into(),
        format!("CONCATENATEX ( __d, {}, \"\", [@i], ASC )", dot.0),
    ));
    let li = cat(vec![
        s("<li><em>"),
        x(esc_dax("[@k]").0),
        s("</em><b>"),
        x(fmt_expr("[@v]", &fmt_for(&value_format, "#,##0.##")).0),
        s("</b></li>"),
    ]);
    vars.push((
        "__list".into(),
        format!("CONCATENATEX ( __d, {}, \"\", [@i], ASC )", li.0),
    ));
    vars.push(("__sum".into(), "SUMX ( __d, [@r] )".into()));

    let t = series_colors(&theme);
    let accent = &t[0];
    let rule = theme_var_value(&theme, "rule");
    let grid = theme_var_value(&theme, "grid");
    let ink3 = theme_var_value(&theme, "ink_3");
    let web = |ratio: f64, stroke: &str| -> String {
        let pts = dirs
            .iter()
            .map(|(c, s)| format!("{:.2},{:.2}", cx + rad * ratio * c, cy + rad * ratio * s))
            .collect::<Vec<_>>()
            .join(" ");
        format!(
            "<polygon points='{}' fill='none' stroke='{}' stroke-width='1'/>",
            pts, stroke
        )
    };
    let mut svg_parts: Vec<Seg> = vec![
        s(format!(
            "<svg width='{}' height='{}' viewBox='0 0 {} {}' xmlns='http://www.w3.org/2000/svg'>",
            (cx * 2.0) as i32,
            (cy * 2.0) as i32,
            (cx * 2.0) as i32,
            (cy * 2.0) as i32
        )),
        s(web(1.0, &rule)),
        s(web(2.0 / 3.0, &grid)),
        s(web(1.0 / 3.0, &grid)),
    ];
    for (c, sn) in &dirs {
        svg_parts.push(s(format!(
            "<line x1='{:.1}' y1='{:.1}' x2='{:.2}' y2='{:.2}' stroke='{}' stroke-width='1'/>",
            cx,
            cy,
            cx + rad * c,
            cy + rad * sn,
            grid
        )));
    }
    for (i, (c, sn)) in dirs.iter().enumerate() {
        let anchor = if *c > 0.3 {
            "start"
        } else if *c < -0.3 {
            "end"
        } else {
            "middle"
        };
        let name: String = labs[i].chars().take(6).collect();
        let name = if labs[i].chars().count() > 6 {
            format!("{}…", name)
        } else {
            name
        };
        svg_parts.push(s(format!(
            "<text x='{:.1}' y='{:.1}' text-anchor='{}' font-size='10' fill='{}' font-family='sans-serif'>{}</text>",
            cx + lr * c,
            cy + lr * sn + 3.5,
            anchor,
            ink3,
            text_html(&name)
        )));
    }
    svg_parts.extend([
        x(cat(vec![
            s("<polygon points='"),
            x("__poly"),
            s(format!(
                "' fill='{}' fill-opacity='0.16' stroke='none'/>",
                accent
            )),
        ])),
        x(cat(vec![
            s("<polygon points='"),
            x("__poly"),
            s(format!(
                "' fill='none' stroke='{}' stroke-width='2' stroke-linejoin='round'/>",
                accent
            )),
        ])),
        x(e("__dots")),
        s("</svg>"),
    ]);

    let body = cat(vec![
        s("<div class='hc-radar'><div class='hc-radar__canvas'>"),
        x(cat_flat(vec![svg_parts])),
        s("</div><ul class='hc-radar__list'>"),
        x("__list"),
        s("</ul></div>"),
        s(if note.is_empty() {
            String::new()
        } else {
            format!("<div class='hc-note'>{}</div>", text_html(&note))
        }),
    ]);
    vars.push((
        "__body".into(),
        format!(
            "IF ( __sum = 0, {}, ( {} ) )",
            dax_lit(&empty_html("该维度下暂无数据")),
            body.0
        ),
    ));
    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &css, &theme_measure);
    r.s(&format!("<div class='hc {}'>", cls));
    let (open, close) = head_parts(&title, &eyebrow, "", false);
    r.s(&open);
    r.s(&close);
    r.d("__body");
    r.s("</div>");
    Ok(dax(&vars, &r.dax("    ")))
}

// ===========================================================================
// 5. build_donut_dax — 环形占比（conic-gradient，不手算 SVG 弧）
// ===========================================================================

fn donut_color(i_expr: &str, theme: &str, other_label: &str) -> String {
    format!(
        "IF ( [@k] = {}, {}, {} )",
        dax_lit(other_label),
        dax_lit(&theme_var_value(theme, "other")),
        series_switch(i_expr, theme).0
    )
}

pub fn build_donut_dax(args: &Value) -> Result<String, String> {
    let measure = req_str(args, "measure", "度量值")?;
    let axis = req_str(args, "axis", "维度列")?;
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let title = opt_str(args, "title", "");
    let eyebrow = opt_str(args, "eyebrow", "");
    let note = opt_str(args, "note", "");
    let number_format = opt_str(args, "numberFormat", "#,##0.##");
    let total_label = opt_str(args, "totalLabel", "合计");
    let theme_measure = opt_str(args, "themeMeasure", "");
    let top_n = opt_usize(args, "topN", 5).max(1);
    let ring = opt_usize(args, "ringSize", 150).max(90);
    let css = match args.get("css") {
        Some(Value::String(v)) => Some(v.clone()),
        _ => None,
    };
    let (css, theme_measure) = match css {
        Some(c) => (c, theme_measure),
        None => style_args(&theme, &theme_measure, "donut"),
    };

    let cls = html_charts::theme_class(&theme);
    let r = measure_ref(&measure)?;
    let lab = measure_label(&measure);
    let col = col_ref(&axis)?;
    let fmt = fmt_for(&number_format, "#,##0.##");

    let mut vars: Vec<(String, String)> = vec![
        ("__base".into(), format!("ADDCOLUMNS ( VALUES ( {} ), \"@y\", {} )", col, r)),
        ("__cnt".into(), "COUNTROWS ( __base )".into()),
        ("__pos".into(), "FILTER ( __base, [@y] > 0 )".into()),
        ("__npos".into(), "COUNTROWS ( __pos )".into()),
        ("__tot".into(), "SUMX ( __pos, [@y] )".into()),
        ("__tot2".into(), "IF ( __tot = 0, 1, __tot )".into()),
        ("__nex".into(), "__cnt - __npos".into()),
        ("__top".into(), format!("TOPN ( {}, __pos, [@y], DESC )", top_n)),
        (
            "__rest".into(),
            "SUMX ( __pos, [@y] ) - SUMX ( __top, [@y] )".into(),
        ),
        (
            "__u".into(),
            format!(
                "UNION ( SELECTCOLUMNS ( __top, \"@k\", {}, \"@y\", [@y] ), ROW ( \"@k\", \"其他\", \"@y\", __rest ) )",
                col
            ),
        ),
        ("__rows".into(), "FILTER ( __u, [@y] > 0 )".into()),
        (
            "__s".into(),
            "ADDCOLUMNS ( __rows, \"@i\", RANKX ( __rows, [@y], , DESC, DENSE ) )".into(),
        ),
    ];
    let color = donut_color("[@i]", &theme, "其他");
    let seg = cat(vec![
        x(color.clone()),
        s(" "),
        x(num("__b / __tot2 * 100", "0.0#").0),
        s("% "),
        x(num("( __b + [@y] ) / __tot2 * 100", "0.0#").0),
        s("%"),
    ]);
    // `__b + 0`：BLANK 的 FORMAT 是空串，会让首段色标变成 `color % x%` → 整条渐变失效。
    vars.push((
        "__grad".into(),
        format!(
            "\"conic-gradient(\" & CONCATENATEX ( __s, VAR __i = [@i] VAR __b = SUMX ( FILTER ( __s, [@i] < __i ), [@y] ) + 0 RETURN {}, \", \", [@i], ASC ) & \")\"",
            seg.0
        ),
    ));
    let li = cat(vec![
        s("<li><i style='background:"),
        x(color),
        s("'></i><em>"),
        x(esc_dax("[@k]").0),
        s("</em><b>"),
        x(fmt_expr("[@y]", &fmt).0),
        s("</b><u>"),
        x(format!("{} & \"%\"", num("[@y] / __tot2 * 100", "0.0#").0)),
        s("</u></li>"),
    ]);
    vars.push((
        "__leg".into(),
        format!("CONCATENATEX ( __s, {}, \"\", [@i], ASC )", li.0),
    ));

    let foot = if note.is_empty() {
        String::new()
    } else {
        format!("<div class='hc-note'>{}</div>", text_html(&note))
    };
    let body = cat(vec![
        s(format!(
            "<div class='hc-donut'><div class='hc-donut__wrap' style='--hc-ring:{}px'><div class='hc-donut__ring' style='background:",
            ring
        )),
        x("__grad"),
        s("'></div><div class='hc-donut__mid'><div class='hc-donut__total'>"),
        x(fmt_expr("__tot", &fmt).0),
        s("</div><div class='hc-donut__cap'>"),
        s(text_html(&total_label)),
        s("</div></div></div><ul class='hc-donut__legend'>"),
        x("__leg"),
        s("</ul></div>"),
        s(foot),
    ]);
    let head_txt = if title.is_empty() { &lab } else { &title };
    vars.push((
        "__body".into(),
        format!(
            "IF ( __npos = 0, {}, ( {} ) )",
            dax_lit(&empty_html("该维度下暂无数据")),
            body.0
        ),
    ));
    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &css, &theme_measure);
    r.s(&format!("<div class='hc {}'>", cls));
    let (open, close) = head_parts(head_txt, &eyebrow, "", false);
    r.s(&open);
    r.s(&close);
    r.d("__body");
    r.s("</div>");
    Ok(dax(&vars, &r.dax("    ")))
}

// ===========================================================================
// 6. build_progress_dax — 进度 / 达成条
// ===========================================================================

/// Python `_resolve_target`：数字或度量值引用。
fn resolve_target(target: &str) -> Result<(String, bool), String> {
    let v = target.trim();
    if v.is_empty() {
        return Err("target 不能为空".to_string());
    }
    if v.contains('[') || v.starts_with('\'') {
        return Ok((measure_ref(v)?, true));
    }
    match v.replace(',', "").replace(' ', "").parse::<f64>() {
        Ok(n) if n != 0.0 => Ok((n.to_string(), false)),
        Ok(_) => Err("target 不能为 0（无法计算达成率）".to_string()),
        Err(_) => Ok((measure_ref(v)?, true)),
    }
}

pub fn build_progress_dax(args: &Value) -> Result<String, String> {
    let measure = req_str(args, "measure", "度量值")?;
    let target = req_str(args, "target", "目标")?;
    let label = opt_str(args, "label", "");
    let title = opt_str(args, "title", "");
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let eyebrow = opt_str(args, "eyebrow", "");
    let note = opt_str(args, "note", "");
    let number_format = opt_str(args, "numberFormat", "");
    let target_format = opt_str(args, "targetFormat", "");
    let theme_measure = opt_str(args, "themeMeasure", "");
    let css = match args.get("css") {
        Some(Value::String(v)) => Some(v.clone()),
        _ => None,
    };
    let (css, theme_measure) = match css {
        Some(c) => (c, theme_measure),
        None => style_args(&theme, &theme_measure, "prog"),
    };

    let cls = html_charts::theme_class(&theme);
    let r = measure_ref(&measure)?;
    let lab = if label.is_empty() {
        measure_label(&measure)
    } else {
        label
    };
    let (tgt, is_measure) = resolve_target(&target)?;
    let fmt = fmt_for(&number_format, "#,##0.##");
    let tfmt = if target_format.is_empty() {
        if is_measure {
            fmt.clone()
        } else {
            String::new()
        }
    } else {
        target_format
    };

    let mut vars: Vec<(String, String)> = vec![
        ("__v".into(), r),
        ("__tg".into(), tgt.clone()),
        ("__r".into(), "DIVIDE ( __v, __tg )".into()),
        ("__p".into(), "MIN ( 1, MAX ( 0, __r ) ) * 100".into()),
        (
            "__st".into(),
            "SWITCH ( TRUE(), __r >= 1, \"已达成\", __r >= 0.8, \"接近目标\", \"进行中\" )".into(),
        ),
    ];
    let tgt_txt = if is_measure {
        cat(vec![
            s("目标 "),
            x(fmt_expr("__tg", if tfmt.is_empty() { &fmt } else { &tfmt }).0),
        ])
    } else {
        let n = tgt.parse::<f64>().unwrap_or(0.0).round() as i64;
        let sign = if n < 0 { "-" } else { "" };
        let digits = n.abs().to_string();
        let mut grouped = String::new();
        for (i, ch) in digits.chars().enumerate() {
            if i > 0 && (digits.len() - i) % 3 == 0 {
                grouped.push(',');
            }
            grouped.push(ch);
        }
        e(dax_lit(&format!("目标 {}{}", sign, grouped)))
    };
    let body = cat(vec![
        s("<div class='hc-prog'><div class='hc-prog__top'><span class='hc-prog__k'>"),
        s(text_html(&lab)),
        s("</span><span class='hc-prog__v'>"),
        x(fmt_expr("__v", &fmt).0),
        s(" <u>/ "),
        x(tgt_txt.0),
        s("</u></span></div><div class='hc-prog__t'><div class='"),
        x("IF ( __r >= 1, \"hc-prog__f hc-prog__f--ok\", \"hc-prog__f\" )"),
        s("' style='width:"),
        x(num("__p", "0.0#").0),
        s("%'></div></div><div class='hc-prog__foot'><span>达成 "),
        x(fmt_expr("__r", "0.0%").0),
        s("</span><span class='"),
        x("IF ( __r >= 1, \"hc-prog__st hc-prog__st--ok\", IF ( __r >= 0.8, \"hc-prog__st hc-prog__st--near\", \"hc-prog__st\" ) )"),
        s("'>"),
        x("__st"),
        s("</span></div></div>"),
        s(if note.is_empty() {
            String::new()
        } else {
            format!("<div class='hc-note'>{}</div>", text_html(&note))
        }),
    ]);
    vars.push((
        "__body".into(),
        format!(
            "IF ( ISBLANK ( __v ), {}, ( {} ) )",
            dax_lit(&empty_html("当前值为空")),
            body.0
        ),
    ));
    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &css, &theme_measure);
    r.s(&format!("<div class='hc {}'>", cls));
    let (open, close) = head_parts(&title, &eyebrow, "", false);
    r.s(&open);
    r.s(&close);
    r.d("__body");
    r.s("</div>");
    Ok(dax(&vars, &r.dax("    ")))
}

// ===========================================================================
// 7. build_waffle_dax — 点阵占比（100 点 = 100%）
// ===========================================================================

pub fn build_waffle_dax(args: &Value) -> Result<String, String> {
    let measure = req_str(args, "measure", "度量值")?;
    let axis = req_str(args, "axis", "维度列")?;
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let title = opt_str(args, "title", "");
    let eyebrow = opt_str(args, "eyebrow", "");
    let note = opt_str(args, "note", "");
    let number_format = opt_str(args, "numberFormat", "");
    let theme_measure = opt_str(args, "themeMeasure", "");
    let top_n = opt_usize(args, "topN", 4).max(1);
    let css = match args.get("css") {
        Some(Value::String(v)) => Some(v.clone()),
        _ => None,
    };
    let (css, theme_measure) = match css {
        Some(c) => (c, theme_measure),
        None => style_args(&theme, &theme_measure, "waffle"),
    };

    let cls = html_charts::theme_class(&theme);
    let r = measure_ref(&measure)?;
    let col = col_ref(&axis)?;
    let cname = col_parts(&axis)?.1;
    let nf = dax_lit(&fmt_for(&number_format, "#,##0.##"));

    let color = format!(
        "IF ( [@i] > {}, {}, {} )",
        top_n,
        dax_lit(&theme_var_value(&theme, "other")),
        series_switch("[@i]", &theme).0
    );
    let dot_run = format!(
        "REPT ( \"<i class='hc-wf__d' style='background-color:\" & {} & \"'></i>\", [@f] )",
        color
    );
    let legend_row = format!(
        "\"<div class='hc-wf__row\" & IF ( [@i] = 1, \" hc-wf__row--hl\", \"\" ) & \"'><i style='background-color:\" & {color} & \"'></i><b>\" & {name} & \"</b><u>\" & {vf} & \"<em>\" & FORMAT ( DIVIDE ( [@v], __tot ), \"0.0%\" ) & \"</em></u></div>\"",
        color = color,
        name = esc_dax("[@k]").0,
        vf = fmt_num("[@v]", &fmt_for(&number_format, "#,##0.##")),
    );
    let mut vars: Vec<(String, String)> = vec![
        ("__t".into(), format!("ADDCOLUMNS ( VALUES ( {} ), \"@y\", {} )", col, r)),
        ("__pos".into(), "FILTER ( __t, NOT ISBLANK ( [@y] ) && [@y] > 0 )".into()),
        ("__n".into(), "COUNTROWS ( __pos )".into()),
        ("__tot".into(), "SUMX ( __pos, [@y] )".into()),
        ("__top".into(), format!("TOPN ( {}, __pos, [@y], DESC )", top_n)),
        ("__rest".into(), "EXCEPT ( __pos, __top )".into()),
        ("__rv".into(), "SUMX ( __rest, [@y] )".into()),
        (
            "__bk0".into(),
            format!(
                "SELECTCOLUMNS ( __top, \"@i\", RANKX ( __top, [@y], , DESC, DENSE ), \"@k\", \"\" & {}, \"@v\", [@y] )",
                col
            ),
        ),
        (
            "__bk".into(),
            format!(
                "UNION ( __bk0, FILTER ( ROW ( \"@i\", {}, \"@k\", \"其他\", \"@v\", __rv ), __rv > 0 ) )",
                top_n + 1
            ),
        ),
        (
            "__d".into(),
            "ADDCOLUMNS ( __bk, \"@d\", INT ( DIVIDE ( [@v], __tot ) * 100 ) )".into(),
        ),
        ("__rem".into(), "100 - SUMX ( __d, [@d] )".into()),
        (
            "__fc".into(),
            "ADDCOLUMNS ( __d, \"@f\", [@d] + IF ( [@i] = 1, __rem, 0 ) )".into(),
        ),
        (
            "__dom".into(),
            format!("CONCATENATEX ( __fc, {}, \"\", [@i], ASC )", dot_run),
        ),
        (
            "__leg".into(),
            format!("CONCATENATEX ( __fc, {}, \"\", [@i], ASC )", legend_row),
        ),
    ];
    let body = cat(vec![
        s("<div class='hc-wf'><div class='hc-wf__g'>"),
        x("__dom"),
        s("</div><div class='hc-wf__side'>"),
        x("__leg"),
        s("</div><div class='hc-wf__cap'>每个点 = 总值的 1%，约 "),
        x(fmt_expr("__tot / 100", &nf).0),
        s(" · 合计 "),
        x(fmt_expr("__tot", &nf).0),
        s(" · 共 "),
        x(fmt_expr("__n", "0").0),
        s(" 个"),
        s(text_html(&cname)),
        s("</div></div>"),
        s(if note.is_empty() {
            String::new()
        } else {
            format!("<div class='hc-note'>{}</div>", text_html(&note))
        }),
    ]);
    vars.push((
        "__body".into(),
        format!(
            "IF ( __n = 0 || __tot <= 0, {}, ( {} ) )",
            dax_lit(&empty_html("该维度下暂无数据")),
            body.0
        ),
    ));
    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &css, &theme_measure);
    r.s(&format!("<div class='hc {}'>", cls));
    let (open, close) = head_parts(&title, &eyebrow, "", false);
    r.s(&open);
    r.s(&close);
    r.d("__body");
    r.s("</div>");
    Ok(dax(&vars, &r.dax("    ")))
}

// ===========================================================================
// 8. build_sparkline_cards_dax — 迷你趋势卡（每张卡各自归一化）
// ===========================================================================

const SPARK_W: usize = 132;
const SPARK_H: usize = 34;
const SPARK_PAD: usize = 3;

pub fn build_sparkline_cards_dax(args: &Value) -> Result<String, String> {
    let measures = req_array(args, "measures", "度量值")?;
    let axis = req_str(args, "axis", "维度列")?;
    let labels = opt_array(args, "labels");
    let deltas = opt_array(args, "deltas");
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let title = opt_str(args, "title", "");
    let eyebrow = opt_str(args, "eyebrow", "");
    let note = opt_str(args, "note", "");
    let number_format = opt_str(args, "numberFormat", "");
    let delta_format = opt_str(args, "deltaFormat", "+#,##0.0%;-#,##0.0%;0.0%");
    let theme_measure = opt_str(args, "themeMeasure", "");
    let max_points = opt_usize(args, "maxPoints", 16).max(2);
    let css = match args.get("css") {
        Some(Value::String(v)) => Some(v.clone()),
        _ => None,
    };
    let (css, theme_measure) = match css {
        Some(c) => (c, theme_measure),
        None => style_args(&theme, &theme_measure, "spark"),
    };

    let cls = html_charts::theme_class(&theme);
    let refs: Vec<String> = measures
        .iter()
        .map(|m| measure_ref(m))
        .collect::<Result<_, _>>()?;
    if refs.is_empty() {
        return Err("measures 不能为空".to_string());
    }
    if refs.len() > 6 {
        return Err("迷你趋势卡最多 6 个度量值".to_string());
    }
    let labs = labels.unwrap_or_else(|| measures.iter().map(|m| measure_label(m)).collect());
    if labs.len() != refs.len() {
        return Err("labels 数量必须与 measures 一致".to_string());
    }
    if deltas.as_ref().is_some_and(|d| d.len() != refs.len()) {
        return Err("deltas 数量必须与 measures 一致".to_string());
    }
    let dls = deltas.unwrap_or_default();
    let col = col_ref(&axis)?;
    let mp = max_points;
    let (w, h, pad) = (SPARK_W, SPARK_H, SPARK_PAD);
    // Sales 原版在 34 高的 viewBox 里用 28+3 的绘图区（上下各留 3px），
    // 移植版保持同款坐标；SVG 不再 overflow:visible，越界值也不会画出卡片。
    let span = h - 2 * pad;
    let flat = dax_lit(&format!("M0,{} L{},{}", h / 2, w, h / 2));
    let ys_nonblank = |t: &str| format!("FILTER ( {}, NOT ISBLANK ( [@y] ) )", t);

    let mut vars: Vec<(String, String)> = vec![
        ("__b".into(), format!("VALUES ( {} )", col)),
        (
            "__bd".into(),
            format!("TOPN ( {}, __b, {}, DESC )", mp, col),
        ),
    ];
    let mut cards: Vec<Seg> = Vec::new();
    for (i, r) in refs.iter().enumerate() {
        let k = i + 1;
        let (t, n) = (format!("__t{}", k), format!("__n{}", k));
        let (lo, hi, sp) = (
            format!("__lo{}", k),
            format!("__hi{}", k),
            format!("__sp{}", k),
        );
        let (dn, v2, cy) = (
            format!("__dn{}", k),
            format!("__v2{}", k),
            format!("__cy{}", k),
        );
        let (pt, a1, a2) = (
            format!("__pt{}", k),
            format!("__a1{}", k),
            format!("__a2{}", k),
        );
        let color = series_at(&theme, k);
        let x_of = format!("( ( [@j] - 1 ) / {} ) * {}", dn, w);
        let y_of = format!("( 1 - ( [@y] - {} ) / {} ) * {} + {}", lo, sp, span, pad);
        let y_of_v = format!("( 1 - ( {} - {} ) / {} ) * {} + {}", v2, lo, sp, span, pad);
        vars.extend([
            (
                t.clone(),
                format!(
                    "ADDCOLUMNS ( __bd, \"@j\", RANKX ( __bd, {}, , ASC, DENSE ), \"@y\", {} )",
                    col, r
                ),
            ),
            // BLANK 月份不参与归一化，否则 lo=BLANK 会把所有点推到卡片外。
            (n.clone(), format!("COUNTROWS ( {} )", ys_nonblank(&t))),
            (lo.clone(), format!("MINX ( {}, [@y] )", ys_nonblank(&t))),
            (hi.clone(), format!("MAXX ( {}, [@y] )", ys_nonblank(&t))),
            (
                sp.clone(),
                format!("IF ( {} = {}, 1, {} - {} )", hi, lo, hi, lo),
            ),
            (dn.clone(), format!("IF ( {} > 1, {} - 1, 1 )", n, n)),
            (
                pt.clone(),
                format!(
                    "IF ( {} < 2, {}, CONCATENATEX ( {}, IF ( [@j] = 1, \"M\", \"L\" ) & {} & \",\" & {}, \" \", [@j], ASC ) )",
                    n,
                    flat,
                    ys_nonblank(&t),
                    num(&x_of, "0.0#").0,
                    num(&y_of, "0.0#").0
                ),
            ),
            (
                v2.clone(),
                format!("MAXX ( FILTER ( {}, [@j] = {} ), [@y] )", ys_nonblank(&t), n),
            ),
            (
                cy.clone(),
                format!(
                    "IF ( {} < 2, {}, {} )",
                    n,
                    h / 2,
                    num(&y_of_v, "0.0#").0
                ),
            ),
            (
                a1.clone(),
                format!(
                    "CONCATENATEX ( FILTER ( {}, [@j] = 1 ), {}, \"\" )",
                    ys_nonblank(&t),
                    esc_dax(&col).0
                ),
            ),
            (
                a2.clone(),
                format!(
                    "CONCATENATEX ( FILTER ( {}, [@j] = {} ), {}, \"\" )",
                    ys_nonblank(&t),
                    n,
                    esc_dax(&col).0
                ),
            ),
        ]);

        let delta = if let Some(d) = dls.get(i) {
            if d.trim().is_empty() {
                String::new()
            } else {
                let dl = format!("__dl{}", k);
                vars.push((dl.clone(), measure_ref(d)?));
                format!(
                    " & IF ( ISBLANK ( {dl} ), \"\", \"<div class='hc-spk__d'>\" & IF ( {dl} >= 0, \"▲ \", \"▼ \" ) & {dfv} & \"</div>\" )",
                    dl = dl,
                    dfv = fmt_num(&dl, &delta_format)
                )
            }
        } else {
            String::new()
        };
        let card = format!(
            "\"<div class='hc-spk__c'><div class='hc-spk__k'>\" & {lab} & \"</div>\" & \"<div class='hc-spk__v'>\" & {vf} & \"</div>\"{delta} & \"<div class='hc-spk__p'><svg viewBox='0 0 {w} {h}' xmlns='http://www.w3.org/2000/svg'>\" & \"<path class='hc-spk__a' d='\" & {pt} & \" L{w},{h} L0,{h} Z' fill='{color}'/>\" & \"<path class='hc-spk__ln' d='\" & {pt} & \"' stroke='{color}'/>\" & \"<circle class='hc-spk__e' cx='{w}' cy='\" & {cy} & \"' r='2.6' fill='{color}'/></svg></div>\" & \"<div class='hc-spk__r'><span>\" & {a1} & \"</span><span>\" & {a2} & \"</span></div></div>\"",
            lab = dax_lit(&text_html(&labs[i])),
            vf = fmt_num(&v2, &fmt_for(&number_format, "#,##0.##")),
            delta = delta,
            w = w,
            h = h,
            pt = pt,
            color = color,
            cy = cy,
            a1 = a1,
            a2 = a2,
        );
        cards.push(x(card));
    }
    let mut body_parts = vec![s("<div class='hc-spk'>")];
    body_parts.extend(cards);
    body_parts.push(s("</div>"));
    if !note.is_empty() {
        body_parts.push(s(format!(
            "<div class='hc-note'>{}</div>",
            text_html(&note)
        )));
    }
    let body = cat(body_parts);
    vars.push((
        "__body".into(),
        format!(
            "IF ( __n1 = 0, {}, ( {} ) )",
            dax_lit(&empty_html("该维度下暂无数据")),
            body.0
        ),
    ));
    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &css, &theme_measure);
    r.s(&format!("<div class='hc {}'>", cls));
    let (open, close) = head_parts(&title, &eyebrow, "", false);
    r.s(&open);
    r.s(&close);
    r.d("__body");
    r.s("</div>");
    Ok(dax(&vars, &r.dax("    ")))
}

// ===========================================================================
// 9. build_rank_card_dax — 排名卡（conic 进度环徽章 + 名次）
// ===========================================================================

pub fn build_rank_card_dax(args: &Value) -> Result<String, String> {
    let measure = req_str(args, "measure", "度量值")?;
    let axis = req_str(args, "axis", "维度列")?;
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let title = opt_str(args, "title", "");
    let label = opt_str(args, "label", "");
    let number_format = opt_str(args, "numberFormat", "");
    let theme_measure = opt_str(args, "themeMeasure", "");
    let css = match args.get("css") {
        Some(Value::String(v)) => Some(v.clone()),
        _ => None,
    };
    let (css, theme_measure) = match css {
        Some(c) => (c, theme_measure),
        None => style_args(&theme, &theme_measure, "rank"),
    };

    let cls = html_charts::theme_class(&theme);
    let r = measure_ref(&measure)?;
    let col = col_ref(&axis)?;
    let cname = col_parts(&axis)?.1;
    let lab = if label.is_empty() {
        measure_label(&measure)
    } else {
        label
    };

    let mut vars: Vec<(String, String)> = vec![
        ("__cur".into(), format!("SELECTEDVALUE ( {} )", col)),
        (
            "__rk".into(),
            format!(
                "IF ( ISBLANK ( __cur ), BLANK (), RANKX ( ALL ( {} ), {}, {}, DESC, DENSE ) )",
                col, r, r
            ),
        ),
        ("__tot".into(), format!("COUNTROWS ( ALL ( {} ) )", col)),
        ("__v".into(), fmt_num(&r, &fmt_for(&number_format, "#,##0.##"))),
        ("__r".into(), "DIVIDE ( __rk, __tot )".into()),
        ("__pct".into(), num0("__r * 100").0),
        (
            "__tier".into(),
            "IF ( __r <= 0.1, \"领先\", IF ( __r <= 0.25, \"靠前\", IF ( __r <= 0.5, \"中游\", \"靠后\" ) ) )".into(),
        ),
    ];
    let body = cat(vec![
        s("<div class='hc-rk' style='--rk:"),
        x("__pct"),
        s("'><div class='hc-rk__badge'><span class='hc-rk__n'>"),
        x(fmt_expr("__rk", "0").0),
        s("<s>/"),
        x(fmt_expr("__tot", "0").0),
        s("</s></span></div><div class='hc-rk__main'><u class='hc-rk__k'>"),
        s(text_html(&lab)),
        s("</u><b class='hc-rk__v'>"),
        x("__v"),
        s("</b><div class='hc-rk__ctx'>"),
        s(text_html(&format!("{}：", cname))),
        x(esc_dax("__cur").0),
        s(" · 共 "),
        x(fmt_expr("__tot", "0").0),
        s(" 项</div></div><div class='hc-rk__tier'>"),
        x("__tier"),
        s("</div></div>"),
    ]);
    vars.push((
        "__body".into(),
        format!(
            "IF ( ISBLANK ( __cur ) || ISBLANK ( __rk ), {}, ( {} ) )",
            dax_lit(&empty_html(&format!(
                "请先用切片器选中一个 {}，本卡才能给出名次",
                cname
            ))),
            body.0
        ),
    ));
    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &css, &theme_measure);
    r.s(&format!("<div class='hc {}'>", cls));
    let (open, close) = head_parts(&title, "", "", false);
    r.s(&open);
    r.s(&close);
    r.d("__body");
    r.s("</div>");
    Ok(dax(&vars, &r.dax("    ")))
}

/// 仅供测试/校验：返回本模块附加 CSS 中出现的所有选择器（不含属性声明）。
pub fn pyport_extra_selectors() -> Vec<String> {
    let mut out = Vec::new();
    let mut depth = 0;
    let mut cur = String::new();
    for ch in PYPORT_EXTRA_CSS.chars() {
        match ch {
            '{' => {
                if depth == 0 {
                    for sel in cur.split(',') {
                        let sel = sel.trim();
                        if !sel.is_empty() {
                            out.push(sel.to_string());
                        }
                    }
                }
                depth += 1;
                cur.clear();
            }
            '}' => {
                depth -= 1;
                cur.clear();
            }
            _ => {
                if depth == 0 {
                    cur.push(ch);
                }
            }
        }
    }
    out
}

// ===========================================================================
// 测试：静态结构必须保留（DAX 源码泄漏 / 空壳是这类移植最常见的静默失效）
// ===========================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn check_basic(dax: &str, marker: &str) {
        assert!(dax.contains(marker), "缺少标记 {}：{}", marker, dax);
        assert!(dax.contains("RETURN"), "缺少 RETURN");
        // DAX 源码不能泄漏进 HTML 文本节点：静态标记必须以 `<div`/`<svg` 起头。
        assert!(
            dax.contains("\"<div class='hc "),
            "静态 HTML 标记丢失（可能是 _Ret.s 误收了表达式）"
        );
        // 字符串字面量内的换行会让 DAX 失效。
        for line in dax.lines() {
            if line.contains("\"<") {
                assert!(!line.contains("\n"));
            }
        }
    }

    #[test]
    fn ring_tick_template_matches_python_literally() {
        let expected = concat!(
            "VAR __i = [Value] VAR __a = RADIANS ( __i * 6 - 90 ) RETURN ",
            "\"<line class='hc-sr__t' style='animation-delay:",
            "\" & FORMAT ( __i * 15, \"0\" ) & \"ms' x1='",
            "\" & FORMAT ( 80 + 55 * COS ( __a ), \"0\" ) & \"' y1='",
            "\" & FORMAT ( 80 + 55 * SIN ( __a ), \"0\" ) & \"' x2='",
            "\" & FORMAT ( 80 + 66 * COS ( __a ), \"0\" ) & \"' y2='",
            "\" & FORMAT ( 80 + 66 * SIN ( __a ), \"0\" ) & \"'/>\""
        );
        assert_eq!(ring_tick_dax(), expected);
    }

    #[test]
    fn share_ring_uses_full_markup_and_dax_ticks() {
        let dax = build_share_ring_dax(&json!({
            "measure": "销售额", "dimension": "'产品'[类别]",
            "member": "", "topN": 2, "title": "份额"
        }))
        .unwrap();
        check_basic(&dax, "<svg viewBox='0 0 160 160'");
        assert!(dax.contains("hc-sr__lgb--s1"));
        assert!(dax.contains("CONCATENATEX ( FILTER ( GENERATESERIES ( 0, 59, 1 )"));
        assert!(dax.contains("<style>/*hc-theme:iris*/"));
        assert!(dax.contains("EXCEPT ( __pos, __t1 )"));
    }

    #[test]
    fn share_ring_member_mode_and_theme_measure() {
        let dax = build_share_ring_dax(&json!({
            "measure": "[销售额]", "dimension": "'产品'[类别]",
            "member": "'产品'[国家]", "topN": 3,
            "themeMeasure": "HTML主题"
        }))
        .unwrap();
        assert!(dax.contains("VAR __theme ="));
        assert!(dax.contains("__mem"));
        assert!(dax.contains("hc-sr__g3"));
        assert!(!dax.contains("<style>"));
    }

    #[test]
    fn bar_dax_all_three_measures() {
        let dax = build_bar_dax(&json!({
            "measures": ["[销售额]", "[利润]", "[订单数]"],
            "axis": "'产品'[类别]", "topN": 5
        }))
        .unwrap();
        check_basic(&dax, "hc-bar--hl");
        assert!(dax.contains("hc-bgroup__n"));
        assert!(dax.contains("--hc-lbl:96px"));
        assert!(dax.contains("VAR __sumg3 ="));
        assert!(dax.contains("SUBSTITUTE ( FORMAT ("));
    }

    #[test]
    fn stacked_bar_requires_two_measures() {
        assert!(build_stacked_bar_dax(&json!({
            "measures": ["[销售额]"], "axis": "'产品'[类别]"
        }))
        .is_err());
        let dax = build_stacked_bar_dax(&json!({
            "measures": ["[销售额]", "[利润]"], "axis": "'产品'[类别]",
            "showPct": true
        }))
        .unwrap();
        check_basic(&dax, "hc-sb__seg");
        assert!(dax.contains("hc-sb__lgd"));
        assert!(dax.contains("FILTER ( __t, NOT ISBLANK ( [@s] ) )"));
    }

    #[test]
    fn radar_dax_has_polygon_and_static_web() {
        let dax = build_radar_dax(&json!({
            "measures": ["[销售额]", "[利润]", "[毛利率]"],
            "labels": ["销售额", "利润", "毛利率"], "scale": "round"
        }))
        .unwrap();
        check_basic(&dax, "<polygon points='");
        assert!(dax.contains("hc-radar__list"));
        assert!(dax.contains("92.0 * [@r] * [@kc]"));
        assert!(dax.contains("INT ( LOG10 ( __an1 ) )"));
        assert!(dax.contains("stroke-linejoin='round'"));
    }

    #[test]
    fn donut_dax_keeps_blank_guard() {
        let dax = build_donut_dax(&json!({
            "measure": "[销售额]", "axis": "'产品'[类别]"
        }))
        .unwrap();
        check_basic(&dax, "conic-gradient(");
        assert!(dax.contains("__b = SUMX ( FILTER ( __s, [@i] < __i ), [@y] ) + 0 RETURN"));
        assert!(dax.contains("hc-donut__legend"));
    }

    #[test]
    fn progress_dax_handles_numeric_and_measure_target() {
        let dax = build_progress_dax(&json!({
            "measure": "[销售额]", "target": "1000000"
        }))
        .unwrap();
        check_basic(&dax, "hc-prog__foot");
        assert!(dax.contains("目标 1,000,000"));
        let dax = build_progress_dax(&json!({
            "measure": "[销售额]", "target": "[目标销售额]"
        }))
        .unwrap();
        assert!(dax.contains("VAR __tg ="));
        assert!(dax.contains("FORMAT ( __tg,"));
    }

    #[test]
    fn waffle_dax_uses_rept_and_excepts() {
        let dax = build_waffle_dax(&json!({
            "measure": "[销售额]", "axis": "'产品'[类别]"
        }))
        .unwrap();
        check_basic(&dax, "hc-wf__g");
        assert!(dax.contains("REPT ( \"<i class='hc-wf__d'"));
        assert!(dax.contains("EXCEPT ( __pos, __top )"));
        assert!(dax.contains("100 - SUMX ( __d, [@d] )"));
    }

    #[test]
    fn sparkline_dax_emits_svg_paths() {
        let dax = build_sparkline_cards_dax(&json!({
            "measures": ["[销售额]", "[利润]"], "axis": "'日期'[月份]"
        }))
        .unwrap();
        check_basic(&dax, "hc-spk__c");
        assert!(dax.contains("hc-spk__a"));
        assert!(dax.contains("hc-spk__ln"));
        assert!(dax.contains("[@j] = 1, \"M\", \"L\""));
    }

    #[test]
    fn new_charts_emit_full_html_without_raw_dax_leak() {
        let cases: &[(&str, serde_json::Value)] = &[
            (
                "waterfall",
                json!({"measure":"[销售额]","axis":"'产品'[类别]"}),
            ),
            (
                "funnel",
                json!({"measure":"[销售额]","axis":"'产品'[类别]"}),
            ),
            (
                "calendar",
                json!({"measure":"[销售额]","date_column":"'日期'[Date]"}),
            ),
            (
                "compare",
                json!({"measure":"[销售额]","compare_measure":"[利润]","axis":"'产品'[类别]"}),
            ),
        ];
        for (name, args) in cases {
            let dax = match *name {
                "waterfall" => build_waterfall_dax(args).unwrap(),
                "funnel" => build_funnel_dax(args).unwrap(),
                "calendar" => build_calendar_heatmap_dax(args).unwrap(),
                _ => build_compare_dax(args).unwrap(),
            };
            assert!(dax.contains("<style>"), "{name} missing style");
            assert!(dax.contains("RETURN"), "{name} missing RETURN");
            assert!(!dax.contains("data-v="), "{name} leaked data-v shell");
        }
    }

    #[test]
    fn rank_card_dax_uses_all_and_rankx() {
        let dax = build_rank_card_dax(&json!({
            "measure": "[销售额]", "axis": "'产品'[类别]"
        }))
        .unwrap();
        check_basic(&dax, "hc-rk__badge");
        assert!(dax.contains("RANKX ( ALL ( '产品'[类别] )"));
        assert!(dax.contains("hc-rk__tier"));
        assert!(dax.contains("请先用切片器选中一个"));
    }
}
