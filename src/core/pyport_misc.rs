//! Python `dax_cli.html_charts` 的 KPI / 展示类生成器完整移植（单文件、独立模块）。
//!
//! 与 `html_charts_full` 里的简版模板不同，这里严格照搬 Python 版的 HTML 骨架：
//! class 名、`_Ret.s()`（静态文本）与 `_Ret.d()`（DAX 表达式）的分工、`_cat` 的
//! 表达式合并、`VAR ... RETURN` 结构，以及 DAX 字符串字面量转义。
//!
//! 样式复用 `html_charts_full::full_style_html(theme, blocks)`（主题变量 + 基础
//! CSS + 已有组件 CSS）。Python 模板用到的 class 名比 Rust 侧 CSS 多，差异部分
//! 由本文件末尾的 `PYPORT_EXTRA_CSS` 补齐，附在 `<style>` 末尾一起内联；这样
//! 不需要修改 `html_charts_full.rs`，度量值依然是自包含的完整 HTML。
//!
//! 公开函数签名统一为 `fn(args: &serde_json::Value) -> Result<String, String>`，
//! 参数名与 Python 工具 schema / 生成器一致（如 kpi_row 的 `hero_measure`、
//! kpi_tower 的 5 元组 `items`、guide 的文字条目 `items`）。

use serde_json::Value;

use crate::core::html_charts::{self, DEFAULT_THEME};
use crate::core::html_charts_full;

// ---------------------------------------------------------------------------
// 共享基础设施：对应 Python 的 _E / _dax_lit / _cat / _Ret / _dax / _measure_ref
// ---------------------------------------------------------------------------

/// 一段已经是 DAX 表达式的片段（对应 Python `_E`）。
#[derive(Clone, Debug)]
struct Expr(String);

#[derive(Clone, Copy, Debug, PartialEq)]
enum SegKind {
    /// 静态文本：最终经 `_dax_lit` 包成 DAX 字符串字面量。
    Static,
    /// DAX 表达式：简单引用裸写，其余加括号保护。
    Expression,
    /// 原样输出（字面量 / 变量名），不加括号。
    Raw,
}

#[derive(Clone, Debug)]
struct Seg(SegKind, String);

/// `_cat(*items)` 的 Rust 版：相邻静态片段自动合并；表达式不降级成文本。
fn cat(items: &[Seg]) -> Expr {
    let mut parts: Vec<Seg> = Vec::new();
    for seg in items {
        if seg.0 == SegKind::Static && seg.1.is_empty() {
            continue;
        }
        if seg.0 == SegKind::Static && parts.last().map(|p| p.0) == Some(SegKind::Static) {
            parts.last_mut().unwrap().1.push_str(&seg.1);
        } else {
            parts.push(seg.clone());
        }
    }
    if parts.is_empty() {
        return Expr("\"\"".to_string());
    }
    if parts.len() == 1 {
        return Expr(match parts[0].0 {
            SegKind::Static => html_charts::dax_lit(&parts[0].1),
            _ => parts[0].1.clone(),
        });
    }
    let joined = parts
        .iter()
        .map(|p| match p.0 {
            SegKind::Static => html_charts::dax_lit(&p.1),
            SegKind::Raw => p.1.clone(),
            SegKind::Expression => simple_or_paren(&p.1),
        })
        .collect::<Vec<_>>()
        .join(" & ");
    Expr(joined)
}

fn st(text: impl Into<String>) -> Seg {
    Seg(SegKind::Static, text.into())
}

fn ex(expr: impl Into<String>) -> Seg {
    Seg(SegKind::Expression, expr.into())
}

fn raw(expr: impl Into<String>) -> Seg {
    Seg(SegKind::Raw, expr.into())
}

/// Python 的静态文本 → HTML 文本节点转义（顺序：& < > "）。
fn text_html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// 单引号属性转义（多挡一层 `'`）。
fn attr_html(s: &str) -> String {
    text_html(s).replace('\'', "&#39;")
}

/// DAX 表达式的 HTML 转义（运行时文本，如维度成员名）。
fn esc_dax(expr: &str) -> Expr {
    Expr(format!(
        "SUBSTITUTE ( SUBSTITUTE ( SUBSTITUTE ( SUBSTITUTE ( {expr}, \"&\", \"&amp;\" ), \
         \"<\", \"&lt;\" ), \">\", \"&gt;\" ), \"\"\"\"\", \"&quot;\" )"
    ))
}

/// DAX 里简单标识符裸写即可，其余表达式加括号（对应 `_SIMPLE_RE` 判定）。
fn simple_or_paren(s: &str) -> String {
    let mut chars = s.chars();
    let first_ok = chars
        .next()
        .map(|c| c.is_ascii_alphabetic() || c == '_')
        .unwrap_or(false);
    let rest_ok = s
        .chars()
        .skip(1)
        .all(|c| c.is_ascii_alphanumeric() || c == '_');
    if first_ok && rest_ok && !s.is_empty() {
        s.to_string()
    } else {
        format!("({s})")
    }
}

/// 对应 Python `_Ret`：按顺序累积 HTML 片段，`s` 只收静态文本，`d` 收表达式。
#[derive(Default)]
struct Ret(Vec<Seg>);

impl Ret {
    fn s(&mut self, text: impl Into<String>) -> &mut Self {
        let t = text.into();
        if !t.is_empty() {
            self.0.push(st(t));
        }
        self
    }

    fn d(&mut self, expr: impl Into<String>) -> &mut Self {
        self.0.push(ex(expr));
        self
    }

    fn raw(&mut self, expr: impl Into<String>) -> &mut Self {
        self.0.push(raw(expr));
        self
    }

    fn dax(&self) -> String {
        if self.0.is_empty() {
            return "\"\"".to_string();
        }
        self.0
            .iter()
            .map(|p| match p.0 {
                SegKind::Static => html_charts::dax_lit(&p.1),
                SegKind::Raw => p.1.clone(),
                SegKind::Expression => simple_or_paren(&p.1),
            })
            .collect::<Vec<_>>()
            .join("\n    & ")
    }
}

/// `VAR` 声明 + `RETURN`；没有 VAR 时直接返回表达式本体。
fn dax_wrap(vars: &[(String, String)], ret: &str) -> String {
    if vars.is_empty() {
        return ret.to_string();
    }
    let mut lines: Vec<String> = vars
        .iter()
        .map(|(name, expr)| {
            // fmt_num 的内联 VAR 自带 `VAR ... RETURN ...`；放在外层 VAR 的
            // RHS 会改变求值边界，DAX 可能把内层 VAR 原样拼进 HTML，出现
            // 712. 这类尾点。这里展开为两个独立的外层变量。
            if let Some(rest) = expr.strip_prefix("VAR __tf = ") {
                if let Some((inner, tail)) = rest.split_once(" RETURN ") {
                    let tail = tail.trim();
                    let inner = inner
                        .strip_prefix('(')
                        .and_then(|v| v.strip_suffix(')'))
                        .unwrap_or(inner);
                    let tfn = format!("__tf_{name}");
                    return format!(
                        "VAR {tfn} =\n    {inner}\nVAR {name} =\n    {}",
                        tail.replace("__tf", &tfn)
                    );
                }
            }
            format!("VAR {name} =\n    {expr}")
        })
        .collect();
    lines.push(format!("RETURN\n    {ret}"));
    lines.join("\n")
}

/// 度量值引用：`销售额` / `[销售额]` / `'表'[销售额]` 都保持/转为 DAX 形式。
fn measure_ref(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    if s.is_empty() {
        return Err("度量值名称不能为空".to_string());
    }
    if s.starts_with("__") {
        return Ok(s.to_string());
    }
    if s.contains('[') && s.ends_with(']') {
        Ok(s.to_string())
    } else {
        Ok(format!("[{s}]"))
    }
}

/// 从引用里取可读名称（默认标签用）。
fn measure_label(raw: &str) -> String {
    let s = raw.trim();
    if let (Some(p), Some(q)) = (s.rfind('['), s.rfind(']')) {
        if p < q {
            return s[p + 1..q].to_string();
        }
    }
    s.to_string()
}

/// 列引用：`表[列]` / `'表'[列]` → `'表'[列]`。
fn col_ref(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    if let Some(p) = s.rfind('[') {
        if s.ends_with(']') && p > 0 {
            let col = s[p + 1..s.len() - 1].trim();
            let mut table = s[..p].trim();
            if table.len() >= 2 && table.starts_with('\'') && table.ends_with('\'') {
                table = table[1..table.len() - 1].trim();
            }
            if !table.is_empty() && !col.is_empty() {
                return Ok(format!("'{table}'[{col}]"));
            }
        }
    }
    Err(format!("维度列必须写成 表[列] 或 '表'[列]（收到：{raw}）"))
}

/// 数字格式：显式传参优先，其余沿用默认值（Rust 侧不连模型 TOM）。
fn fmt_for(override_fmt: &str, default: &str) -> String {
    let f = override_fmt.trim();
    if f.is_empty() {
        default.to_string()
    } else {
        f.to_string()
    }
}

/// DAX 可选小数格式（`#,##0.##`）在整数上产 `31,190.` 尾点，用内联 VAR 截掉。
/// 与 pyport_static::trim_dot / pyport_script::fmt_num 同实现。
fn trim_dot_var(expr: &str) -> String {
    let simple = expr.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
        && expr
            .chars()
            .next()
            .map_or(false, |c| c.is_ascii_alphabetic() || c == '_');
    let wrapped = if simple {
        expr.to_string()
    } else {
        format!("({})", expr)
    };
    format!(
        "VAR __tf = {} RETURN IF ( RIGHT ( __tf, 1 ) = \".\", LEFT ( __tf, LEN ( __tf ) - 1 ), __tf )",
        wrapped
    )
}

/// 用户可见数字 FORMAT（带可选小数时自动截尾点）。
fn fmt_num(expr: &str, fmt_lit: &str) -> String {
    if fmt_lit.contains(".##") || fmt_lit.contains(".#") {
        trim_dot_var(&format!("FORMAT ( {}, {} )", expr, fmt_lit))
    } else {
        format!("FORMAT ( {}, {} )", expr, fmt_lit)
    }
}

fn theme_of(args: &Value) -> Result<String, String> {
    let raw = opt_str(args, "theme", DEFAULT_THEME);
    let keys = html_charts::theme_keys();
    let lower = raw.to_lowercase();
    if let Some(k) = keys.iter().find(|k| k.as_str() == lower) {
        return Ok(k.clone());
    }
    if let Some(k) = keys.iter().find(|k| html_charts::theme_label(k) == raw) {
        return Ok(k.clone());
    }
    Err(format!("未知主题：{raw}。可用主题：{}", keys.join("、")))
}

fn opt_str(args: &Value, key: &str, default: &str) -> String {
    match args.get(key).and_then(|v| v.as_str()) {
        Some(s) if !s.trim().is_empty() => s.trim().to_string(),
        _ => default.to_string(),
    }
}

fn opt_bool(args: &Value, key: &str, default: bool) -> bool {
    args.get(key).and_then(|v| v.as_bool()).unwrap_or(default)
}

fn opt_usize(args: &Value, key: &str, default: usize) -> usize {
    args.get(key)
        .and_then(|v| v.as_u64())
        .map(|n| n as usize)
        .unwrap_or(default)
}

/// 字符串数组参数；同时兼容逗号分隔的字符串（AI 有时这样传）。
///
/// 数组**保留空位**：`sub_units` / `sub_notes` 等是按位置对齐的，过滤空串会
/// 让后面的项整体前移（Python 原版同样按位置取用）。逗号分隔的字符串则过滤
/// 空段，避免尾逗号多出一项。
fn str_list(args: &Value, key: &str) -> Vec<String> {
    match args.get(key) {
        Some(Value::Array(a)) => a
            .iter()
            .map(|v| match v {
                Value::String(s) => s.trim().to_string(),
                Value::Number(n) => n.to_string(),
                _ => String::new(),
            })
            .collect(),
        Some(Value::String(s)) => s
            .split(',')
            .map(|x| x.trim().to_string())
            .filter(|x| !x.is_empty())
            .collect(),
        _ => Vec::new(),
    }
}

/// 页面配方的 `subs`：Python 版显式过滤空项。
fn nonempty_list(args: &Value, key: &str) -> Vec<String> {
    str_list(args, key)
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect()
}

/// 样式前置：内联 CSS（主题 + Rust 已有组件 + Python 专属补充 CSS），
/// 或引用主题度量值（两者互斥）。
fn prelude(ret: &mut Ret, vars: &mut Vec<(String, String)>, blocks: &[&str]) -> Result<(), String> {
    let tm = args_theme_measure();
    if !tm.is_empty() {
        vars.push(("__theme".to_string(), measure_ref(&tm)?));
        ret.raw("__theme");
    } else {
        ret.raw(style_with_extra(&current_theme(), blocks));
    }
    Ok(())
}

// 每个生成器在调用 prelude 前把 theme / theme_measure 放进这两个线程局部槽。
// 这样既能保持所有公开函数统一的 `&Value -> Result<String, String>` 签名，
// 又不需要把同样的参数在内部函数间层层传递。
thread_local! {
    static BUILD_THEME: std::cell::RefCell<String> = const { std::cell::RefCell::new(String::new()) };
    static BUILD_THEME_MEASURE: std::cell::RefCell<String> = const { std::cell::RefCell::new(String::new()) };
}

fn current_theme() -> String {
    BUILD_THEME.with(|v| v.borrow().clone())
}

fn args_theme_measure() -> String {
    BUILD_THEME_MEASURE.with(|v| v.borrow().clone())
}

fn set_style_context(args: &Value) -> Result<String, String> {
    let theme = theme_of(args)?;
    BUILD_THEME.with(|v| *v.borrow_mut() = theme.clone());
    BUILD_THEME_MEASURE.with(|v| *v.borrow_mut() = opt_str(args, "theme_measure", ""));
    Ok(theme)
}

const DEFAULT_FMT: &str = "#,##0.##";
const DEFAULT_DELTA_FMT: &str = "+#,##0.0%;-#,##0.0%;0.0%";
const REVEAL_CUE: &str = "<span class='hc-rv__cue'>i</span>";

fn empty_html(text: &str) -> String {
    format!("<div class='hc-empty'>{}</div>", text_html(text))
}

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

fn reveal_html(note_label: &str, note: &str) -> String {
    format!(
        "<div class='hc-rv__ov'><span class='hc-rv__badge'>{}</span>\
         <div class='hc-rv__t'>{}</div><div class='hc-rv__rule'></div></div>",
        text_html(note_label),
        text_html(note)
    )
}

/// 同比片段（DAX 表达式）：空值不产出任何 HTML，方向符号 ▲/▼ 是主编码。
fn delta_expr(var: &str, fmt: &str, tower: bool) -> Expr {
    let cls = if tower { "hc-tw__d" } else { "hc-krow__d" };
    let f = html_charts::dax_lit(fmt);
    Expr(format!(
        "IF ( ISBLANK ( {var} ), \"\", \"<i class='{cls}'\" \
         & IF ( {var} >= 0, \" {cls}--up\", \" {cls}--down\" ) \
         & \"'>\" & IF ( {var} >= 0, \"▲ \", \"▼ \" ) \
         & {fv} & \"</i>\" )",
        fv = fmt_num(&format!("{var}"), &f)
    ))
}

fn note_block(note: &str) -> String {
    if note.is_empty() {
        String::new()
    } else {
        format!("<div class='hc-note'>{}</div>", text_html(note))
    }
}

// ---------------------------------------------------------------------------
// 1. build_kpi_row_dax
// ---------------------------------------------------------------------------

pub fn build_kpi_row_dax(args: &Value) -> Result<String, String> {
    let theme = set_style_context(args)?;
    let cls = html_charts::theme_class(&theme);
    let hero = opt_str(args, "hero_measure", "");
    let mut subs = str_list(args, "sub_measures");
    subs.truncate(5);
    if hero.is_empty() && subs.is_empty() {
        return Err("hero_measure 与 sub_measures 不能同时为空".to_string());
    }
    let href = if hero.is_empty() {
        String::new()
    } else {
        measure_ref(&hero)?
    };
    let sub_refs: Vec<String> = subs
        .iter()
        .map(|m| measure_ref(m))
        .collect::<Result<_, _>>()?;
    let mut slabs = str_list(args, "sub_labels");
    if slabs.is_empty() {
        slabs = subs.iter().map(|m| measure_label(m)).collect();
    }
    if slabs.len() != sub_refs.len() {
        return Err("sub_labels 数量必须与 sub_measures 一致".to_string());
    }
    let mut sunits = str_list(args, "sub_units");
    if sunits.is_empty() {
        sunits = vec![String::new(); sub_refs.len()];
    }
    if sunits.len() != sub_refs.len() {
        return Err("sub_units 数量必须与 sub_measures 一致".to_string());
    }
    let sdel = str_list(args, "sub_deltas");
    if !sdel.is_empty() && sdel.len() != sub_refs.len() {
        return Err("sub_deltas 数量必须与 sub_measures 一致".to_string());
    }
    let snote = str_list(args, "sub_notes");
    if !snote.is_empty() && snote.len() != sub_refs.len() {
        return Err("sub_notes 数量必须与 sub_measures 一致".to_string());
    }
    let slbl = str_list(args, "sub_note_labels");
    if !slbl.is_empty() && slbl.len() != sub_refs.len() {
        return Err("sub_note_labels 数量必须与 sub_measures 一致".to_string());
    }

    // 副卡脚注：每张卡一组 (标签, 度量值, 格式)，JSON 二维数组。
    let mut footers: Vec<Vec<(String, String, String)>> = Vec::new();
    if let Some(Value::Array(rows)) = args.get("sub_footers") {
        for i in 0..sub_refs.len() {
            let mut norm = Vec::new();
            if let Some(Value::Array(cells)) = rows.get(i) {
                for r in cells {
                    if let Some(arr) = r.as_array() {
                        let fl = arr.first().and_then(|v| v.as_str()).unwrap_or("").trim();
                        let fm = arr.get(1).and_then(|v| v.as_str()).unwrap_or("").trim();
                        let ff = arr.get(2).and_then(|v| v.as_str()).unwrap_or("").trim();
                        if !fl.is_empty() && !fm.is_empty() {
                            norm.push((fl.to_string(), fm.to_string(), ff.to_string()));
                        }
                    }
                }
            }
            footers.push(norm);
        }
    } else {
        footers = vec![Vec::new(); sub_refs.len()];
    }

    let hnote = opt_str(args, "hero_note", "");
    let has_note = !hnote.is_empty() || snote.iter().any(|s| !s.is_empty());
    let note_label = opt_str(args, "note_label", "解读");
    let hnl = {
        let l = opt_str(args, "hero_note_label", "");
        if l.is_empty() {
            note_label.clone()
        } else {
            l
        }
    };
    let blocks: &[&str] = if has_note {
        &["krow", "reveal"]
    } else {
        &["krow"]
    };
    let snote_lbl: Vec<String> = (0..sub_refs.len())
        .map(|i| {
            if i < slbl.len() && !slbl[i].is_empty() {
                slbl[i].clone()
            } else {
                note_label.clone()
            }
        })
        .collect();
    let highlight = opt_str(args, "highlight", "").to_lowercase();
    let hl_hero = highlight == "hero";
    let hl_sub: usize = highlight.parse().unwrap_or(0);

    let number_format = opt_str(args, "number_format", "");
    let delta_format = opt_str(args, "delta_format", DEFAULT_DELTA_FMT);
    let hlab = {
        let l = opt_str(args, "hero_label", "");
        if l.is_empty() && !hero.is_empty() {
            measure_label(&hero)
        } else {
            l
        }
    };
    let hero_image = opt_str(args, "hero_image", "");
    let hero_meta = opt_str(args, "hero_meta", "");
    let hero_footnote = opt_str(args, "hero_footnote", "");
    let hero_delta = opt_str(args, "hero_delta", "");
    let note = opt_str(args, "note", "");
    let caption: Vec<String> = str_list(args, "caption");
    let pack_subs = opt_usize(args, "pack_subs", 0);

    let mut vars: Vec<(String, String)> = Vec::new();
    if !hero.is_empty() {
        vars.push((
            "__hv".into(),
            fmt_num(
                &measure_ref(&hero)?,
                &html_charts::dax_lit(&fmt_for(&number_format, DEFAULT_FMT)),
            ),
        ));
    }
    let mut parts: Vec<Seg> = vec![st("<div class='hc-krow'>")];
    if caption.first().map(|s| !s.is_empty()).unwrap_or(false) {
        parts.push(st(
            "<div class='hc-krow__cap'><i class='hc-krow__cap-r'></i>",
        ));
        parts.push(st(format!(
            "<u class='hc-krow__cap-t'>{}</u>",
            text_html(&caption[0])
        )));
        if caption.get(1).map(|s| !s.is_empty()).unwrap_or(false) {
            parts.push(st(format!(
                "<p class='hc-krow__cap-s'>{}</p>",
                text_html(&caption[1])
            )));
        }
        parts.push(st("</div>"));
    }
    if !hero.is_empty() {
        let mut hcls = String::from("hc-krow__hero");
        if !hero_image.is_empty() {
            hcls.push_str(" hc-krow__hero--img");
        }
        if !hnote.is_empty() {
            hcls.push_str(" hc-rv");
        }
        if hl_hero {
            hcls.push_str(" hc-krow__hero--on");
        }
        parts.push(st(format!("<div class='{hcls}'>")));
        if !hero_image.is_empty() {
            parts.push(st(format!(
                "<img class='hc-krow__hero-img' src='{}' alt=''/>",
                attr_html(&hero_image)
            )));
            parts.push(st("<i class='hc-krow__hero-vl'></i>"));
        }
        parts.push(st(format!(
            "<u class='hc-krow__hero-label'>{}</u><b class='hc-krow__hero-v'>",
            text_html(&hlab)
        )));
        parts.push(ex("__hv"));
        parts.push(st("</b>"));
        let hero_unit = opt_str(args, "hero_unit", "");
        if !hero_unit.is_empty() {
            parts.push(st(format!(
                "<i class='hc-krow__hero-u'>{}</i>",
                text_html(&hero_unit)
            )));
        }
        if !hero_delta.is_empty() {
            let r = measure_ref(&hero_delta)?;
            vars.push(("__hd".into(), r));
            parts.push(ex(delta_expr("__hd", &delta_format, false).0));
        }
        if !hero_meta.is_empty() {
            parts.push(st(format!(
                "<p class='hc-krow__hero-meta'>{}</p>",
                text_html(&hero_meta)
            )));
        }
        if !hero_footnote.is_empty() {
            parts.push(st(format!(
                "<p class='hc-krow__hero-foot'>{}</p>",
                text_html(&hero_footnote)
            )));
        }
        if !hnote.is_empty() {
            parts.push(st(REVEAL_CUE));
            parts.push(st(reveal_html(&hnl, &hnote)));
        }
        parts.push(st("</div>"));
    }

    let mut pack_n = pack_subs;
    if !(1 < pack_n && pack_n <= sub_refs.len()) {
        pack_n = 0;
    }
    let standalone_n = sub_refs.len() - pack_n;
    for (i, ((_m, mref), lab)) in subs
        .iter()
        .zip(sub_refs.iter())
        .zip(slabs.iter())
        .enumerate()
    {
        if pack_n > 0 && i == standalone_n {
            parts.push(st("<div class='hc-krow__pack'>"));
        }
        let vf = format!("__sv{}", i + 1);
        vars.push((
            vf.clone(),
            fmt_num(
                mref,
                &html_charts::dax_lit(&fmt_for(&number_format, DEFAULT_FMT)),
            ),
        ));
        let note_i = snote.get(i).cloned().unwrap_or_default();
        let mut scls = String::from("hc-krow__sub");
        if pack_n > 0 && i >= standalone_n {
            scls.push_str(" hc-krow__sub--packed");
        }
        if !note_i.is_empty() {
            scls.push_str(" hc-rv");
        }
        if hl_sub == i + 1 {
            scls.push_str(" hc-krow__sub--on");
        }
        parts.push(st(format!(
            "<div class='{scls}'><u class='hc-krow__k'>{}</u><b class='hc-krow__v'>",
            text_html(lab)
        )));
        parts.push(ex(vf));
        parts.push(st("</b>"));
        if let Some(u) = sunits.get(i) {
            if !u.is_empty() {
                parts.push(st(format!("<i class='hc-krow__u'>{}</i>", text_html(u))));
            }
        }
        if let Some(d) = sdel.get(i) {
            if !d.is_empty() {
                let dv = format!("__sd{}", i + 1);
                vars.push((dv.clone(), measure_ref(d)?));
                parts.push(ex(delta_expr(&dv, &delta_format, false).0));
            }
        }
        if let Some(rows) = footers.get(i) {
            if !rows.is_empty() {
                parts.push(st("<div class='hc-krow__ft'>"));
                for (j, (fl, fm, ff)) in rows.iter().enumerate() {
                    let fv = format!("__ft{}_{}", i + 1, j + 1);
                    let f = fmt_for(ff, DEFAULT_FMT);
                    let f = if f.is_empty() {
                        fmt_for(&number_format, DEFAULT_FMT)
                    } else {
                        f
                    };
                    vars.push((
                        fv.clone(),
                        fmt_num(&measure_ref(fm)?, &html_charts::dax_lit(&f)),
                    ));
                    parts.push(st(format!(
                        "<div class='hc-krow__ftr'><span class='hc-krow__ftl'>{}</span>\
                         <span class='hc-krow__ftv'>",
                        text_html(fl)
                    )));
                    parts.push(ex(fv));
                    parts.push(st("</span></div>"));
                }
                parts.push(st("</div>"));
            }
        }
        if !note_i.is_empty() {
            parts.push(st(REVEAL_CUE));
            parts.push(st(reveal_html(&snote_lbl[i], &note_i)));
        }
        parts.push(st("</div>"));
        if pack_n > 0 && i == sub_refs.len() - 1 {
            parts.push(st("</div>"));
        }
    }
    parts.push(st("</div>"));
    parts.push(st(note_block(&note)));

    let body = cat(&parts);
    let gate = if !href.is_empty() {
        href.clone()
    } else {
        sub_refs[0].clone()
    };
    vars.push((
        "__body".into(),
        format!(
            "IF ( ISBLANK ( {gate} ), {}, ( {} ) )",
            html_charts::dax_lit(&empty_html("hero 指标当前筛选下无数据")),
            body.0
        ),
    ));

    let mut r = Ret::default();
    prelude(&mut r, &mut vars, blocks)?;
    let (open, close) = head_parts(&opt_str(args, "title", ""), "", "", false);
    r.s(format!("<div class='hc {cls}'>"));
    r.s(open);
    r.s(close);
    r.d("__body");
    r.s("</div>");
    Ok(dax_wrap(&vars, &r.dax()))
}

// ---------------------------------------------------------------------------
// 2. build_kpi_tower_dax
// ---------------------------------------------------------------------------

/// KPI 塔行：(标签, 度量值, 同比度量值, 悬停说明, 单位)。
fn tower_rows(args: &Value) -> Result<Vec<(String, String, String, String, String)>, String> {
    let items = args
        .get("items")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "缺少必需参数：items（KPI 塔读数列表）".to_string())?;
    if !(2..=5).contains(&items.len()) {
        return Err("KPI 塔需要 2~5 条读数".to_string());
    }
    let mut out = Vec::new();
    for it in items {
        let arr = match it {
            Value::Array(a) => a.clone(),
            Value::Object(o) => vec![
                o.get("label").cloned().unwrap_or(Value::Null),
                o.get("measure").cloned().unwrap_or(Value::Null),
                o.get("delta").cloned().unwrap_or(Value::Null),
                o.get("tip")
                    .or_else(|| o.get("note"))
                    .cloned()
                    .unwrap_or(Value::Null),
                o.get("unit").cloned().unwrap_or(Value::Null),
            ],
            _ => vec![it.clone()],
        };
        let get = |i: usize| -> String {
            arr.get(i)
                .and_then(|v| match v {
                    Value::String(s) => Some(s.trim().to_string()),
                    Value::Number(n) => Some(n.to_string()),
                    _ => None,
                })
                .unwrap_or_default()
        };
        let (lab, m) = (get(0), get(1));
        if lab.is_empty() || m.is_empty() {
            return Err("每条读数都要有 (标签, 度量值)".to_string());
        }
        out.push((lab, m, get(2), get(3), get(4)));
    }
    Ok(out)
}

/// KPI 塔骨架：静态片段与已解析好的动态片段交织（对应 `_tower_items` + `_stream_dax`）。
fn tower_items(
    rows: &[(String, String, String, String, String)],
    ref_body: Option<&str>,
    rank_title: &str,
    note_label: &str,
) -> Vec<Seg> {
    let mut out = vec![st("<div class='hc-tw'>")];
    for (k, v_item, u_html, d_item, tip) in rows {
        let rv = if tip.is_empty() { "" } else { " hc-rv" };
        out.push(st(format!("<div class='hc-tw__row{rv}'>")));
        if !tip.is_empty() {
            out.push(st(REVEAL_CUE));
        }
        out.push(st(format!(
            "<u class='hc-tw__k'>{k}</u><b class='hc-tw__v'>"
        )));
        out.push(ex(v_item.clone()));
        if !u_html.is_empty() {
            out.push(st(format!("<i class='hc-tw__u'>{u_html}</i>")));
        }
        out.push(st("</b>"));
        if !d_item.is_empty() {
            out.push(ex(d_item.clone()));
        }
        if !tip.is_empty() {
            out.push(st(reveal_html(note_label, tip)));
        }
        out.push(st("</div>"));
    }
    if let Some(body) = ref_body {
        out.push(st(format!(
            "<div class='hc-tw__ref'><u class='hc-tw__rt'>{rank_title}</u>"
        )));
        out.push(ex(body.to_string()));
        out.push(st("</div>"));
    }
    out.push(st("</div>"));
    out
}

pub fn build_kpi_tower_dax(args: &Value) -> Result<String, String> {
    let theme = set_style_context(args)?;
    let cls = html_charts::theme_class(&theme);
    let norm = tower_rows(args)?;
    let has_tip = norm.iter().any(|r| !r.3.is_empty());
    let rank_measure = opt_str(args, "rank_measure", "");
    let rank_axis = opt_str(args, "rank_axis", "");
    let wants_rank = !rank_measure.is_empty() && !rank_axis.is_empty();
    let blocks: &[&str] = if has_tip {
        &["tower", "reveal"]
    } else {
        &["tower"]
    };

    let number_format = opt_str(args, "number_format", "");
    let delta_format = opt_str(args, "delta_format", DEFAULT_DELTA_FMT);
    let nlbl = {
        let l = opt_str(args, "note_label", "解读");
        if l.is_empty() {
            "解读".to_string()
        } else {
            l
        }
    };
    let mut vars: Vec<(String, String)> = Vec::new();
    let mut rows: Vec<(String, String, String, String, String)> = Vec::new();
    for (i, (lab, m, d, tip, u)) in norm.iter().enumerate() {
        let vf = format!("__tv{}", i + 1);
        vars.push((
            vf.clone(),
            fmt_num(
                &measure_ref(m)?,
                &html_charts::dax_lit(&fmt_for(&number_format, DEFAULT_FMT)),
            ),
        ));
        let ds = if d.is_empty() {
            String::new()
        } else {
            let dv = format!("__td{}", i + 1);
            vars.push((dv.clone(), measure_ref(d)?));
            delta_expr(&dv, &delta_format, true).0
        };
        rows.push((text_html(lab), vf, text_html(u), ds, tip.clone()));
    }

    let mut ref_body: Option<String> = None;
    if wants_rank {
        let col = col_ref(&rank_axis)?;
        let rref = measure_ref(&rank_measure)?;
        let n = opt_usize(args, "rank_top", 3).max(1);
        let rf = html_charts::dax_lit(&fmt_for(
            &opt_str(args, "rank_format", ""),
            &fmt_for(&number_format, DEFAULT_FMT),
        ));
        vars.extend(vec![
            ("__rb".into(), format!("VALUES ( {col} )")),
            (
                "__rt".into(),
                format!("ADDCOLUMNS ( __rb, \"@v\", {rref} )"),
            ),
            (
                "__rp".into(),
                "FILTER ( __rt, NOT ISBLANK ( [@v] ) )".into(),
            ),
            ("__tot".into(), "SUMX ( __rp, [@v] )".into()),
            ("__rx".into(), format!("TOPN ( {n}, __rp, [@v], DESC )")),
        ]);
        let rrow = cat(&[
            st("<div class='hc-tw__rk'><span class='hc-tw__p'>"),
            ex("FORMAT ( RANKX ( __rp, [@v], [@v], DESC, DENSE ), \"0\" )"),
            st("</span><span class='hc-tw__n'>"),
            ex(esc_dax(&col).0),
            st("</span><span class='hc-tw__rv'>"),
            ex(fmt_num("[@v]", &rf)),
            st("</span><span class='hc-tw__rp'>("),
            ex("FORMAT ( DIVIDE ( [@v], __tot ) * 100, \"0.#\" )"),
            st("%)</span></div>"),
        ]);
        vars.push((
            "__rank".into(),
            format!("CONCATENATEX ( __rx, {}, \"\", [@v], DESC )", rrow.0),
        ));
        ref_body = Some("__rank".to_string());
    }

    let rank_title = text_html(&{
        let t = opt_str(args, "rank_title", "TOP");
        if t.is_empty() {
            "TOP".to_string()
        } else {
            t
        }
    });
    let body = cat(&tower_items(
        &rows,
        ref_body.as_deref(),
        &rank_title,
        &text_html(&nlbl),
    ));
    vars.push((
        "__body".into(),
        format!(
            "IF ( ISBLANK ( {} ), {}, ( {} ) )",
            measure_ref(&norm[0].1)?,
            html_charts::dax_lit(&empty_html("当前筛选下无数据")),
            body.0
        ),
    ));

    let mut r = Ret::default();
    prelude(&mut r, &mut vars, blocks)?;
    let (open, close) = head_parts(&opt_str(args, "title", ""), "", "", false);
    r.s(format!("<div class='hc {cls}'>"));
    r.s(open);
    r.s(close);
    r.d("__body");
    r.s(note_block(&opt_str(args, "note", "")));
    r.s("</div>");
    Ok(dax_wrap(&vars, &r.dax()))
}

// ---------------------------------------------------------------------------
// 2. build_insight_box_dax
// ---------------------------------------------------------------------------

/// 解析 `{1}` `{2}` … 模板占位符：返回 (静态段, 占位符编号或 0)。
fn insight_segments(body: &str) -> Vec<(String, usize)> {
    let chars: Vec<char> = body.chars().collect();
    let mut out = Vec::new();
    let mut buf = String::new();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '{' {
            let mut j = i + 1;
            let mut digits = String::new();
            while j < chars.len() && chars[j].is_ascii_digit() {
                digits.push(chars[j]);
                j += 1;
            }
            if !digits.is_empty() && j < chars.len() && chars[j] == '}' {
                out.push((std::mem::take(&mut buf), digits.parse().unwrap_or(0)));
                i = j + 1;
                continue;
            }
        }
        buf.push(chars[i]);
        i += 1;
    }
    out.push((buf, 0));
    out
}

pub fn build_insight_box_dax(args: &Value) -> Result<String, String> {
    let theme = set_style_context(args)?;
    let cls = html_charts::theme_class(&theme);
    let body = opt_str(args, "body", "");
    if body.is_empty() {
        return Err("body 不能为空".to_string());
    }
    let measures = str_list(args, "measures");
    let number_formats = str_list(args, "number_formats");
    let refs = measures
        .iter()
        .map(|m| measure_ref(m))
        .collect::<Result<Vec<_>, _>>()?;
    let mut vars: Vec<(String, String)> = Vec::new();
    for (i, _m) in measures.iter().enumerate() {
        let ov = number_formats.get(i).cloned().unwrap_or_default();
        vars.push((
            format!("__m{}", i + 1),
            fmt_num(&refs[i], &html_charts::dax_lit(&fmt_for(&ov, DEFAULT_FMT))),
        ));
    }
    let mut parts: Vec<Seg> = vec![st("<div class='hc-ins'>")];
    let title = opt_str(args, "title", "");
    if !title.is_empty() {
        parts.push(st(format!(
            "<div class='hc-ins__t'>{}</div>",
            text_html(&title)
        )));
    }
    parts.push(st("<div class='hc-ins__b'>"));
    for (seg, n) in insight_segments(&body) {
        if !seg.is_empty() {
            parts.push(st(text_html(&seg)));
        }
        if n > 0 {
            if n > refs.len() {
                return Err(format!(
                    "模板占位符 {{{n}}} 超出范围：只提供了 {} 个度量值",
                    refs.len()
                ));
            }
            parts.push(st("<b>"));
            parts.push(ex(format!("__m{n}")));
            parts.push(st("</b>"));
        }
    }
    parts.push(st("</div></div>"));
    vars.push(("__body".into(), cat(&parts).0));

    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &["ins"])?;
    r.s(format!("<div class='hc {cls}'>"));
    r.d("__body");
    r.s("</div>");
    Ok(dax_wrap(&vars, &r.dax()))
}

// ---------------------------------------------------------------------------
// 3. build_cover_dax
// ---------------------------------------------------------------------------

pub fn build_cover_dax(args: &Value) -> Result<String, String> {
    let theme = set_style_context(args)?;
    let cls = html_charts::theme_class(&theme);
    let title = opt_str(args, "title", "");
    if title.is_empty() {
        return Err("title 不能为空".to_string());
    }
    let mut stats: Vec<(String, String)> = Vec::new();
    if let Some(Value::Array(arr)) = args.get("stats") {
        if arr.len() > 6 {
            return Err("stats 最多 6 组".to_string());
        }
        for item in arr {
            if let Value::Array(cell) = item {
                let lab = cell.first().and_then(|v| v.as_str()).unwrap_or("").trim();
                let m = cell.get(1).and_then(|v| v.as_str()).unwrap_or("").trim();
                if !lab.is_empty() && !m.is_empty() {
                    stats.push((lab.to_string(), m.to_string()));
                }
            }
        }
    }
    let number_format = opt_str(args, "number_format", "");
    let mut vars: Vec<(String, String)> = Vec::new();
    let mut parts: Vec<Seg> = vec![st("<div class='hc-cv'>")];
    let badge = opt_str(args, "badge", "");
    if !badge.is_empty() {
        parts.push(st(format!(
            "<div class='hc-cv__badge'>{}</div>",
            text_html(&badge)
        )));
    }
    parts.push(st(format!(
        "<div class='hc-cv__t'>{}</div>",
        text_html(&title)
    )));
    let subtitle = opt_str(args, "subtitle", "");
    if !subtitle.is_empty() {
        parts.push(st(format!(
            "<div class='hc-cv__st'>{}</div>",
            text_html(&subtitle)
        )));
    }
    let meta = opt_str(args, "meta", "");
    if !meta.is_empty() {
        parts.push(st(format!(
            "<div class='hc-cv__meta'>{}</div>",
            text_html(&meta)
        )));
    }
    if !stats.is_empty() {
        parts.push(st("<div class='hc-cv__row'>"));
        for (i, (lab, m)) in stats.iter().enumerate() {
            let vf = format!("__cv{}", i + 1);
            vars.push((
                vf.clone(),
                fmt_num(
                    &measure_ref(m)?,
                    &html_charts::dax_lit(&fmt_for(&number_format, DEFAULT_FMT)),
                ),
            ));
            parts.push(st(format!(
                "<div class='hc-cv__cell'><u>{}</u><b>",
                text_html(lab)
            )));
            parts.push(ex(vf));
            parts.push(st("</b></div>"));
        }
        parts.push(st("</div>"));
    }
    parts.push(st("</div>"));
    vars.push(("__body".into(), cat(&parts).0));

    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &["cover"])?;
    r.s(format!("<div class='hc {cls} hc-cv-host'>"));
    r.d("__body");
    r.s(note_block(&opt_str(args, "note", "")));
    r.s("</div>");
    Ok(dax_wrap(&vars, &r.dax()))
}

// ---------------------------------------------------------------------------
// 4. build_guide_dax
// ---------------------------------------------------------------------------

fn guide_icon(name: &str) -> String {
    let inner = match name.trim().to_lowercase().as_str() {
        "kpi" => "<path d='M3 3v18h18'/><rect x='7' y='10' width='3' height='8' rx='1'/><rect x='13' y='6' width='3' height='12' rx='1'/>",
        "line" => "<polyline points='3 17 9 11 13 15 21 7'/>",
        "bars" => "<path d='M4 6h16M4 12h10M4 18h6'/>",
        "table" => "<rect x='4' y='2' width='16' height='20' rx='2'/><path d='M8 6h8M8 10h8M8 14h5'/>",
        "grid" => "<rect x='3' y='3' width='18' height='18' rx='3'/><path d='M12 8v8M8 12h8'/>",
        "ring" => "<circle cx='12' cy='12' r='9'/><path d='M12 3a9 9 0 0 1 9 9'/>",
        "map" => "<path d='M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z'/><circle cx='12' cy='10' r='3'/>",
        "layers" => "<path d='M12 2L2 7l10 5 10-5-10-5z'/><path d='M2 17l10 5 10-5M2 12l10 5 10-5'/>",
        "stack" => "<rect x='3' y='3' width='18' height='18' rx='3'/><path d='M3 9h18M9 21V9'/>",
        "tower" => "<rect x='4' y='4' width='16' height='3' rx='1'/><rect x='4' y='10.5' width='16' height='3' rx='1'/><rect x='4' y='17' width='16' height='3' rx='1'/>",
        _ => "<circle cx='12' cy='12' r='10'/><path d='M12 16v-4M12 8h.01'/>",
    };
    format!(
        "<svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.5'>{inner}</svg>"
    )
}

pub fn build_guide_dax(args: &Value) -> Result<String, String> {
    let theme = set_style_context(args)?;
    let cls = html_charts::theme_class(&theme);
    let rows = args
        .get("items")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "缺少必需参数：items（说明条目列表）".to_string())?;
    if rows.is_empty() {
        return Err("items 不能为空：说明页至少要一条".to_string());
    }
    if rows.len() > 12 {
        return Err("items 最多 12 条：说明页是速查，不是手册".to_string());
    }
    let mut parts: Vec<Seg> = vec![st("<div class='hc-gd__head'>")];
    let eyebrow = opt_str(args, "eyebrow", "如何阅读");
    if !eyebrow.is_empty() {
        parts.push(st("<div class='hc-gd__eyebrow'>"));
        parts.push(st(guide_icon("info")));
        parts.push(st(format!("<span>{}</span>", text_html(&eyebrow))));
        parts.push(st("</div>"));
    }
    let title = opt_str(args, "title", "");
    if !title.is_empty() {
        parts.push(st(format!(
            "<div class='hc-gd__t'>{}</div>",
            text_html(&title)
        )));
    }
    let subtitle = opt_str(args, "subtitle", "");
    if !subtitle.is_empty() {
        parts.push(st(format!(
            "<div class='hc-gd__st'>{}</div>",
            text_html(&subtitle)
        )));
    }
    parts.push(st("</div><div class='hc-gd__list'>"));
    for (i, item) in rows.iter().enumerate() {
        let cells: Vec<String> = match item {
            Value::Array(a) => a
                .iter()
                .map(|v| match v {
                    Value::String(s) => s.clone(),
                    Value::Number(n) => n.to_string(),
                    _ => String::new(),
                })
                .collect(),
            Value::Object(o) => vec![
                o.get("title").or_else(|| o.get("head")),
                o.get("desc").or_else(|| o.get("body")),
                o.get("tip"),
                o.get("icon"),
            ]
            .iter()
            .map(|v| match v {
                Some(Value::String(s)) => s.clone(),
                Some(Value::Number(n)) => n.to_string(),
                _ => String::new(),
            })
            .collect(),
            Value::String(s) => vec![s.clone(), String::new()],
            _ => Vec::new(),
        };
        let head = cells.first().cloned().unwrap_or_default();
        if head.trim().is_empty() {
            return Err(format!("items 第 {} 条的标题不能为空", i + 1));
        }
        let desc = cells.get(1).cloned().unwrap_or_default();
        let tip = cells.get(2).cloned().unwrap_or_default();
        let icon = cells.get(3).cloned().unwrap_or_default();
        parts.push(st("<div class='hc-gd__item'>"));
        parts.push(st(format!("<div class='hc-gd__n'>{}</div>", i + 1)));
        parts.push(st("<div class='hc-gd__r'><div class='hc-gd__h'>"));
        if !icon.is_empty() {
            parts.push(st(guide_icon(&icon)));
        }
        parts.push(st(text_html(&head)));
        parts.push(st("</div>"));
        if !desc.is_empty() {
            parts.push(st(format!(
                "<div class='hc-gd__d'>{}</div>",
                text_html(&desc)
            )));
        }
        if !tip.is_empty() {
            parts.push(st(format!(
                "<div class='hc-gd__tip'>{}</div>",
                text_html(&tip)
            )));
        }
        parts.push(st("</div></div>"));
    }
    parts.push(st("</div>"));
    parts.push(st(note_block(&opt_str(args, "note", ""))));
    let mut vars = Vec::new();
    vars.push(("__body".into(), cat(&parts).0));

    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &["guide"])?;
    r.s(format!("<div class='hc {cls}'>"));
    r.d("__body");
    r.s("</div>");
    Ok(dax_wrap(&vars, &r.dax()))
}

// ---------------------------------------------------------------------------
// 5. build_theme_dax
// ---------------------------------------------------------------------------

pub fn build_theme_dax(args: &Value) -> Result<String, String> {
    // 主题度量值按 Python 约定：整段 <style>（主题变量 + 全部组件 CSS）纯字符串，
    // 没有 VAR，因此不需要 RETURN。这里沿用 Rust 侧已有的全量样式基础设施。
    let theme = theme_of(args)?;
    Ok(html_charts::dax_lit(&append_extra_css(
        &html_charts_full::full_style_html(&theme, &[]),
    )))
}

// ---------------------------------------------------------------------------
// 6. build_volume_efficiency_dax
// ---------------------------------------------------------------------------

const VE_ICON_BOLT: &str = "<svg width='11' height='11' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><polyline points='22 12 18 12 15 21 9 3 6 12 2 12'/></svg>";
const VE_ICON_BULB: &str = "<svg width='14' height='14' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5'/><path d='M9 18h6'/><path d='M10 22h4'/></svg>";
const VE_ICON_UP: &str = "<svg width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'><polyline points='3 17 9 11 13 15 21 7'/><polyline points='15 7 21 7 21 13'/></svg>";
const VE_ICON_DN: &str = "<svg width='10' height='10' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'><polyline points='3 7 9 13 13 9 21 17'/><polyline points='15 17 21 17 21 11'/></svg>";

fn ve_html(
    variant: &str,
    badge: &str,
    title: &str,
    subtitle: &str,
    value: &str,
    desc: &str,
    image_url: &str,
    focus: &str,
    insight_title: &str,
    insight_text: &str,
    video_url: &str,
    growth: &str,
    growth_label: &str,
    growth_up: bool,
) -> String {
    let vcls = match variant {
        "l" => "hc-ve--l",
        "y" => "hc-ve--y",
        _ => "hc-ve--m",
    };
    let pos = if focus.is_empty() || focus == "center" {
        String::new()
    } else {
        format!(" style='object-position:{}'", attr_html(focus))
    };
    let media = if !video_url.is_empty() {
        format!(
            "<video class='hc-ve__vid'{pos} src='{}' autoplay muted loop playsinline preload='auto'></video>",
            attr_html(video_url)
        )
    } else if !image_url.is_empty() {
        format!(
            "<img class='hc-ve__img'{pos} src='{}' alt=''/>",
            attr_html(image_url)
        )
    } else {
        String::new()
    };
    let mut pill = String::new();
    if !growth.is_empty() {
        let (dirn, ico) = if growth_up {
            ("up", VE_ICON_UP)
        } else {
            ("dn", VE_ICON_DN)
        };
        let lab = if growth_label.is_empty() {
            String::new()
        } else {
            format!("<span>{}</span>", text_html(growth_label))
        };
        pill = format!(
            "<div class='hc-ve__g hc-ve__g--{dirn}'><i class='hc-ve__gi'>{ico}</i><b>{}</b>{lab}</div>",
            text_html(growth)
        );
    }
    format!(
        "<div class='hc-ve {vcls}'><div class='hc-ve__bg'></div>{media}<div class='hc-ve__shade'></div>\
         <div class='hc-ve__ct'><div class='hc-ve__bdg'>{VE_ICON_BOLT}<span>{badge}</span></div>\
         <div class='hc-ve__ttl'>{title}</div><div class='hc-ve__sub'>{subtitle}</div>\
         <div class='hc-ve__val'>{value}</div><div class='hc-ve__desc'>{desc}</div>{pill}</div>\
         <div class='hc-ve__ov'><div class='hc-ve__ovb'>{VE_ICON_BULB}<span>{insight_title}</span></div>\
         <div class='hc-ve__ovt'>{insight_text}</div><div class='hc-ve__ovl'></div></div></div>"
    )
}

pub fn build_volume_efficiency_dax(args: &Value) -> Result<String, String> {
    let theme = set_style_context(args)?;
    let cls = html_charts::theme_class(&theme);
    let variant = opt_str(args, "variant", "m");
    if !matches!(variant.as_str(), "m" | "l" | "y") {
        return Err("variant 必须是 m/l/y 之一".to_string());
    }
    let title = opt_str(args, "title", "");
    if title.is_empty() {
        return Err("title 不能为空：叙事卡的核心就是那行大标题".to_string());
    }
    let insight_text = opt_str(args, "insight_text", "");
    if insight_text.is_empty() {
        return Err("insight_text 不能为空：悬停层是本卡的记忆点".to_string());
    }
    // 标题里允许 <br>：先转义，再把 &lt;br&gt; 还原成真标签。
    let ttl_html = text_html(&title).replace("&lt;br&gt;", "<br>");
    let body = ve_html(
        &variant,
        &text_html(&opt_str(args, "badge", "")),
        &ttl_html,
        &text_html(&opt_str(args, "subtitle", "")),
        &text_html(&opt_str(args, "value", "")),
        &text_html(&opt_str(args, "desc", "")),
        &opt_str(args, "image_url", ""),
        &{
            let f = opt_str(args, "focus", "center");
            if f.is_empty() {
                "center".to_string()
            } else {
                f
            }
        },
        &text_html(&opt_str(args, "insight_title", "")),
        &text_html(&insight_text),
        &opt_str(args, "video_url", ""),
        &text_html(&opt_str(args, "growth", "")),
        &text_html(&opt_str(args, "growth_label", "")),
        opt_bool(args, "growth_up", true),
    );
    let mut vars: Vec<(String, String)> = Vec::new();
    let mut r = Ret::default();
    prelude(&mut r, &mut vars, &["ve"])?;
    r.s(format!("<div class='hc {cls}'>{body}"));
    r.s(note_block(&opt_str(args, "note", "")));
    r.s("</div>");
    Ok(dax_wrap(&vars, &r.dax()))
}

// ---------------------------------------------------------------------------
// 7. build_page_dax（对应 Python add_html_page 的页面配方）
//
// Python 原版按 recipe 批量创建多个度量值并返回汇总文本；按协调方的接入约定，
// 这里产出一个自包含的整页 HTML DAX：按 recipe 展开图块，每个图块调用上面
// 已移植的生成器，失败块显示明确的中文提示（不影响其它块）。
// ---------------------------------------------------------------------------

fn recipe_blocks(recipe: &str) -> Result<(&'static str, Vec<&'static str>), String> {
    match recipe.trim().to_lowercase().as_str() {
        "overview" | "概况页" => Ok(("概况页", vec!["kpi_row", "line", "donut"])),
        "production" | "生产页" => Ok(("生产页", vec!["kpi_row", "waffle", "sparkline"])),
        "trade" | "贸易页" => Ok(("贸易页", vec!["insight", "bar", "tower", "rank"])),
        "explore" | "明细页" => Ok(("明细页", vec!["explorer"])),
        "cover" | "封面页" => Ok(("封面页", vec!["cover"])),
        other => Err(format!(
            "参数错误：recipe 只能是 overview、production、trade、explore、cover（收到 {other}）"
        )),
    }
}

fn block_cn(name: &str) -> &'static str {
    match name {
        "kpi_row" => "KPI 横排",
        "line" => "折线趋势",
        "donut" => "环形占比",
        "waffle" => "点阵占比",
        "sparkline" => "迷你趋势卡",
        "insight" => "洞察框",
        "bar" => "分段构成条",
        "tower" => "KPI 塔",
        "rank" => "排名卡",
        "explorer" => "可探索数据表",
        "cover" => "封面",
        "guide" => "读图说明",
        _ => "图块",
    }
}

const VALID_PAGE_BLOCKS: &[&str] = &[
    "kpi_row",
    "line",
    "donut",
    "waffle",
    "sparkline",
    "insight",
    "bar",
    "tower",
    "rank",
    "explorer",
    "cover",
    "guide",
];

/// 单个页面图块 → (块级 VAR 声明, RETURN 表达式)。
///
/// DAX 不允许把 `VAR ... RETURN ...` 当作 `&` 的操作数，所以整页拼装时把每个
/// 块的 VAR 收集到页面顶层（加前缀防撞名），只把 RETURN 后的表达式留作片段。
fn page_block_expr(
    block: &str,
    args: &Value,
    suffix: &str,
    prefix: &str,
) -> Result<(Vec<(String, String)>, String), String> {
    let mut sub = args.clone();
    if let Value::Object(ref mut o) = sub {
        o.insert(
            "title".into(),
            Value::String(format!("{suffix} · {}", block_cn(block))),
        );
    }
    // 样式由页面顶层统一提供，块内不再重复内联 CSS（对应 Python 整页复用一份主题）。
    if let Value::Object(ref mut o) = sub {
        o.insert(
            "theme_measure".into(),
            Value::String("__page_theme".to_string()),
        );
    }
    let dax = match block {
        "kpi_row" => build_kpi_row_dax(&sub)?,
        "tower" => build_kpi_tower_dax(&sub)?,
        "insight" => build_insight_box_dax(&sub)?,
        "cover" => build_cover_dax(&sub)?,
        "guide" => build_guide_dax(&sub)?,
        "ve" => build_volume_efficiency_dax(&sub)?,
        // 其余图型现在与 KPI/展示类一样，都是 pyport_* 的完整内联 HTML 生成器。
        // 生成的 VAR ... RETURN 在下方统一扁平化到页面顶层并加前缀防撞名。
        "line" => crate::core::pyport_script::build_trend_dax(&sub)?,
        "explorer" => crate::core::pyport_script::build_explorer_dax(&sub)?,
        "waffle" => crate::core::pyport_static::build_waffle_dax(&sub)?,
        "sparkline" => crate::core::pyport_static::build_sparkline_cards_dax(&sub)?,
        "donut" => crate::core::pyport_static::build_donut_dax(&sub)?,
        "bar" => crate::core::pyport_static::build_stacked_bar_dax(&sub)?,
        "rank" => crate::core::pyport_static::build_rank_card_dax(&sub)?,
        _ => return Err(format!("不认识的图块：{block}")),
    };
    let mut vars: Vec<(String, String)> = Vec::new();
    let body = if let Some(p) = find_top_return(&dax) {
        // dax_wrap 的固定格式：`VAR name =\n    expr`，表达式本身是单行。
        let head = &dax[..p];
        let mut current: Option<(String, String)> = None;
        for line in head.lines() {
            // 只把行首列 0 的 VAR 当顶层变量。表达式内部的 `VAR __i = ...`
            // 在 dax() 输出里是缩进的：误切会把 CONCATENATEX 的 lambda 拆断，
            // 生成的整页 DAX 出现 `... + 0 VAR __leg = ...`，视觉对象报语法错。
            if let Some(rest) = line.strip_prefix("VAR ") {
                if let Some((name, expr)) = rest.split_once('=') {
                    if let Some((n, e)) = current.take() {
                        vars.push((n, e));
                    }
                    current = Some((name.trim().to_string(), expr.trim().to_string()));
                    continue;
                }
            }
            if let Some((_, expr)) = current.as_mut() {
                if !line.trim().is_empty() {
                    if !expr.is_empty() {
                        expr.push('\n');
                    }
                    expr.push_str(line.trim());
                }
            }
        }
        if let Some((n, e)) = current.take() {
            vars.push((n, e));
        }
        dax[p + "RETURN".len()..].trim().to_string()
    } else {
        dax
    };
    // 块内样式统一挂到页面级 `__theme`：去掉块自带的 __theme 声明，
    // 并把假主题度量值引用改写成页面变量。
    vars.retain(|(name, _)| name != "__theme");
    for (_, expr) in vars.iter_mut() {
        *expr = expr.replace("__page_theme", "__theme");
    }
    let body = body
        .replace("[__page_theme]", "__theme")
        .replace("__page_theme", "__theme");
    // 一次性给本块变量加前缀：名字、VAR 表达式里的引用、RETURN 体里的引用
    // 都在这里改完；外层只做拼接，避免二次替换产生 __pg001___pg001___x。
    // 先换成不可能冲突的占位符，再加前缀。直接替换会在新名字里再次命中
    // 旧名字（__pg001___base 里仍含 __base），产生双重前缀。
    let mut renames: Vec<(String, String)> = vars
        .iter()
        .map(|(name, _)| (name.clone(), format!("{prefix}{name}")))
        .collect();
    renames.sort_by(|a, b| b.0.len().cmp(&a.0.len()));
    fn apply_renames(text: &mut String, renames: &[(String, String)]) {
        // 按 Unicode 字符边界做标识符替换；字节级逐字符扫描会拆坏 UTF-8 中文。
        // 边界条件让 `hc-tr__pk` 这类 CSS class 不被误伤。
        for (from, to) in renames {
            let pattern = format!(
                r"(?P<pre>[^\p{{L}}\p{{N}}_.-]|^){}(?P<post>[^\p{{L}}\p{{N}}_.-]|$)",
                regex::escape(from)
            );
            if let Ok(re) = regex::Regex::new(&pattern) {
                // 分两步：先换成带哨兵的占位，哨兵本身不会再被后续规则命中。
                let ph = format!("\u{1}{}\u{1}", to);
                *text = re
                    .replace_all(text, format!("${{pre}}{}${{post}}", ph))
                    .into_owned();
                *text = text.replace(&ph, to);
            }
        }
    }
    for (name, expr) in vars.iter_mut() {
        apply_renames(expr, &renames);
        *name = format!("{prefix}{name}");
    }
    let mut body = body;
    apply_renames(&mut body, &renames);
    // 各块 provider 的主题变量在加前缀后由页面级 __theme 统一提供。
    body = body.replace(&format!("{prefix}__theme"), "__theme");
    Ok((vars, body))
}

/// 页面内每个块共用一个假主题度量值名；在整页层面映射到真实的 __page_theme。
fn find_top_return(expr: &str) -> Option<usize> {
    // 顶层 RETURN 总是单独占一行且不缩进；CONCATENATEX(..., VAR ... RETURN ...)
    // 中的 lambda RETURN 与 VAR 同行，绝不能当作块级 RETURN。
    for (offset, line) in expr.split_inclusive('\n').scan(0usize, |pos, l| {
        let cur = *pos;
        *pos += l.len();
        Some((cur, l))
    }) {
        if line.starts_with("RETURN") {
            return Some(offset);
        }
    }
    None
}

pub fn build_page_dax(args: &Value) -> Result<String, String> {
    let theme = set_style_context(args)?;
    // 先取出页面级的 theme_measure：下面的块生成器会把线程局部槽改成
    // 整页共用的 __page_theme 占位（最后映射到页面 __theme）。
    let page_theme_measure = args_theme_measure();
    let recipe = opt_str(args, "recipe", "");
    let (label, defaults) = recipe_blocks(&recipe)?;
    let blocks: Vec<String> = if let Some(Value::Array(a)) = args.get("blocks") {
        a.iter()
            .filter_map(|v| v.as_str().map(|s| s.trim().to_lowercase()))
            .filter(|s| !s.is_empty())
            .collect()
    } else {
        defaults.iter().map(|s| s.to_string()).collect()
    };
    for b in &blocks {
        if !VALID_PAGE_BLOCKS.contains(&b.as_str()) {
            return Err(format!(
                "参数错误：不认识的块 {b}；可用：{}",
                VALID_PAGE_BLOCKS.join("、")
            ));
        }
    }
    let hero = opt_str(args, "hero", "");
    if recipe != "cover" && recipe != "封面页" && hero.is_empty() {
        return Err("参数错误：hero 不能为空 —— 本版式围绕一个主指标展开".to_string());
    }
    let title = {
        let t = opt_str(args, "title", "");
        if t.is_empty() {
            label.to_string()
        } else {
            t
        }
    };
    let mut sub = args.clone();
    if let Value::Object(ref mut o) = sub {
        o.insert("hero_measure".into(), Value::String(hero.clone()));
        // 单指标图块（折线/环形/点阵/进度）在整页里默认复用 hero；
        // 多列图块继续用下面的 measures 列表。
        o.insert("measure".into(), Value::String(hero.clone()));
        let subs = nonempty_list(args, "subs");
        o.insert(
            "sub_measures".into(),
            Value::Array(subs.iter().cloned().map(Value::String).collect()),
        );
        o.insert(
            "items".into(),
            args.get("guide_items").cloned().unwrap_or_else(|| {
                // 默认说明条目：本页各图怎么读（按 Python 配方同款语气）。
                let defaults = defaults
                    .iter()
                    .map(|b| {
                        serde_json::json!([
                            block_cn(b),
                            format!("本页的{}怎么读：先看结论，再看口径。", block_cn(b))
                        ])
                    })
                    .collect::<Vec<_>>();
                Value::Array(defaults)
            }),
        );
        o.insert("title".into(), Value::String(title.clone()));
        o.insert(
            "body".into(),
            Value::String(opt_str(args, "insight_body", "本页结论：{1}。")),
        );
        o.insert(
            "measures".into(),
            Value::Array({
                let mut ms = vec![hero.clone()];
                ms.extend(nonempty_list(args, "subs"));
                ms.into_iter().map(Value::String).collect()
            }),
        );
    }
    let mut block_vars: Vec<(String, String)> = Vec::new();
    let mut body_segs: Vec<Seg> = Vec::new();
    let mut counter = 0usize;
    let add_block = |b: &str,
                     block_vars: &mut Vec<(String, String)>,
                     segs: &mut Vec<Seg>,
                     counter: &mut usize|
     -> Result<(), String> {
        match page_block_expr(b, &sub, &title, &format!("__pg{:03}_", *counter)) {
            Ok((inner_vars, body)) => {
                *counter += 1;
                block_vars.extend(inner_vars);
                segs.push(st("<div class='hc-pg__block'>"));
                segs.push(ex(body));
                segs.push(st("</div>"));
                Ok(())
            }
            Err(e) => {
                segs.push(st(format!(
                    "<div class='hc-empty'>图块 {} 生成失败：{}</div>",
                    text_html(block_cn(b)),
                    text_html(&e)
                )));
                Ok(())
            }
        }
    };
    for b in &blocks {
        add_block(b, &mut block_vars, &mut body_segs, &mut counter)?;
    }
    if opt_bool(args, "include_guide", true) && !blocks.iter().any(|b| b == "guide") {
        add_block("guide", &mut block_vars, &mut body_segs, &mut counter)?;
    }
    // __theme 必须在其它 VAR 之前声明：块体的 `& __theme &` 引用它。
    let mut vars = vec![(
        "__theme".into(),
        if page_theme_measure.is_empty() {
            html_charts::dax_lit(&append_extra_css(&html_charts_full::full_style_html(
                &theme,
                &[],
            )))
        } else {
            measure_ref(&page_theme_measure)?
        },
    )];
    vars.extend(block_vars);
    let mut r = Ret::default();
    let cls = html_charts::theme_class(&theme);
    r.raw("__theme");
    r.s(format!(
        "<div class='hc-pg hc {cls}'><div class='hc-pg__h'>{}</div><div class='hc-pg__grid'>",
        text_html(&title)
    ));
    for seg in body_segs {
        r.0.push(seg);
    }
    r.s("</div></div>");
    Ok(dax_wrap(&vars, &r.dax()))
}

// ---------------------------------------------------------------------------
// 补充 CSS：Python 模板使用而 Rust BLOCK_CSS 尚未覆盖的 class。
// 作为 `full_style_html` 返回片段的补充一起内联，避免修改 html_charts_full.rs。
// 这里保留 Python html_charts_css.py 的关键布局规则（动画起始态只在 @keyframes
// 的 from 里，动画不执行时元素停在完整可见终态）。
// ---------------------------------------------------------------------------

const PYPORT_EXTRA_CSS: &str = concat!(
    "@keyframes hcRise{from{opacity:0;transform:translateY(12px);filter:blur(5px)}to{opacity:1;transform:none;filter:blur(0)}}",
    ".hc-pg{padding:18px}.hc-pg__h{font-size:18px;font-weight:650;margin:0 0 14px;color:var(--ink)}.hc-pg__grid{display:grid;gap:14px;grid-template-columns:repeat(auto-fit,minmax(320px,1fr))}.hc-pg__block{min-width:0}",
    ".hc-rv{position:relative;--rv-bg:rgba(14,17,27,.94);--rv-fg:#FFFFFF}",
    ".hc-rv__ov{position:absolute;left:0;top:0;right:0;bottom:0;z-index:3;display:flex;flex-direction:column;justify-content:center;gap:6px;padding:13px 15px;border-radius:10px;background-color:var(--rv-bg);opacity:0;pointer-events:none;transition:opacity .3s cubic-bezier(.16,1,.3,1)}",
    ".hc-rv:hover .hc-rv__ov,.hc-rv:focus-within .hc-rv__ov{opacity:1;pointer-events:auto}",
    ".hc-rv__badge{display:inline-flex;align-items:center;width:fit-content;padding:2.5px 9px;border-radius:999px;background-color:rgba(255,255,255,.15);font-size:9px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:rgba(255,255,255,.92)}",
    ".hc-rv__t{font-size:11.5px;line-height:1.62;color:rgba(255,255,255,.93)}",
    ".hc-rv__t b{font-weight:600;color:var(--rv-fg)}",
    ".hc-rv__rule{margin-top:2px;height:2px;width:44px;border-radius:999px;background-image:linear-gradient(90deg,rgba(255,255,255,.78),transparent)}",
    ".hc-rv__cue{position:absolute;right:8px;top:8px;z-index:2;width:15px;height:15px;border-radius:50%;border:1px solid var(--rule);background-color:var(--accent-soft);color:var(--ink-2);display:flex;align-items:center;justify-content:center;font-size:9px;font-weight:700;font-style:italic;line-height:1;transition:opacity .2s ease}",
    ".hc-rv:hover .hc-rv__cue{opacity:0}",
    ".hc-krow{display:flex;flex-wrap:wrap;gap:20px;align-items:stretch}",
    ".hc-krow__hero{flex:1.15 1 180px;position:relative;display:flex;flex-direction:column;justify-content:space-between;min-width:0;padding:18px 20px;border-radius:12px;background-color:var(--accent);overflow:hidden;background-image:radial-gradient(ellipse at 88% -18%,rgba(255,255,255,.22),rgba(255,255,255,0) 52%),linear-gradient(150deg,rgba(255,255,255,.10),rgba(255,255,255,0) 46%);box-shadow:0 12px 28px -8px var(--shadow);animation:hcRise .7s cubic-bezier(.16,1,.3,1) both}",
    ".hc-krow__hero-label{font-size:10px;letter-spacing:.09em;text-transform:uppercase;color:rgba(255,255,255,.78);font-weight:600}",
    ".hc-krow__hero-v{margin-top:10px;font-size:34px;font-weight:600;line-height:1.02;letter-spacing:-.03em;color:#FFFFFF}",
    ".hc-krow__hero-u{text-decoration:none;display:block;margin-top:8px;font-size:11px;color:rgba(255,255,255,.72)}",
    ".hc-krow__hero::after{content:'';position:absolute;left:0;top:16px;bottom:16px;width:3px;border-radius:999px;background:rgba(255,255,255,.5)}",
    ".hc-krow__sub{flex:1 1 110px;min-width:0;padding:14px 2px 0 16px;border-left:1px solid var(--rule);animation:hcIn .5s cubic-bezier(.16,1,.3,1) both}",
    ".hc-krow__k{font-size:10px;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);font-weight:600;line-height:1.3}",
    ".hc-krow__v{margin-top:7px;font-size:21px;font-weight:600;letter-spacing:-.024em;color:var(--ink);line-height:1.08}",
    ".hc-krow__u{text-decoration:none;display:block;margin-top:3px;font-size:10.5px;color:var(--ink-3)}",
    ".hc-krow__d{display:inline-flex;align-items:center;margin-top:6px;font-size:11px;font-weight:600;color:var(--ink-3);white-space:nowrap}",
    ".hc-krow__d--up{color:var(--good)}",
    ".hc-krow__d--down{color:var(--accent-2)}",
    ".hc-krow__hero .hc-krow__d{margin-top:8px;color:rgba(255,255,255,.9)}",
    ".hc-krow__cap{flex:0 1 200px;min-width:0;display:flex;flex-direction:column;justify-content:center;padding:18px 20px;border-radius:12px;background-color:var(--wash)}",
    ".hc-krow__cap-r{display:block;width:24px;height:2px;border-radius:2px;background-color:var(--accent);margin-bottom:10px}",
    ".hc-krow__cap-t{font-size:10px;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-2);font-weight:600;font-style:normal;display:block}",
    ".hc-krow__cap-s{margin-top:6px;font-size:11px;line-height:1.45;color:var(--ink-3)}",
    ".hc-krow__hero--img{background-image:none;background-color:#141821}",
    ".hc-krow__hero-label,.hc-krow__hero-v,.hc-krow__hero-u,.hc-krow__hero-meta,.hc-krow__hero-foot,.hc-krow__hero .hc-krow__d{position:relative;z-index:1}",
    ".hc-krow__hero-img{position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover}",
    ".hc-krow__hero-vl{position:absolute;left:0;top:0;right:0;bottom:0;background-image:linear-gradient(90deg,rgba(14,17,27,.82),rgba(14,17,27,.46) 55%,rgba(14,17,27,.14))}",
    ".hc-krow__hero--img .hc-krow__hero-v{font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:38px}",
    ".hc-krow__hero-meta{margin-top:6px;font-size:10px;line-height:1.5;color:rgba(255,255,255,.72)}",
    ".hc-krow__hero-foot{margin-top:auto;padding-top:12px;font-size:10px;color:rgba(255,255,255,.62)}",
    ".hc-krow__hero--on{box-shadow:0 0 0 2px rgba(255,255,255,.4) inset,0 12px 28px -8px var(--shadow)}",
    ".hc-krow__sub--on{border-left-color:var(--accent);border-left-width:2px;padding-left:15px}",
    ".hc-krow__pack{flex:1 1 110px;min-width:0;display:flex;flex-direction:column;justify-content:center;gap:14px;padding-left:16px;border-left:1px solid var(--rule)}",
    ".hc-krow__sub--packed{border-left:none;padding:0;margin:0;min-width:0}",
    ".hc-krow__sub--packed + .hc-krow__sub--packed{border-top:1px solid var(--rule);padding-top:14px}",
    ".hc-krow__sub.hc-rv{--rv-bg:rgba(36,42,58,.88)}",
    ".hc-krow__ft{margin-top:9px;padding-top:8px;border-top:1px solid var(--rule);display:flex;flex-direction:column;gap:3px}",
    ".hc-krow__ftr{display:flex;align-items:baseline;justify-content:space-between;gap:10px}",
    ".hc-krow__ftl{font-size:9px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;color:var(--ink-3);white-space:nowrap}",
    ".hc-krow__ftv{font-size:10.5px;font-weight:600;color:var(--ink);white-space:nowrap}",
    ".hc-tw{display:flex;flex-direction:column}",
    ".hc-tw__row{position:relative;display:flex;flex-direction:column;gap:3px;padding:13px 2px;animation:hcIn .45s cubic-bezier(.16,1,.3,1) both}",
    ".hc-tw__row+.hc-tw__row{border-top:1px solid var(--rule)}",
    ".hc-tw__k{font-size:10px;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);font-weight:600;line-height:1.3}",
    ".hc-tw__v{display:flex;align-items:baseline;gap:5px;font-size:26px;font-weight:600;letter-spacing:-.026em;line-height:1.05;color:var(--ink)}",
    ".hc-tw__u{text-decoration:none;font-size:11px;font-weight:400;color:var(--ink-3)}",
    ".hc-tw__d{display:inline-flex;align-items:center;font-size:11px;font-weight:600;color:var(--ink-3);white-space:nowrap}",
    ".hc-tw__d--up{color:var(--good)}",
    ".hc-tw__d--down{color:var(--accent-2)}",
    ".hc-tw__ref{margin-top:2px;padding-top:9px;border-top:1px solid var(--rule);display:flex;flex-direction:column;gap:3px}",
    ".hc-tw__rt{font-size:10px;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);font-weight:600;margin-bottom:3px;font-style:normal;display:block}",
    ".hc-tw__rk{display:flex;align-items:baseline;gap:8px;padding:2px 0;font-size:11px;color:var(--ink-2)}",
    ".hc-tw__p{flex:0 0 auto;width:14px;font-weight:600;color:var(--accent)}",
    ".hc-tw__n{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ".hc-tw__rv{flex:0 0 auto;font-weight:600;color:var(--ink)}",
    ".hc-tw__rp{flex:0 0 auto;min-width:46px;text-align:right;color:var(--ink-3)}",
    ".hc-ins{position:relative;padding:14px 18px 14px 21px;border-radius:0 10px 10px 0;background-color:var(--wash);animation:hcRise .6s cubic-bezier(.16,1,.3,1) both}",
    ".hc-ins::before{content:'';position:absolute;left:0;top:10px;bottom:10px;width:3px;border-radius:999px;background-image:linear-gradient(180deg,var(--accent),var(--accent-soft))}",
    ".hc-ins__t{font-size:12px;font-weight:600;color:var(--ink)}",
    ".hc-ins__b{margin-top:6px;font-size:13px;line-height:1.7;color:var(--ink-2)}",
    ".hc-ins__b b{font-weight:600;color:var(--ink)}",
    ".hc-cv{position:relative;overflow:hidden;padding:52px 40px 30px;border-radius:14px;background-color:var(--accent);background-image:radial-gradient(ellipse at 74% 8%,rgba(255,255,255,.16),rgba(255,255,255,0) 46%),linear-gradient(165deg,rgba(255,255,255,.05),rgba(0,0,0,.34) 78%);box-shadow:0 24px 56px -16px var(--shadow)}",
    ".hc-cv::after{content:'';position:absolute;left:0;top:0;right:0;bottom:0;pointer-events:none;border-radius:inherit;background:radial-gradient(ellipse at center,transparent 52%,rgba(0,0,0,.30) 100%)}",
    ".hc-cv>*{position:relative;z-index:1}",
    ".hc-cv__badge{display:inline-flex;align-items:center;gap:8px;padding:7px 16px;border-radius:8px;background-color:rgba(255,255,255,.10);border:1px solid rgba(255,255,255,.22);font-size:10px;letter-spacing:.28em;text-transform:uppercase;font-weight:600;color:rgba(255,255,255,.88);animation:hcRise .7s cubic-bezier(.16,1,.3,1) both}",
    ".hc-cv__t{margin-top:22px;font-family:Georgia,'Times New Roman','SimSun',serif;font-size:44px;font-weight:700;line-height:1.08;letter-spacing:-.015em;color:#FFFFFF;animation:hcRise .9s cubic-bezier(.16,1,.3,1) .15s both}",
    ".hc-cv__st{margin-top:10px;font-size:15px;font-weight:400;color:rgba(255,255,255,.82);animation:hcRise .9s cubic-bezier(.16,1,.3,1) .3s both}",
    ".hc-cv__meta{margin-top:8px;font-size:11px;letter-spacing:.10em;text-transform:uppercase;color:rgba(255,255,255,.55);animation:hcRise .9s cubic-bezier(.16,1,.3,1) .36s both}",
    ".hc-cv__row{display:flex;flex-wrap:wrap;gap:34px;margin-top:40px;padding-top:16px;border-top:1px solid rgba(255,255,255,.22);animation:hcRise .9s cubic-bezier(.16,1,.3,1) .45s both}",
    ".hc-cv__cell{min-width:0}",
    ".hc-cv__cell u{text-decoration:none;display:block;font-size:9.5px;letter-spacing:.14em;text-transform:uppercase;color:rgba(255,255,255,.62)}",
    ".hc-cv__cell b{display:block;margin-top:5px;font-size:23px;font-weight:500;line-height:1;color:#FFFFFF}",
    ".hc-cv-host{display:flex;flex-direction:column;width:100%;height:100%}",
    ".hc-cv-host .hc-cv{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;justify-content:center}",
    ".hc-gd{display:flex;flex-direction:column;min-width:0;border-radius:12px;background-color:var(--wash);border:1px solid var(--rule);overflow:hidden;animation:hcRise .55s cubic-bezier(.16,1,.3,1) both}",
    ".hc-gd__head{padding:16px 20px 13px;border-bottom:1px solid var(--rule);flex-shrink:0}",
    ".hc-gd__eyebrow{display:inline-flex;align-items:center;gap:6px;margin-bottom:7px;color:var(--accent)}",
    ".hc-gd__eyebrow svg{width:12px;height:12px;flex-shrink:0}",
    ".hc-gd__eyebrow span{font-size:10px;letter-spacing:.09em;text-transform:uppercase;color:var(--accent);font-weight:600}",
    ".hc-gd__t{font-size:17px;font-weight:600;color:var(--ink)}",
    ".hc-gd__st{margin-top:3px;font-size:11px;color:var(--ink-3)}",
    ".hc-gd__list{flex:1 1 auto;min-height:0;overflow-y:auto;padding:4px 10px 8px}",
    ".hc-gd__item{display:flex;gap:11px;padding:9px 8px;border-radius:8px;animation:hcIn .45s cubic-bezier(.16,1,.3,1) both;transition:background .25s ease,transform .2s ease}",
    ".hc-gd__item+.hc-gd__item{border-top:1px solid var(--rule)}",
    ".hc-gd__item:hover{background-color:var(--accent-soft);transform:translateX(3px)}",
    ".hc-gd__n{flex:0 0 auto;width:18px;font-family:Georgia,serif;font-size:15px;font-weight:700;line-height:1.15;color:var(--ink-3)}",
    ".hc-gd__item:hover .hc-gd__n{color:var(--accent)}",
    ".hc-gd__r{flex:1 1 auto;min-width:0}",
    ".hc-gd__h{display:flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:var(--ink);transition:color .25s ease}",
    ".hc-gd__item:hover .hc-gd__h{color:var(--accent)}",
    ".hc-gd__h svg{width:13px;height:13px;flex-shrink:0;opacity:.6}",
    ".hc-gd__d{margin-top:3px;font-size:11.5px;line-height:1.62;color:var(--ink-2)}",
    ".hc-gd__tip{margin-top:4px;font-size:10.5px;font-style:italic;color:var(--accent)}",
    ".hc-gd__note{padding:10px 20px 13px;border-top:1px solid var(--rule);flex-shrink:0;font-size:10.5px;font-style:italic;color:var(--ink-3)}",
    ".hc-ve{--ve-up:#A5D6A7;--ve-dn:#EF9A9A;position:relative;overflow:hidden;height:100%;min-height:320px;border-radius:16px}",
    ".hc-ve--m{--ve-base:#1A2E1A;--ve-rgb:26,46,26;--ve-ar:74,122,59;--ve-accent:#8CB87A;--ve-dim:#4A7A3B;--ve-grad:linear-gradient(135deg,#1A2E1A,#2D4A2D)}",
    ".hc-ve--l{--ve-base:#2C1F17;--ve-rgb:44,31,23;--ve-ar:93,64,55;--ve-accent:#BCAAA4;--ve-dim:#5D4037;--ve-grad:linear-gradient(135deg,#2C1F17,#4E342E)}",
    ".hc-ve--y{--ve-base:#0D2B25;--ve-rgb:13,43,37;--ve-ar:0,121,107;--ve-accent:#80CBC4;--ve-dim:#00796B;--ve-grad:linear-gradient(135deg,#0D3B35,#00574B)}",
    ".hc-ve__bg{position:absolute;left:0;top:0;right:0;bottom:0;background-color:var(--ve-base)}",
    ".hc-ve__img,.hc-ve__vid{position:absolute;left:0;top:0;width:106%;height:100%;object-fit:cover}",
    ".hc-ve__shade{position:absolute;left:0;top:0;right:0;bottom:0;background-image:linear-gradient(90deg,rgba(var(--ve-rgb),.85),rgba(var(--ve-rgb),.55) 40%,rgba(var(--ve-rgb),.15))}",
    ".hc-ve__ct{position:relative;height:100%;display:flex;flex-direction:column;justify-content:center;gap:12px;padding:24px}",
    ".hc-ve__bdg{display:inline-flex;align-items:center;gap:6px;width:fit-content;padding:4px 10px;border-radius:999px;background-color:rgba(var(--ve-ar),.25);color:var(--ve-accent)}",
    ".hc-ve__bdg span{font-size:10px;font-weight:600;letter-spacing:.18em;text-transform:uppercase}",
    ".hc-ve__ttl{font-family:Georgia,'Times New Roman','SimSun',serif;font-size:28px;font-weight:700;line-height:1.1;color:#FAF6F0}",
    ".hc-ve__sub{font-size:12px;color:rgba(255,255,255,.88)}",
    ".hc-ve__val{font-size:32px;font-weight:300;letter-spacing:-.02em;line-height:1;color:#FAF6F0}",
    ".hc-ve__desc{font-size:11px;line-height:1.5;max-width:65%;color:#D5CEC7}",
    ".hc-ve__g{display:inline-flex;align-items:center;gap:6px;width:fit-content;padding:4px 11px;border-radius:999px;background-color:rgba(0,0,0,.35)}",
    ".hc-ve__gi{display:block;width:10px;height:10px;color:var(--ve-up)}",
    ".hc-ve__g--dn .hc-ve__gi{color:var(--ve-dn)}",
    ".hc-ve__g b{font-size:11px;font-weight:600;color:rgba(255,255,255,.92)}",
    ".hc-ve__g span{font-size:9px;color:rgba(255,255,255,.5)}",
    ".hc-ve__ov{position:absolute;left:0;top:0;right:0;bottom:0;z-index:10;display:flex;flex-direction:column;justify-content:center;gap:6px;padding:24px;background-image:var(--ve-grad);color:#FFFFFF;opacity:0;pointer-events:none;transition:opacity .35s cubic-bezier(.16,1,.3,1)}",
    ".hc-ve:hover .hc-ve__ov{opacity:1;pointer-events:auto}",
    ".hc-ve__ovb{display:inline-flex;align-items:center;gap:6px;width:fit-content;margin-bottom:12px;padding:4px 10px;border-radius:999px;background-color:rgba(var(--ve-ar),.2);color:var(--ve-accent)}",
    ".hc-ve__ovb span{font-size:10px;font-weight:600;letter-spacing:.18em;text-transform:uppercase}",
    ".hc-ve__ovt{font-size:13px;font-weight:300;line-height:1.7;max-width:75%;color:rgba(255,255,255,.92)}",
    ".hc-ve__ovl{margin-top:16px;height:2px;width:60px;border-radius:999px;background-image:linear-gradient(90deg,var(--ve-accent),var(--ve-dim),rgba(0,0,0,0))}",
);

/// 把补充 CSS 追加到内联 `<style>` 片段里（只在有 CSS 内联时调用）。
fn style_with_extra(theme: &str, blocks: &[&str]) -> String {
    let base = html_charts_full::full_style_html(theme, blocks);
    html_charts::dax_lit(&append_extra_css(&base))
}

fn append_extra_css(base: &str) -> String {
    if base.is_empty() {
        return String::new();
    }
    // base 形态：<style>...<!-- 安全:1 -->...</style>
    match base.rfind("</style>") {
        Some(p) => format!("{}{}</style>", &base[..p], PYPORT_EXTRA_CSS),
        None => base.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn ret_static_vs_expr_and_cat() {
        let mut r = Ret::default();
        r.s("<div>").d("__body").s("</div>");
        let d = r.dax();
        assert!(d.contains("\"<div>\""));
        assert!(d.contains("& __body"));
        assert!(cat(&[st("a"), st("b")]).0 == "\"ab\"");
        assert!(cat(&[st("a"), ex("__v")]).0 == "\"a\" & __v");
        assert!(simple_or_paren("__v") == "__v");
        assert!(simple_or_paren("IF ( 1, 2, 3 )").starts_with('('));
    }

    #[test]
    fn kpi_row_is_full_html_not_data_v() {
        let dax = build_kpi_row_dax(&json!({
            "hero_measure": "[销售额]", "sub_measures": ["[利润]"], "title": "总览"
        }))
        .unwrap();
        assert!(dax.contains("<style>"));
        assert!(dax.contains("hc-krow__hero"));
        assert!(dax.contains("FORMAT ( [销售额]"));
        assert!(!dax.contains("data-v="));
        assert!(dax.contains("RETURN"));
    }

    #[test]
    fn kpi_tower_handles_five_tuple_items_and_rank() {
        let dax = build_kpi_tower_dax(&json!({
            "items": [
                ["产量", "[产量]", "[同比]", "怎么读", "吨"],
                ["面积", "[面积]", "", "", "公顷"]
            ],
            "rank_measure": "[产量]", "rank_axis": "'日期'[年]", "rank_top": 3
        }))
        .unwrap();
        assert!(dax.contains("hc-tw__row"));
        assert!(dax.contains("hc-tw__rk"));
        assert!(dax.contains("TOPN ( 3"));
        assert!(dax.contains("CONCATENATEX"));
    }

    #[test]
    fn insight_placeholders_and_errors() {
        let dax = build_insight_box_dax(&json!({
            "title": "结论", "body": "销售额 {1}，利润 {2}。",
            "measures": ["[销售额]", "[利润]"]
        }))
        .unwrap();
        assert!(dax.contains("__m1"));
        assert!(dax.contains("__m2"));
        assert!(build_insight_box_dax(&json!({"body": "{2}", "measures": ["[a]"]})).is_err());
    }

    #[test]
    fn cover_guide_theme_ve_and_page() {
        assert!(
            build_cover_dax(&json!({"title": "封面", "stats": [["销售额", "[销售额]"]]}))
                .unwrap()
                .contains("hc-cv__t")
        );
        assert!(
            build_guide_dax(&json!({"items": [["标题", "说明", "提示", "kpi"]]}))
                .unwrap()
                .contains("hc-gd__item")
        );
        assert!(build_theme_dax(&json!({"theme": "iris"}))
            .unwrap()
            .starts_with("\"<style>"));
        assert!(build_volume_efficiency_dax(&json!({
            "title": "Volume ≠<br>Efficiency", "insight_text": "洞察", "variant": "m"
        }))
        .unwrap()
        .contains("hc-ve__ovt"));
        let page = build_page_dax(&json!({"recipe": "overview", "hero": "[销售额]"})).unwrap();
        assert!(page.contains("hc-pg__grid"));
        assert!(build_page_dax(&json!({"recipe": "unknown"})).is_err());
    }
}
