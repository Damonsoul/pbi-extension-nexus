//! Python `dax_cli.html_charts` 脚本类图表生成器的 Rust 移植。
//!
//! 对齐 Python 的四个 builder：`build_trend_dax` / `build_waffle_board_dax` /
//! `build_explorer_dax` / `build_flip_cards_dax`。核心差异相对 `html_charts_full.rs`：
//!
//! * 输出 **完整 HTML 标记 + 内联 `<style>` + 内联 `<script>`**，脚本直接内联数据数组；
//! * `Ret` 严格区分静态文本与 DAX 表达式，防止把 `& __vjson &` 当字面量输出；
//! * 数值槽 `jnum(expr)` 把 BLANK 落成 `null`，文本槽 `jquote(expr)` 转义反斜杠/双引号；
//! * 脚本压成单行，无 `</`、无 `//`（SVG NS 用 `\u002f` 拼接），
//!   靠 `document.currentScript` 定位宿主。
//!
//! 本文件不修改也不依赖 `html_charts_full.rs` 的空壳骨架；只复用 `html_charts.rs`
//! 的主题变量/类名基础设施。CSS 用 Python 版对应组件块逐字内嵌（见 `pyport_css`）。

use serde_json::Value;

use crate::core::html_charts;

const DEFAULT_FMT: &str = "#,##0.##";

// ---------------------------------------------------------------------------
// 辅助：DAX 字面量 / 静态 vs 表达式 / 脚本
// ---------------------------------------------------------------------------

fn dax_lit(text: &str) -> String {
    if text.contains('\n') || text.contains('\r') {
        return format!(
            "\"{}\"",
            text.replace(['\n', '\r'], " ").replace('"', "\"\"")
        );
    }
    format!("\"{}\"", text.replace('"', "\"\""))
}

fn text_html(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn measure_ref(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    if s.is_empty() {
        return Err("度量值名称不能为空".to_string());
    }
    if (s.starts_with('[') && s.ends_with(']')) || (s.contains('[') && s.ends_with(']')) {
        Ok(s.to_string())
    } else {
        Ok(format!("[{}]", s))
    }
}

fn measure_label(raw: &str) -> String {
    let s = raw.trim();
    if let Some(pos) = s.rfind('[') {
        if s.ends_with(']') && pos + 1 < s.len() - 1 {
            return s[pos + 1..s.len() - 1].to_string();
        }
    }
    s.to_string()
}

fn col_parts(raw: &str) -> Result<(String, String), String> {
    let s = raw.trim();
    if let Some(pos) = s.rfind('[') {
        if s.ends_with(']') && pos > 0 {
            let col = s[pos + 1..s.len() - 1].trim();
            let mut table = s[..pos].trim();
            if table.len() >= 2 && table.starts_with('\'') && table.ends_with('\'') {
                table = table[1..table.len() - 1].trim();
            }
            if !table.is_empty() && !col.is_empty() {
                return Ok((table.to_string(), col.to_string()));
            }
        }
    }
    Err(format!("维度列必须写成 表[列] 或 '表'[列]，收到：{}", raw))
}

fn col_ref(raw: &str) -> Result<String, String> {
    let (t, c) = col_parts(raw)?;
    Ok(format!("'{}'[{}]", t, c))
}

fn is_desc(order: &str) -> bool {
    matches!(
        order.trim().to_lowercase().as_str(),
        "desc" | "descending" | "降序"
    )
}

fn resolve_theme(theme: &str) -> Result<String, String> {
    let raw = theme.trim();
    if raw.is_empty() {
        return Ok(html_charts::DEFAULT_THEME.to_string());
    }
    let keys = html_charts::theme_keys();
    let low = raw.to_lowercase();
    if keys.iter().any(|k| *k == low) {
        return Ok(low);
    }
    if let Some(k) = keys.iter().find(|k| html_charts::theme_label(k) == raw) {
        return Ok(k.clone());
    }
    Err(format!("未知主题：{}。可用主题：{}", raw, keys.join("、")))
}

fn is_simple_ident(s: &str) -> bool {
    let mut chars = s.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphabetic() || c == '_' => {}
        _ => return false,
    }
    chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

// ---------------------------------------------------------------------------
// DaxCat / Ret：静态文本与 DAX 表达式严格分离
// ---------------------------------------------------------------------------

#[derive(Clone)]
enum DaxCat {
    S(String),
    D(String),
}

fn s(text: impl Into<String>) -> DaxCat {
    DaxCat::S(text.into())
}
fn d(expr: impl Into<String>) -> DaxCat {
    DaxCat::D(expr.into())
}

fn cat(items: Vec<DaxCat>) -> String {
    let mut buf: Vec<(bool, String)> = Vec::new();
    for item in items {
        match item {
            DaxCat::S(t) => {
                if t.is_empty() {
                    continue;
                }
                if let Some((is_s, prev)) = buf.last_mut() {
                    if *is_s {
                        prev.push_str(&t);
                        continue;
                    }
                }
                buf.push((true, t));
            }
            DaxCat::D(e) => {
                if !e.is_empty() {
                    buf.push((false, e));
                }
            }
        }
    }
    let parts: Vec<String> = buf
        .iter()
        .map(|(is_s, v)| {
            if *is_s {
                dax_lit(v)
            } else if is_simple_ident(v) {
                v.clone()
            } else {
                format!("({})", v)
            }
        })
        .collect();
    match parts.len() {
        0 => "\"\"".to_string(),
        1 => parts[0].clone(),
        _ => parts.join(" & "),
    }
}

#[derive(Default)]
struct Ret {
    items: Vec<(char, String)>,
}

impl Ret {
    fn new() -> Self {
        Self::default()
    }
    fn s(&mut self, text: impl Into<String>) -> &mut Self {
        let t = text.into();
        if t.is_empty() {
            return self;
        }
        if let Some((kind, prev)) = self.items.last_mut() {
            if *kind == 's' {
                prev.push_str(&t);
                return self;
            }
        }
        self.items.push(('s', t));
        self
    }
    fn d(&mut self, e: impl Into<String>) -> &mut Self {
        self.items.push(('d', e.into()));
        self
    }
    fn raw(&mut self, e: impl Into<String>) -> &mut Self {
        self.items.push(('r', e.into()));
        self
    }
    fn dax(&self) -> String {
        let parts: Vec<String> = self
            .items
            .iter()
            .map(|(kind, val)| match kind {
                's' => dax_lit(val),
                'r' => val.clone(),
                _ => {
                    if is_simple_ident(val) {
                        val.clone()
                    } else {
                        format!("({})", val)
                    }
                }
            })
            .collect();
        match parts.len() {
            0 => "\"\"".to_string(),
            _ => parts.join("\n    & "),
        }
    }
}

fn dax(vars: &[(String, String)], ret: &str) -> String {
    if vars.is_empty() {
        return ret.to_string();
    }
    let mut lines: Vec<String> = vars
        .iter()
        .map(|(name, e)| format!("VAR {} =\n    {}", name, e))
        .collect();
    lines.push(format!("RETURN\n    {}", ret));
    lines.join("\n")
}

fn script(body: &str) -> String {
    let one = body.split_whitespace().collect::<Vec<_>>().join(" ");
    debug_assert!(!one.contains("</") && !one.contains("//"));
    format!("<script>{}</script>", one)
}

/// 把 DAX 文本表达式包成 JSON 合法字符串（先反斜杠、再双引号）。
fn jquote(e: &str) -> String {
    format!(
        "\"\"\"\" & SUBSTITUTE ( SUBSTITUTE ( {}, \"\\\", \"\\\\\" ), \"\"\"\", \"\\\"\"\" ) & \"\"\"\"",
        e
    )
}

/// 数值槽：裸数字，BLANK → null（避免 `[,,]` 毁掉整张表）。
fn jnum(e: &str) -> String {
    format!("IF ( ISBLANK ( {} ), \"null\", {} )", e, e)
}

/// DAX FORMAT 的 `#,##0.##` 可选小数在整数上产 `31,190.` 尾点；这里用
/// 内联 VAR 截掉（与 pyport_static::trim_dot 同一实现，模块间不共享私有
/// 帮助函数，改动时三处要同步）。给 `fmt_num` 用。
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

fn esc_dax(e: &str) -> String {
    format!(
        "SUBSTITUTE ( SUBSTITUTE ( SUBSTITUTE ( SUBSTITUTE ( {}, \"&\", \"&amp;\" ), \"<\", \"&lt;\" ), \">\", \"&gt;\" ), \"\"\"\", \"&quot;\" )",
        e
    )
}

fn empty_html(text: &str) -> String {
    format!("<div class='hc-empty'>{}</div>", text_html(text))
}

fn prelude(ret: &mut Ret, vars: &mut Vec<(String, String)>, css: &str, theme_measure: &str) {
    let tm = theme_measure.trim();
    if !tm.is_empty() {
        vars.push((
            "__theme".to_string(),
            measure_ref(tm).unwrap_or_else(|_| format!("[{}]", tm)),
        ));
        ret.raw("__theme");
    } else if !css.is_empty() {
        ret.raw(dax_lit(css));
    }
}

fn head_parts(title: &str, eyebrow: &str) -> (String, String) {
    if title.is_empty() && eyebrow.is_empty() {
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
    o.push_str("</div>");
    (o, "</div>".to_string())
}

fn req_str(args: &Value, key: &str, zh: &str) -> Result<String, String> {
    arg_of(args, key)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("缺少必需参数：{}（{}）", key, zh))
}

/// 工具 schema 用 snake_case（`max_points`），历史 Rust 版用 camelCase（`maxPoints`）。
/// 先取原键，再尝试 snake_case / camelCase 两种写法，兼容不同调用方。
fn arg_of<'a>(args: &'a Value, key: &str) -> Option<&'a Value> {
    if let Some(v) = args.get(key) {
        return Some(v);
    }
    let snake: String = key
        .chars()
        .enumerate()
        .flat_map(|(i, c)| {
            if c.is_ascii_uppercase() {
                let mut v = vec!['_', c.to_ascii_lowercase()];
                if i == 0 {
                    v.remove(0);
                }
                v
            } else {
                vec![c]
            }
        })
        .collect();
    if snake != key {
        if let Some(v) = args.get(&snake) {
            return Some(v);
        }
    }
    // snake_case → camelCase（如 `max_points` → `maxPoints`）
    if key.contains('_') {
        let mut camel = String::new();
        let mut up = false;
        for c in key.chars() {
            if c == '_' {
                up = true;
            } else if up {
                camel.extend(c.to_uppercase());
                up = false;
            } else {
                camel.push(c);
            }
        }
        if camel != key {
            return args.get(&camel);
        }
    }
    None
}

fn opt_str(args: &Value, key: &str, default: &str) -> String {
    arg_of(args, key)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default.to_string())
}

fn opt_bool(args: &Value, key: &str, default: bool) -> bool {
    arg_of(args, key)
        .and_then(|v| v.as_bool())
        .unwrap_or(default)
}

fn opt_usize(args: &Value, key: &str, default: usize) -> usize {
    arg_of(args, key)
        .and_then(|v| v.as_u64())
        .map(|n| n as usize)
        .unwrap_or(default)
}

fn fmt_for(override_fmt: &str) -> String {
    let f = override_fmt.trim();
    if f.is_empty() {
        DEFAULT_FMT.to_string()
    } else {
        f.to_string()
    }
}

// ---------------------------------------------------------------------------
// 样式：Python BLOCKS 四个组件逐字内嵌（Rust 版 BLOCK_CSS 类名不同，不可复用）。
// ---------------------------------------------------------------------------

mod pyport_css {
    pub const BASE: &str = concat!(
    ".hc{font-family:system-ui,-apple-system,'Segoe UI',Roboto,'Microsoft YaHei','PingFang SC','Hiragino Sans GB',sans-serif;color:var(--ink);font-size:13p",
    "x;line-height:1.45;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;box-sizing:border-box;animation:hcIn .4s cubic-bezier(.16,1,.3",
    ",1) both}.hc *,.hc *::before,.hc *::after{box-sizing:border-box}@keyframes hcIn{from{opacity:0;transform:translateY(4px);filter:blur(2px)}to{opacity:1",
    ";transform:none;filter:blur(0)}}@keyframes hcRise{from{opacity:0;transform:translateY(12px);filter:blur(5px)}to{opacity:1;transform:none;filter:blur(0",
    ")}}@keyframes hcPop{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:scale(1)}}@keyframes hcFade{from{opacity:0}to{opacity:1}}.hc-head{displa",
    "y:flex;align-items:flex-end;justify-content:space-between;gap:14px;margin:0 0 13px}.hc-head__t{min-width:0}.hc-head__eyebrow{font-size:10px;letter-spa",
    "cing:.11em;text-transform:uppercase;color:var(--ink-3);margin:0 0 4px}.hc-head__title{font-size:13.5px;font-weight:600;letter-spacing:-.005em;color:va",
    "r(--ink)}.hc-head__note{font-size:11px;color:var(--ink-3);margin-top:3px;line-height:1.35}.hc-note{font-size:11px;color:var(--ink-3);margin-top:9px;li",
    "ne-height:1.4}.hc-empty{padding:20px 14px;border:1px dashed var(--rule);border-radius:6px;background:var(--wash);text-align:center;font-size:12px;colo",
    "r:var(--ink-3)}",
);

    pub const TREND: &str = concat!(
    ".hc-tr{position:relative;display:flex;flex-direction:column;height:var(--hc-tr-h,300px);--hc-up:var(--good);--hc-dn:var(--bad)}.hc-tr--flip{--hc-up:va",
    "r(--bad);--hc-dn:var(--good)}.hc-tr__pk{position:absolute;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none}.hc-tr__pk--up{backgroun",
    "d:var(--hc-up)}.hc-tr__pk--dn{background:var(--hc-dn)}.hc-tr__pk--in{background:var(--ink-2)}.hc-tr__pk--mu{background:var(--ink-3)}.hc-tr__pk--ac{bac",
    "kground:var(--accent)}.hc-tr__hdr{display:flex;justify-content:space-between;align-items:flex-start;gap:14px}.hc-tr__lead{min-width:0}.hc-tr__badge{di",
    "splay:inline-flex;align-items:center;gap:5px;background:var(--accent-soft);padding:3px 10px;border-radius:999px;margin-bottom:5px}.hc-tr__badge svg{wi",
    "dth:10px;height:10px;display:block;color:var(--accent)}.hc-tr__badge span{font-size:9px;font-weight:600;letter-spacing:.18em;color:var(--accent)}.hc-t",
    "r__t{font-size:16px;font-weight:500;letter-spacing:-.01em;color:var(--ink)}.hc-tr__st{font-size:11px;color:var(--ink-2);margin-top:2px}.hc-tr__drow{di",
    "splay:flex;align-items:center;gap:6px;margin-top:9px;flex-wrap:wrap}.hc-tr__pill{display:inline-flex;align-items:center;gap:3px;padding:3px 8px;border",
    "-radius:20px;background:var(--wash)}.hc-tr__pill svg{width:10px;height:10px;display:block}.hc-tr__pill b{font-size:12px;font-weight:600}.hc-tr__pill--",
    "up svg,.hc-tr__pill--up b{color:var(--hc-up)}.hc-tr__pill--dn svg,.hc-tr__pill--dn b{color:var(--hc-dn)}.hc-tr__from{font-size:11px;color:var(--ink-3)",
    "}.hc-tr__arw{width:12px;height:10px;display:block;color:var(--ink-3)}.hc-tr__to{font-size:11px;font-weight:500;color:var(--ink-2)}.hc-tr__rng{font-siz",
    "e:10px;color:var(--ink-3)}.hc-tr__lg{flex:0 0 auto;display:flex;flex-direction:column;align-items:flex-end;gap:4px;margin-top:2px}.hc-tr__lgh{display:",
    "flex;align-items:center;gap:4px}.hc-tr__chev{width:9px;height:9px;display:block;color:var(--ink-3)}.hc-tr__lgh span{font-size:8px;font-weight:500;lett",
    "er-spacing:.15em;text-transform:uppercase;color:var(--ink-3)}.hc-tr__lgs{display:flex;align-items:center;gap:8px;margin-top:52px}.hc-tr__lgi{display:i",
    "nline-flex;align-items:center;gap:3px}.hc-tr__lgb{display:inline-block;width:2px;height:8px;border-radius:1px}.hc-tr__lgb--up{background:var(--hc-up)}",
    ".hc-tr__lgb--dn{background:var(--hc-dn)}.hc-tr__lgi u{text-decoration:none;font-size:7px;font-weight:500;letter-spacing:.05em;color:var(--ink)}.hc-tr_",
    "_cv{position:relative;flex:1 1 auto;min-height:0;margin-top:2px}.hc-tr__cv>svg{display:block;width:100%;height:100%;overflow:visible}.hc-tr__grid{stro",
    "ke:var(--grid);stroke-width:.5}.hc-tr__zero{stroke-dasharray:4 3;stroke-opacity:.35}.hc-tr__zl{font-size:8px;text-anchor:end;fill-opacity:.5}.hc-tr__l",
    "n{fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;animation:hcTrDraw 1s ease both}@keyframes hcTrDraw{from{stroke-dasharray:2000;s",
    "troke-dashoffset:2000}to{stroke-dasharray:2000;stroke-dashoffset:0}}.hc-tr__ar{animation:hcTrFade .4s ease .6s both}@keyframes hcTrFade{from{opacity:0",
    "}to{opacity:1}}.hc-tr__yr{font-size:12px;text-anchor:middle;fill:var(--ink-3)}.hc-tr__yr--hi{fill:var(--ink-2);font-weight:500}.hc-tr__vt{font-size:10",
    "px;text-anchor:middle;fill:var(--ink-3)}.hc-tr__yd{stroke-width:1;stroke-opacity:.2;stroke-linecap:round;stroke-dasharray:3 2}.hc-tr__yl{font-size:7px",
    ";font-weight:600;text-anchor:middle;fill-opacity:.75}.hc-tr__co{animation:hcTrFade .3s ease .7s both}.hc-tr__covl{fill:none;stroke-width:.8;stroke-das",
    "harray:2 2;stroke-opacity:.3}.hc-tr__colbl{font-size:7px;font-weight:500;letter-spacing:.15em;text-anchor:middle;fill-opacity:.6}.hc-tr__copill{fill-o",
    "pacity:.12;stroke-width:.8;stroke-opacity:.25}.hc-tr__cov{font-size:10.5px;font-weight:600;text-anchor:middle}.hc-tr__coring{fill:none;stroke-width:1.",
    "5;animation:hcTrPulse 2s ease-in-out 1s infinite}@keyframes hcTrPulse{0%,100%{opacity:.3;r:7}50%{opacity:.6;r:10}}.hc-tr__hd{opacity:0;transition:opac",
    "ity .15s ease}.hc-tr__hd--on{opacity:1}.hc-tr__hz{fill:transparent;cursor:pointer}.hc-tr__tip{position:absolute;left:0;top:0;pointer-events:none;opaci",
    "ty:0;transition:opacity .15s ease;max-width:190px;padding:8px 12px;border-radius:10px;background-color:rgba(255,255,255,.97);border:1px solid rgba(20,",
    "24,33,.08);box-shadow:0 6px 18px rgba(20,24,33,.16)}.hc-tr__tv{font-size:12px;font-weight:600;color:#1A1F2B}.hc-tr__tv u{text-decoration:none;margin-l",
    "eft:3px;font-size:9px;font-weight:400;color:#6B7688}.hc-tr__tr{display:flex;align-items:center;gap:4px;margin-top:3px}.hc-tr__ta{width:10px;height:10p",
    "x;display:block}.hc-tr__tn{font-size:10px;font-weight:600}.hc-tr__tp{font-size:9px;font-weight:400;color:#6B7688}.hc-tr__tb{display:inline-block;margi",
    "n-top:4px;padding:2px 5px;border-radius:3px;font-size:7px;font-weight:600;letter-spacing:.1em}",
);

    pub const WAFFLE_BOARD: &str = concat!(
    ".hc-wb{position:relative}.hc-wb__hdr{display:flex;align-items:flex-start;justify-content:space-between;gap:14px}.hc-wb__lead{min-width:0}.hc-wb__eb{di",
    "splay:inline-flex;align-items:center;gap:5px;background-color:var(--accent-soft);padding:3px 10px;border-radius:999px;margin-bottom:5px;font-size:9px;",
    "font-weight:600;letter-spacing:.18em;text-transform:uppercase;color:var(--accent)}.hc-wb__ttl{font-size:16px;font-weight:500;letter-spacing:-.01em;col",
    "or:var(--ink)}.hc-wb__st{font-size:11px;color:var(--ink-2);margin-top:3px}.hc-wb__cv{position:relative;margin-top:12px}.hc-wb__p{display:flex;align-it",
    "ems:stretch;gap:2px;opacity:0;pointer-events:none}.hc-wb__p.is-on{opacity:1;pointer-events:auto;animation:hcWbPg .5s cubic-bezier(.16,1,.3,1) both}.hc",
    "-wb__p+.hc-wb__p{position:absolute;left:0;top:0;right:0;bottom:0}@keyframes hcWbPg{from{opacity:0;transform:translateY(3px)}to{opacity:1;transform:non",
    "e}}.hc-wb__c{flex:1 1 0;min-width:0;position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;padding:8px",
    " 4px;border-radius:12px;transition:background-color .3s ease,transform .3s ease}.hc-wb__c:hover{background-color:var(--wash);transform:translateY(-2px",
    ")}.hc-wb__div{flex:0 0 1px;align-self:stretch;margin:16px 0;background-color:var(--grid)}.hc-wb__lb{display:flex;align-items:baseline;gap:6px;justify-",
    "content:center;max-width:100%;min-width:0}.hc-wb__rk{font-size:12px;font-weight:600;letter-spacing:.03em;color:var(--accent);white-space:nowrap}.hc-wb",
    "__nm{font-family:Georgia,'Times New Roman','STSong','SimSun',serif;font-size:20px;font-weight:700;font-style:normal;color:var(--ink);line-height:1.1;o",
    "verflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}.hc-wb__g{position:relative;display:grid;grid-template-columns:repeat(10,9px);gap",
    ":3px}.hc-wb__d{display:block;width:9px;height:9px;border-radius:50%;background-color:var(--grid)}.hc-wb__d--ac{background-color:var(--accent)}.hc-wb__",
    "d--up{background-color:var(--good)}.hc-wb__d--dn{background-color:var(--bad)}.hc-wb__d--ac,.hc-wb__d--up,.hc-wb__d--dn{animation:hcWbDot .3s ease both",
    "}@keyframes hcWbDot{from{opacity:0;transform:scale(.45)}to{opacity:1;transform:none}}.hc-wb__av{position:absolute;left:-2px;right:-2px;height:1.5px;z-",
    "index:5;background-color:var(--ink-3);opacity:.55;pointer-events:none}.hc-wb__pc{font-size:30px;font-weight:300;letter-spacing:-.02em;line-height:1;co",
    "lor:var(--ink)}.hc-wb__pc--up{color:var(--good)}.hc-wb__pc--dn{color:var(--bad)}.hc-wb__vl{font-size:11px;color:var(--ink-2);text-align:center;max-wid",
    "th:100%}.hc-wb__vl b{font-weight:600;color:var(--ink)}.hc-wb__ov{position:absolute;left:0;top:0;right:0;bottom:0;z-index:10;display:flex;flex-directio",
    "n:column;align-items:center;justify-content:center;gap:5px;padding:14px;border-radius:12px;text-align:center;background-color:var(--accent);color:#FFF",
    "FFF;opacity:0;pointer-events:none;transition:opacity .3s cubic-bezier(.16,1,.3,1)}.hc-wb__ov--up{background-color:var(--good)}.hc-wb__ov--dn{backgroun",
    "d-color:var(--bad)}.hc-wb__c:hover .hc-wb__ov,.hc-wb__c:focus-within .hc-wb__ov{opacity:1;pointer-events:auto}.hc-wb__ovr{font-size:10px;font-weight:6",
    "00;letter-spacing:.18em;text-transform:uppercase;opacity:.85}.hc-wb__ovn{font-family:Georgia,'Times New Roman','STSong','SimSun',serif;font-size:22px;",
    "font-weight:700;font-style:normal;line-height:1.1;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hc-wb__ovp{font-size:36px;",
    "font-weight:300;letter-spacing:-.02em;line-height:1}.hc-wb__ovv{font-size:12px;font-weight:300;opacity:.88}.hc-wb__ovb{display:block;width:60px;height",
    ":2px;border-radius:999px;margin-top:4px;background-color:rgba(255,255,255,.28);overflow:hidden}.hc-wb__ovbi{display:block;height:100%;border-radius:99",
    "9px;background-color:rgba(255,255,255,.72);width:var(--w,0)}.hc-wb__pg{display:flex;justify-content:center;gap:6px;padding:10px 0 2px}.hc-wb__pgd{widt",
    "h:6px;height:6px;padding:0;border:0;border-radius:50%;cursor:pointer;background-color:var(--grid);appearance:none;transition:width .3s cubic-bezier(.1",
    "6,1,.3,1),background-color .3s ease}.hc-wb__pgd:hover{background-color:var(--ink-3)}.hc-wb__pgd.is-on{width:18px;border-radius:3px;background-color:va",
    "r(--accent)}.hc-wb__cap{margin-top:9px;padding-top:7px;border-top:1px solid var(--rule);font-size:10.5px;color:var(--ink-3)}.hc-wb__tw{display:flex;fl",
    "ex-direction:column;margin-top:12px}.hc-wb__tb{width:100%;border-collapse:separate;border-spacing:0;table-layout:fixed}.hc-wb__tb th{font-size:8.5px;f",
    "ont-weight:600;letter-spacing:.14em;text-transform:uppercase;color:var(--ink-3);text-align:right;padding:0 6px 7px;border-bottom:1px solid var(--rule)",
    "}.hc-wb__tb th:first-child{width:30px;text-align:center;padding-left:0}.hc-wb__tb th:nth-child(2){text-align:left}.hc-wb__tb th:last-child{width:78px;",
    "text-align:center;padding-right:0}.hc-wb__tpg{position:relative}.hc-wb__tp{opacity:0;pointer-events:none}.hc-wb__tp.is-on{opacity:1;pointer-events:aut",
    "o;animation:hcWbPg .45s cubic-bezier(.16,1,.3,1) both}.hc-wb__tp+.hc-wb__tp{position:absolute;left:0;top:0;right:0;bottom:0}.hc-wb__tb td{font-size:11",
    ".5px;color:var(--ink);text-align:right;padding:6px 6px;border-bottom:1px solid var(--grid);white-space:nowrap;font-variant-numeric:tabular-nums}.hc-wb",
    "__tb td:first-child{text-align:center;padding-left:0;font-size:10px;font-weight:600;color:var(--ink-3)}.hc-wb__tb td:nth-child(2){text-align:left;font",
    "-size:12px;font-weight:500;overflow:hidden;text-overflow:ellipsis}.hc-wb__tb td:last-child{text-align:center;padding-right:0}.hc-wb__tb tbody tr:last-",
    "child td{border-bottom:0}.hc-wb__tb tbody tr:hover td{background-color:var(--wash)}.hc-wb__tr--top td{background-color:var(--accent-soft)}.hc-wb__tr--",
    "top td:nth-child(2){font-weight:600;color:var(--accent)}.hc-wb__mt{display:inline-flex;gap:2px}.hc-wb__md{display:block;width:6px;height:6px;border-ra",
    "dius:50%;background-color:var(--grid)}.hc-wb__md--on{background-color:var(--accent)}",
);

    pub const FLIP: &str = concat!(
    ".hc-flip{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(184px,1fr))}.hc-flip__c{position:relative;perspective:900px;border-radius:",
    "10px;cursor:pointer;outline:none;animation:hcIn .34s cubic-bezier(.16,1,.3,1) both}.hc-flip__i{display:grid;transform-style:preserve-3d;transition:tra",
    "nsform .55s cubic-bezier(.16,1,.3,1)}.hc-flip__c:hover .hc-flip__i,.hc-flip__c:focus-visible .hc-flip__i,.hc-flip--on .hc-flip__i{transform:rotateY(18",
    "0deg)}.hc-flip__f,.hc-flip__b{grid-area:1/1;box-sizing:border-box;min-height:104px;padding:11px 13px;border-radius:10px;backface-visibility:hidden;-we",
    "bkit-backface-visibility:hidden}.hc-flip__f{background-color:var(--wash);border:1px solid var(--rule);background-image:linear-gradient(135deg,rgba(255",
    ",255,255,.46),rgba(255,255,255,0) 62%)}.hc-flip__b{transform:rotateY(180deg) translateZ(1px);background-color:var(--wash);border:1px solid var(--accen",
    "t-soft)}.hc-flip__k{font-size:10px;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);font-weight:600;margin-bottom:7px}.hc-flip__v{font",
    "-size:23px;font-weight:600;letter-spacing:-.02em;color:var(--accent);line-height:1.12;font-variant-numeric:tabular-nums}.hc-flip__d{font-size:11px;col",
    "or:var(--ink-2);margin-top:3px;font-variant-numeric:tabular-nums}.hc-flip__hint{font-size:10px;letter-spacing:.06em;color:var(--ink-3);margin-top:9px}",
    ".hc-flip__bt{font-size:10px;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);font-weight:600;margin-bottom:6px}.hc-flip__r{display:gri",
    "d;grid-template-columns:1fr auto;gap:10px;align-items:baseline;font-size:11px;padding:2px 0}.hc-flip__r b{font-weight:500;color:var(--ink-2);overflow:",
    "hidden;text-overflow:ellipsis;white-space:nowrap}.hc-flip__r u{text-decoration:none;color:var(--ink);font-variant-numeric:tabular-nums}.hc-flip__more{",
    "margin-top:6px;padding-top:5px;border-top:1px solid var(--grid);font-size:10px;color:var(--ink-3)}",
);

    pub const EXPLORER: &str = concat!(
    ".hc-exp{position:relative;display:flex;flex-direction:column;background:var(--wash);border-radius:10px;overflow:hidden;--bad:#C62828;--warn:#E6A23C}.h",
    "c-exp__hdr{padding:14px 18px 10px;flex-shrink:0;display:flex;justify-content:space-between;align-items:flex-start;gap:10px}.hc-exp__hdr-left{display:f",
    "lex;flex-direction:column;gap:2px;min-width:0}.hc-exp__badge{display:inline-flex;align-items:center;gap:5px;background:var(--accent-soft);padding:3px ",
    "10px;border-radius:999px;margin-bottom:4px;width:fit-content}.hc-exp__badge span{font-size:9px;font-weight:600;letter-spacing:2px;color:var(--accent)}",
    ".hc-exp__h1{font-size:15px;font-weight:600;color:var(--ink)}.hc-exp__h-sub{font-size:11px;font-weight:300;color:var(--ink-3)}.hc-exp__lgd{display:flex",
    ";align-items:center;gap:8px;margin-top:4px;flex-wrap:wrap}.hc-exp__lgd-lbl{font-size:8px;font-weight:500;color:var(--ink-3);letter-spacing:.5px}.hc-ex",
    "p__lgd-bar{width:48px;height:6px;border-radius:3px;background:linear-gradient(90deg,var(--wash),var(--accent))}.hc-exp__lgd-pos{width:6px;height:6px;b",
    "order-radius:50%;background:var(--good)}.hc-exp__lgd-neg{width:6px;height:6px;border-radius:50%;background:var(--bad)}.hc-exp__yr{font-size:10px;font-",
    "weight:500;color:var(--ink-3);letter-spacing:1.5px;background:var(--wash);padding:4px 10px;border-radius:6px;flex-shrink:0}.hc-exp__tb{display:flex;al",
    "ign-items:center;gap:6px;padding:0 18px 8px;flex-shrink:0;flex-wrap:wrap}.hc-exp__tb-label{font-size:7.5px;font-weight:600;letter-spacing:1.5px;text-t",
    "ransform:uppercase;color:var(--ink-3)}.hc-exp__sep{width:1px;height:16px;background:var(--rule);flex-shrink:0}.hc-exp__s-wrap{position:relative;displa",
    "y:flex;align-items:center}.hc-exp__search{border:1px solid var(--rule);border-radius:6px;padding:4px 8px 4px 24px;font-family:inherit;font-size:10px;c",
    "olor:var(--ink);outline:none;width:120px;transition:border .2s}.hc-exp__search:focus{border-color:var(--accent)}.hc-exp__search::placeholder{color:var",
    "(--ink-3)}.hc-exp__pg{display:flex;gap:3px}.hc-exp__p{font-size:7.5px;font-weight:500;letter-spacing:.8px;padding:3px 7px;border-radius:5px;border:1px",
    " solid var(--rule);cursor:pointer;transition:all .15s;color:var(--ink-3);background:transparent;text-transform:uppercase}.hc-exp__p.on{background:var(",
    "--ink);color:#fff;border-color:var(--ink)}.hc-exp__p:hover:not(.on){background:var(--wash)}.hc-exp__d{font-size:8px;font-weight:500;letter-spacing:.3p",
    "x;padding:3px 8px;border-radius:5px;border:none;cursor:pointer;transition:all .15s;color:var(--ink-2);background:var(--wash)}.hc-exp__d.on{background:",
    "var(--accent);color:#fff}.hc-exp__tbl-wrap{flex:1;overflow-y:auto;padding:0 18px 8px;scrollbar-width:thin;scrollbar-color:var(--rule) transparent}.hc-",
    "exp__tbl-wrap::-webkit-scrollbar{width:4px}.hc-exp__tbl-wrap::-webkit-scrollbar-thumb{background:var(--rule);border-radius:4px}.hc-exp table{width:100",
    "%;border-collapse:separate;border-spacing:3px 2px;table-layout:fixed}.hc-exp thead th{font-size:8px;font-weight:500;letter-spacing:1.5px;text-transfor",
    "m:uppercase;color:var(--ink-3);padding:7px 6px;text-align:right;position:sticky;top:0;background:var(--wash);z-index:2;cursor:default}.hc-exp thead th",
    ":nth-child(1){text-align:center;width:28px}.hc-exp thead th:nth-child(2){text-align:left}.hc-exp thead th.so{cursor:pointer;transition:color .15s}.hc-",
    "exp thead th.so:hover{color:var(--accent)}.hc-exp thead th.sa{color:var(--accent)}.hc-exp__cr{cursor:pointer}.hc-exp__cr:hover td{filter:brightness(.9",
    "5)}.hc-exp__cr td{padding:7px 6px;font-weight:600;font-size:11px;color:var(--ink);border-radius:4px;background:var(--wash);transition:filter .15s}.hc-",
    "exp__cr td:first-child{text-align:center;color:var(--accent);background:transparent}.hc-exp__cr td:nth-child(2){font-weight:700;font-size:12px}.hc-exp",
    "__ch{transition:transform .25s;display:inline-block;font-size:9px}.hc-exp__ch.o{transform:rotate(90deg)}.hc-exp__rw td{padding:7px 6px;color:var(--ink",
    ");font-size:10.5px;font-weight:400;border-radius:4px;transition:filter .15s}.hc-exp__rw td:first-child{text-align:center;color:var(--ink-3);font-size:",
    "9px;font-weight:500;background:transparent}.hc-exp__rw td:nth-child(2){padding-left:20px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-",
    "space:nowrap;background:transparent}.hc-exp__rw td:nth-child(n+3){text-align:right;font-variant-numeric:tabular-nums}.hc-exp__heat{position:absolute;i",
    "nset:0;border-radius:4px;background-color:var(--accent)}.hc-exp__bal{position:absolute;inset:0;border-radius:4px}.hc-exp__rag{display:inline-block;wid",
    "th:8px;height:8px;border-radius:50%;margin-right:4px;vertical-align:middle}.hc-exp__st-label{font-size:10px;font-weight:500;vertical-align:middle}.hc-",
    "exp__sw{display:flex;align-items:center;gap:5px;justify-content:flex-end}.hc-exp__sb{width:36px;height:3px;border-radius:2px;background:var(--rule);ov",
    "erflow:hidden;flex-shrink:0}.hc-exp__sf{height:100%;border-radius:2px;background:var(--accent)}.hc-exp__ft{padding:10px 18px 14px;flex-shrink:0;displa",
    "y:flex;justify-content:space-between;align-items:center;border-top:1px solid var(--rule)}.hc-exp__ft-l{font-size:9px;color:var(--ink-3)}.hc-exp__ft-r{",
    "display:flex;gap:5px}.hc-exp__fb{font-size:8px;font-weight:500;letter-spacing:.8px;color:var(--ink-2);background:var(--wash);padding:3px 8px;border-ra",
    "dius:5px;border:none;cursor:pointer;transition:all .15s}.hc-exp__fb:hover{background:var(--rule)}.hc-exp__fb.on{background:var(--ink);color:#fff}.hc-e",
    "xp__nr{text-align:center;padding:40px;color:var(--ink-3);font-size:11px}",
);
}

/// 自包含 `<style>`：主题变量 + Python 组件 CSS。
fn style_html(theme: &str, blocks: &[&str]) -> String {
    let cls = html_charts::theme_class(theme);
    let mut body = pyport_css::BASE.to_string();
    for b in blocks {
        let css = match *b {
            "trend" => Some(pyport_css::TREND),
            "waffle_board" => Some(pyport_css::WAFFLE_BOARD),
            "flip" => Some(pyport_css::FLIP),
            "explorer" => Some(pyport_css::EXPLORER),
            _ => None,
        };
        if let Some(c) = css {
            body.push_str(c);
        }
    }
    format!(
        "<style>/*hc-theme:{}*/.{}{{{}}}{}</style>",
        theme,
        cls,
        html_charts::theme_vars(theme),
        body
    )
}

fn style_for(theme: &str, theme_measure: &str, blocks: &[&str]) -> (String, String) {
    if theme_measure.trim().is_empty() {
        (style_html(theme, blocks), String::new())
    } else {
        (String::new(), theme_measure.trim().to_string())
    }
}

// ---------------------------------------------------------------------------
// 内联脚本（Python 源码逐字移植，压成单行）
// ---------------------------------------------------------------------------
const TREND_JS_HEAD: &str = concat!(
    "(function(){var S=document.currentScript;if(!S||!S.parentNode){return}var el=S.parentNode.querySelector('.hc-tr');if(!el){return}var V=",
);

const TREND_JS_MID_L: &str = concat!(";var L=",);

const TREND_JS_MID_T: &str = concat!(";var T=",);

const WB_SCRIPT: &str = concat!(
    "(function(){var H=document.currentScript&&document.currentScript.parentNode;if(!H){return}var s=H.querySelectorAll('.hc-wb__p'),d=H.querySelectorAll('.hc-wb__pgd'),n=s.length,i=0;if(n<2)return;function go(j){s[i].classList.remove('is-on');if(d[i])d[i].classList.re",
    "move('is-on');i=j;s[i].classList.add('is-on');if(d[i])d[i].classList.add('is-on');var on=s[i].querySelectorAll('.hc-wb__d--ac,.hc-wb__d--up,.hc-wb__d--dn');on.forEach(function(e){e.style.animation='no",
    "ne';void e.offsetWidth;e.style.animation='';});}var t=setInterval(function(){go((i+1)%n)},5000);})();",
);

const EXPLORER_JS: &str = concat!(
    "(function(){var H=document.currentScript&&document.currentScript.parentNode;if(!H){return}var Q=function(id){return H.querySelector('[data-hc-id=\"'+id+'\"]')};var D=DATA||[];var LAB=LABELS||[];var NB=Q('body');var NM=D.length?D[0].v.length:LAB.length;var HASB=D.some(function(r){return r.b!=null});var HASD=D.some(functi",
    "on(r){return r.d!=null});var HASSUB=D.some(function(r){return r.c&&r.c.length});var heat=true,curDim=HASSUB?'ax':'flat',curFlt='all',sortCol=0,sortDir=-1,q='';var colOn=[];for(var i=0;i<NM;i++){colOn.",
    "push(true);}var op={};D.forEach(function(r,i){r._i=i;});function el(t,c,x){var e=document.createElement(t);if(c){e.className=c;}if(x!=null){e.textContent=x;}return e;}function allRows(){var a=[];D.for",
    "Each(function(r){a.push(r);if(r.c){r.c.forEach(function(x){a.push(x);});}});return a;}function colMax(k){var m=0;allRows().forEach(function(r){if(r.v[k]!=null){var a=Math.abs(r.v[k]);if(a>m){m=a;}}});",
    "return m||1;}function bounds(k){var mn=1e18,mx=0;allRows().forEach(function(r){var v=Math.abs(r.v[k]);if(v>0){var l=Math.log(v+1);if(l>mx){mx=l;}if(l<mn){mn=l;}}});if(mn>mx){mn=0;}return {mn:mn,mx:mx}",
    ";}function heatSet(h,k,v){if(!v||v<=0){h.style.opacity='0';return;}var b=bounds(k);var l=Math.log(Math.abs(v)+1);var n=b.mx>b.mn?(l-b.mn)/(b.mx-b.mn):0;h.style.opacity=(0.05+0.5*n).toFixed(3);}functio",
    "n rag(r){var yoy=HASD?((r.d||0)*100):0;var bal=HASB?(r.b||0):0;if((HASD&&yoy<-10)||(HASB&&bal<0)){return{c:'var(--bad)',t:'At Risk'};}if(HASD&&yoy<0){return{c:'var(--warn)',t:'Watch'};}return{c:'var(-",
    "-good)',t:'Healthy'};}function sv(r){return r.v[sortCol]||0;}function vcell(v,t,k){var d=el('div');d.style.position='relative';d.style.padding='7px 6px';if(heat){var h=el('div','hc-exp__heat');heatSet",
    "(h,k,v);d.appendChild(h);}var w=el('div');w.style.position='relative';w.style.zIndex='1';w.appendChild(el('span',null,t));var bar=el('span','hc-exp__sb');var f=el('span','hc-exp__sf');f.style.width=Ma",
    "th.min(100,Math.abs(v)/colMax(k)*100).toFixed(1)+'%';bar.appendChild(f);w.appendChild(bar);d.appendChild(w);var td=el('td');td.appendChild(d);return td;}function bcell(v){var d=el('div');d.style.posit",
    "ion='relative';d.style.padding='7px 6px';var h=el('div','hc-exp__bal');h.style.background=v>=0?'var(--good)':'var(--bad)';h.style.opacity='0.13';d.appendChild(h);var w=el('div');w.style.position='rela",
    "tive';w.style.zIndex='1';var s=el('span',null,(v>=0?'+':'')+Math.round(v).toLocaleString());s.style.color=v>=0?'var(--good)':'var(--bad)';w.appendChild(s);d.appendChild(w);var td=el('td');td.appendChi",
    "ld(d);return td;}function scell(p){var d=el('div');d.style.padding='7px 6px';var sw=el('div','hc-exp__sw');sw.appendChild(el('span',null,p.toFixed(1)+'%'));var b=el('span','hc-exp__sb');var f=el('span",
    "','hc-exp__sf');f.style.width=Math.min(100,p).toFixed(1)+'%';b.appendChild(f);sw.appendChild(b);d.appendChild(sw);var td=el('td');td.appendChild(d);return td;}function stcell(r){var g=rag(r);var d=el(",
    "'div');d.style.padding='7px 6px';var dot=el('span','hc-exp__rag');dot.style.background=g.c;d.appendChild(dot);var lb=el('span','hc-exp__st-label',g.t);lb.style.color=g.c;d.appendChild(lb);var td=el('t",
    "d');td.appendChild(d);return td;}function mrow(r,isChild){var tr=el('tr',isChild?'hc-exp__rw':'hc-exp__cr');if(!isChild){tr.setAttribute('data-idx',r._i);}var td0=el('td');if(!isChild&&r.c&&r.c.length",
    "){var ch=el('span','hc-exp__ch'+(op[r.k]?' o':''));ch.textContent=op[r.k]?'▾':'▸';td0.appendChild(ch);}tr.appendChild(td0);tr.appendChild(el('td',null,r.k));for(var k=0;k<NM;k++){if(colOn[k]){tr.appen",
    "dChild(vcell(r.v[k],r.t[k],k));}}if(HASB){tr.appendChild(bcell(r.b||0));}if(NM>0){var tot=0;D.forEach(function(x){tot+=x.v[0]||0;});tr.appendChild(scell(tot>0?(r.v[0]/tot*100):0));}if(HASB){tr.appendC",
    "hild(stcell(r));}return tr;}function cmp(a,b){return (sv(a)-sv(b))*sortDir;}function buildHead(){var th=Q('th');th.innerHTML='';th.appendChild(el('th'));th.appendChild(el('t",
    "h',null,'项目'));for(var k=0;k<NM;k++){if(!colOn[k]){continue;}var h=el('th');h.textContent=LAB[k]+(k===sortCol?(sortDir<0?' ▼':' ▲'):'');h.className='so'+(k===sortCol?' sa':'');(function(kk,hh){hh.addE",
    "ventListener('click',function(){if(sortCol===kk){sortDir=-sortDir;}else{sortCol=kk;sortDir=-1;}render();});})(k,h);th.appendChild(h);}if(HASB){th.appendChild(el('th',null,'净额'));}if(NM>0){th.appendChi",
    "ld(el('th',null,'占比'));}if(HASB){th.appendChild(el('th',null,'状态'));}}function render(){var ql=q.toLowerCase();var groups=D.filter(function(r){if(!ql){return true;}if(r.k.toLowerCase().indexOf(ql)>=0)",
    "{return true;}if(r.c){return r.c.some(function(x){return x.k.toLowerCase().indexOf(ql)>=0;});}return false;});groups.sort(cmp);if(curFlt!=='all'){var srt=groups.slice().sort(cmp);if(curFlt==='t5'){gro",
    "ups=srt.slice(0,5);}else if(curFlt==='t10'){groups=srt.slice(0,10);}else{var vv=srt.filter(function(r){return sv(r)>0;});groups=vv.slice(-5).reverse();}}buildHead();NB.innerHTML='';if(!groups.length){",
    "var tr0=el('tr');var td0=el('td',null,'无匹配结果');td0.colSpan=4+NM;td0.style.textAlign='center';td0.style.padding='40px';td0.style.color='var(--ink-3)';tr0.appendChild(td0);NB.appendChild(tr0);}else if(c",
    "urDim==='flat'){groups.forEach(function(r){NB.appendChild(mrow(r,true));});}else if(curDim==='sub'){var kids=[];groups.forEach(function(g){if(g.c){g.c.forEach(function(x){kids.push(x);});}});kids.sort",
    "(cmp);kids.forEach(function(r){NB.appendChild(mrow(r,true));});}else{groups.forEach(function(g){if(g.c&&g.c.length&&!(g.k in op)){op[g.k]=true;}NB.appendChild(mrow(g,false));if(op[g.k]&&g.c){g.c.slice",
    "().sort(cmp).forEach(function(r){if(ql&&r.k.toLowerCase().indexOf(ql)<0&&g.k.toLowerCase().indexOf(ql)<0){return;}NB.appendChild(mrow(r,true));});}});}Q('count').textContent",
    "=groups.length+' 项';}function mkbtn(box,label,on,fn){var b=el('button','hc-exp__p'+(on?' on':''),label);b.addEventListener('click',fn);box.appendChild(b);return b;}var dg=Q('dim');if(dg){var DL=[{k:'flat',h:'平铺'}];if(HASSUB){DL=[{k:'ax',h:'分组'},{k:'sub',h:'子项'},{k:'flat',h:'平铺'}];}DL.forEach(function(d){var b=mkbtn(dg,d.h,d.k===curDim,function(){curDim=d.k;op={};Array.pr",
    "ototype.forEach.call(dg.children,function(x){x.classList.remove('on');});b.classList.add('on');render();});});}var fg=Q('flt');if(fg){[{k:'all',h:'全部'},{k:'t5',h:'Top 5'},{k",
    ":'t10',h:'Top 10'},{k:'b5',h:'Bot 5'}].forEach(function(f){var b=mkbtn(fg,f.h,f.k===curFlt,function(){curFlt=f.k;Array.prototype.forEach.call(fg.children,function(x){x.classList.remove('on');});b.clas",
    "sList.add('on');render();});});}var cg=Q('cols');if(cg){LAB.forEach(function(h,k){var b=mkbtn(cg,h,colOn[k],function(){colOn[k]=!colOn[k];b.classList.toggle('on');render();}",
    ");});}var sq=Q('search');if(sq){sq.addEventListener('input',function(){q=this.value;render();});}NB.addEventListener('click',function(e){var tr=e.target.closest('.hc-exp__cr",
    "');if(!tr){return;}var r=D[parseInt(tr.getAttribute('data-idx'),10)];if(r&&r.c&&r.c.length){op[r.k]=!op[r.k];render();}});var eb=Q('expand');if(eb){eb.addEventListener('clic",
    "k',function(){D.forEach(function(r){if(r.c&&r.c.length){op[r.k]=true;}});render();});}var cb=Q('collapse');if(cb){cb.addEventListener('click',function(){D.forEach(function(r",
    "){if(r.c&&r.c.length){op[r.k]=false;}});render();});}var hb=Q('heat');if(hb){hb.addEventListener('click',function(){heat=!heat;this.classList.toggle('on',heat);render();});}",
    "render();})();",
);

const FLIP_JS: &str = concat!(
    "(function(){var H=document.currentScript&&document.currentScript.parentNode;if(!H){return}var ns=H.querySelectorAll('.hc-flip__c');for(var i=0;i<ns.length;i++){(function(c){if(c.getAttribute('data-hc-ready')){return}c.setAttribute('data-hc-ready','1');c.setAttribute('rol",
    "e','button');c.setAttribute('tabindex','0');c.setAttribute('aria-pressed','false');c.addEventListener('click',function(){var on=c.classList.toggle('hc-flip--on');c.setAttribute('aria-pressed',on?'true",
    "':'false');});c.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();c.click();}});})(ns[i]);}})();",
);

const TREND_TAIL_A: &str = concat!(";var O=",);

const TREND_TAIL_B: &str = concat!(
    ";if(!V||V.length<2){return}for(var vi=0;vi<V.length;vi++){V[vi]=+V[vi]}var cv=el.querySelector('.hc-tr__cv'),tp=el.querySelector('.hc-tr__tip');if(!cv){return}var NS='http:'+'\\u002f\\u002f'+'www.w3.org",
    "/2000/svg';function pk(n){var p=el.querySelector(n);return p?getComputedStyle(p).backgroundColor:''}function mk(t,a){var e=document.createElementNS(NS,t);for(var k in a){e.setAttribute(k,a[k])}return ",
    "e}function tint(c,a){var m=/(\\d+)\\D+(\\d+)\\D+(\\d+)/.exec(c||'');return m?'rgba('+m[1]+','+m[2]+','+m[3]+','+a+')':'transparent'}var CUP=pk('.hc-tr__pk--up'),CDN=pk('.hc-tr__pk--dn'),CIN=pk('.hc-tr__pk-",
    "-in'),CAC=pk('.hc-tr__pk--ac');function smooth(p){if(p.length<2){return''}var d='M'+p[0].x+','+p[0].y;for(var i=0;i<p.length-1;i++){var a=p[i>0?i-1:i],b=p[i],c=p[i+1],e=p[i+2]||p[p.length-1],g=.35;d+=",
    "'C'+(b.x+(c.x-a.x)*g)+','+(b.y+(c.y-a.y)*g)+' '+(c.x-(e.x-b.x)*g)+','+(c.y-(e.y-b.y)*g)+' '+c.x+','+c.y}return d}function draw(){var old=cv.querySelector('svg');if(old){cv.removeChild(old)}var W=cv.cl",
    "ientWidth||520,H=cv.clientHeight||230;if(W<140||H<110){return}var pd={l:48,r:44,t:46,b:44};var cw=Math.max(40,W-pd.l-pd.r),ch=Math.max(40,H-pd.t-pd.b);var mx=V[0],mn=V[0],bi=0,wi=0;for(var i=1;i<V.len",
    "gth;i++){if(V[i]>mx){mx=V[i];bi=i}if(V[i]<mn){mn=V[i];wi=i}}var sp=mx-mn||1,q=sp*.15,dmin=mn-q,dmax=mx+q;function xp(i){return pd.l+i*(cw/(V.length-1))}function yp(v){return pd.t+ch-((v-dmin)/(dmax-dm",
    "in))*ch}var pts=[];for(var i=0;i<V.length;i++){pts.push({x:xp(i),y:yp(V[i])})}var svg=mk('svg',{viewBox:'0 0 '+W+' '+H,preserveAspectRatio:'none',width:'100%',height:'100%'});var gid='hcTrG'+(window._",
    "_hcTrUid=(window.__hcTrUid||0)+1);if(O.area){var df=mk('defs',{}),gr=mk('linearGradient',{id:gid,x1:'0',y1:'0',x2:'0',y2:'1'});gr.appendChild(mk('stop',{offset:'0%','stop-color':CIN,'stop-opacity':'0.",
    "10'}));gr.appendChild(mk('stop',{offset:'100%','stop-color':CIN,'stop-opacity':'0.01'}));df.appendChild(gr);svg.appendChild(df)}for(var g2=0;g2<4;g2++){var gy=pd.t+(ch/3)*g2;svg.appendChild(mk('line',",
    "{class:'hc-tr__grid',x1:pd.l-8,x2:W-pd.r+8,y1:gy,y2:gy}))}if(mn<0&&mx>0){var zy=yp(0);svg.appendChild(mk('line',{class:'hc-tr__zero',x1:pd.l-8,x2:W-pd.r+8,y1:zy,y2:zy,stroke:CAC}));var zt=mk('text',{c",
    "lass:'hc-tr__zl',x:pd.l-12,y:zy+3,fill:CAC});zt.textContent='0';svg.appendChild(zt)}var cd=smooth(pts);if(O.area){svg.appendChild(mk('path',{class:'hc-tr__ar',d:cd+'L'+pts[pts.length-1].x+','+(pd.t+ch",
    ")+'L'+pts[0].x+','+(pd.t+ch)+'Z',fill:'url(#'+gid+')'}))}var yk={};if(O.yoy){var ys=[];for(var j=1;j<V.length;j++){var pv=V[j-1];ys.push({i:j,pct:pv!==0?((V[j]-pv)/Math.abs(pv)*100):0})}ys.sort(functi",
    "on(a,b){return b.pct-a.pct});var ms=ys.length>=4?ys.slice(0,2).concat(ys.slice(-2)):ys;var ud={};ud[bi]=1;ud[wi]=1;for(var q2=0;q2<ms.length;q2++){var mm=ms[q2];if(ud[mm.i]){continue}var up=mm.pct>=0,",
    "my=up?CUP:CDN,px=pts[mm.i].x,by=pd.t+ch;yk[mm.i]={up:up,pct:mm.pct};svg.appendChild(mk('line',{class:'hc-tr__yd',x1:px,x2:px,y1:by,y2:pts[mm.i].y-18,stroke:my}));var lt=mk('text',{class:'hc-tr__yl',x:",
    "px,y:by+29,fill:my});lt.textContent=(up?'+':'')+mm.pct.toFixed(1)+'%';svg.appendChild(lt)}}svg.appendChild(mk('path',{class:'hc-tr__ln',d:cd,stroke:CIN}));for(var y2=0;y2<pts.length;y2++){var hi=(y2==",
    "=bi)||(y2===wi&&wi!==bi);var yt=mk('text',{class:'hc-tr__yr'+(hi?' hc-tr__yr--hi':''),x:pts[y2].x,y:pd.t+ch+18});yt.textContent=String(L[y2]);svg.appendChild(yt);if(O.vt&&!hi){var vtx=mk('text',{class",
    ":'hc-tr__vt',x:pts[y2].x,y:pts[y2].y-12});vtx.textContent=String(T[y2]);svg.appendChild(vtx)}}function callout(idx,c,lb){var gp=mk('g',{class:'hc-tr__co'}),px=pts[idx].x,py=pts[idx].y,cy=py-38;gp.appe",
    "ndChild(mk('line',{class:'hc-tr__covl',x1:px,y1:cy+20,x2:px,y2:py-7,stroke:c}));var t0=mk('text',{class:'hc-tr__colbl',x:px,y:cy-4,fill:c});t0.textContent=lb;gp.appendChild(t0);var pw=Math.max(58,Stri",
    "ng(T[idx]).length*6.6+16);gp.appendChild(mk('rect',{class:'hc-tr__copill',x:px-pw/2,y:cy,width:pw,height:20,rx:10,fill:c,stroke:c}));var t1=mk('text',{class:'hc-tr__cov',x:px,y:cy+13.5,fill:c});t1.tex",
    "tContent=String(T[idx]);gp.appendChild(t1);gp.appendChild(mk('circle',{class:'hc-tr__coring',cx:px,cy:py,r:7,stroke:c}));gp.appendChild(mk('circle',{cx:px,cy:py,r:3,fill:c}));gp.appendChild(mk('circle",
    "',{cx:px,cy:py,r:1,fill:'#FFFFFF'}));svg.appendChild(gp)}if(O.peak){callout(bi,CUP,'PEAK');if(wi!==bi){callout(wi,CDN,'LOW')}}function tip(idx){if(!tp){return}while(tp.firstChild){tp.removeChild(tp.fi",
    "rstChild)}var d1=document.createElement('div');d1.className='hc-tr__tv';d1.textContent=T[idx];var uu=document.createElement('u');uu.textContent=L[idx];d1.appendChild(uu);tp.appendChild(d1);if(idx>0){v",
    "ar pv=V[idx-1],df=V[idx]-pv,up=df>=0,ac=up?CUP:CDN;var pct=pv!==0?Math.abs(df/pv*100).toFixed(1)+'%':'n/a';var rr=document.createElement('div');rr.className='hc-tr__tr';var ar=mk('svg',{class:'hc-tr__",
    "ta',viewBox:'0 0 24 24',fill:'none',stroke:ac,'stroke-width':'2.5','stroke-linecap':'round','stroke-linejoin':'round'});ar.appendChild(mk('polyline',{points:up?'18 15 12 9 6 15':'6 9 12 15 18 9'}));rr",
    ".appendChild(ar);var sp2=document.createElement('span');sp2.className='hc-tr__tn';sp2.style.color=ac;sp2.textContent=pct;rr.appendChild(sp2);var sp3=document.createElement('span');sp3.className='hc-tr",
    "__tp';sp3.textContent='对比 '+T[idx-1];rr.appendChild(sp3);tp.appendChild(rr)}var lb2='',cc='';if(O.peak&&idx===bi){lb2='PEAK VALUE';cc=CUP}else if(O.peak&&idx===wi&&wi!==bi){lb2='LOWEST VALUE';cc=CDN}e",
    "lse if(O.yoy&&yk[idx]){var mk2=yk[idx];cc=mk2.up?CUP:CDN;lb2=mk2.up?'HIGHEST YOY GAIN':'LARGEST YOY DROP'}if(lb2){var bd=document.createElement('span');bd.className='hc-tr__tb';bd.style.backgroundColo",
    "r=tint(cc,.12);bd.style.color=cc;bd.textContent=lb2;tp.appendChild(bd)}tp.style.opacity='1';var bw=cv.clientWidth||W,bh=cv.clientHeight||H;var tx=pts[idx].x*(bw/W)-62,ty=pts[idx].y*(bh/H)-66;if(tx<4){",
    "tx=4}if(tx+196>bw){tx=bw-200}if(tx<4){tx=4}if(ty<2){ty=2}tp.style.left=tx+'px';tp.style.top=ty+'px'}for(var z=0;z<pts.length;z++){var hd=mk('circle',{class:'hc-tr__hd',cx:pts[z].x,cy:pts[z].y,r:3.5,fi",
    "ll:CIN});svg.appendChild(hd);var hz=mk('circle',{class:'hc-tr__hz',cx:pts[z].x,cy:pts[z].y,r:16});(function(idx,dot){hz.addEventListener('mouseenter',function(){dot.classList.add('hc-tr__hd--on');tip(",
    "idx)});hz.addEventListener('mouseleave',function(){dot.classList.remove('hc-tr__hd--on');if(tp){tp.style.opacity='0'}})})(z,hd);svg.appendChild(hz)}cv.appendChild(svg)}draw();if(!el.getAttribute('data",
    "-hc-bound')){el.setAttribute('data-hc-bound','1');var tm=0;window.addEventListener('resize',function(){if(tm){clearTimeout(tm)}tm=setTimeout(draw,160)})}})();",
);

// ---------------------------------------------------------------------------
// 1. build_trend_dax —— 趋势图（最复杂：三段脚本夹三个 DAX 数据数组）
// ---------------------------------------------------------------------------

fn trend_shell(
    slots: &[(&str, String)],
    badge_html: &str,
    ttl: &str,
    stl: &str,
    h: usize,
    flip: bool,
) -> Vec<DaxCat> {
    let mut out: Vec<DaxCat> = Vec::new();
    out.push(s(format!(
        "<div class='hc-tr{}' style='--hc-tr-h:{}px'>",
        if flip { " hc-tr--flip" } else { "" },
        h
    )));
    out.push(s("<i class='hc-tr__pk hc-tr__pk--up'></i><i class='hc-tr__pk hc-tr__pk--dn'></i><i class='hc-tr__pk hc-tr__pk--in'></i><i class='hc-tr__pk hc-tr__pk--mu'></i><i class='hc-tr__pk hc-tr__pk--ac'></i>"));
    out.push(s("<div class='hc-tr__hdr'><div class='hc-tr__lead'>"));
    out.push(s(badge_html));
    out.push(s(format!("<div class='hc-tr__t'>{}</div>", text_html(ttl))));
    if !stl.is_empty() {
        out.push(s(format!(
            "<div class='hc-tr__st'>{}</div>",
            text_html(stl)
        )));
    }
    out.push(s("<div class='hc-tr__drow'>"));
    out.push(s("<span class='hc-tr__pill "));
    out.push(d(slots[0].1.clone()));
    out.push(s("'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'><polyline points='"));
    out.push(d(slots[1].1.clone()));
    out.push(s("'/></svg><b>"));
    out.push(d(slots[2].1.clone()));
    out.push(s("</b></span><span class='hc-tr__from'>"));
    out.push(d(slots[3].1.clone()));
    out.push(s("</span><svg class='hc-tr__arw' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'><line x1='5' y1='12' x2='19' y2='12'/><polyline points='14 7 19 12 14 17'/></svg><span class='hc-tr__to'>"));
    out.push(d(slots[4].1.clone()));
    out.push(s("</span><span class='hc-tr__rng'>( "));
    out.push(d(slots[5].1.clone()));
    out.push(s(" — "));
    out.push(d(slots[6].1.clone()));
    out.push(s(")</span></div></div>"));
    out.push(s("<div class='hc-tr__lg'><div class='hc-tr__lgh'><svg class='hc-tr__chev' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><polyline points='6 9 12 15 18 9'/></svg><span>选择视图</span></div><div class='hc-tr__lgs'><span class='hc-tr__lgi'><i class='hc-tr__lgb hc-tr__lgb--up'></i><u>同比上涨</u></span><span class='hc-tr__lgi'><i class='hc-tr__lgb hc-tr__lgb--dn'></i><u>同比下跌</u></span></div></div></div>"));
    out.push(s(
        "<div class='hc-tr__cv'><div class='hc-tr__tip'></div></div></div>",
    ));
    out
}

pub fn build_trend_dax(args: &Value) -> Result<String, String> {
    let measure = req_str(args, "measure", "度量值")?;
    let col_raw = args
        .get("axis")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "缺少必需参数：axis（横轴维度列）".to_string())?;
    let col = col_ref(col_raw)?;
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let cls = html_charts::theme_class(&theme);
    let (css, theme_measure) = style_for(&theme, &opt_str(args, "theme_measure", ""), &["trend"]);

    let mref = measure_ref(&measure)?;
    let desc = is_desc(&opt_str(args, "order", "asc"));
    let keep = if desc { "ASC" } else { "DESC" };
    let ordir = if desc { "DESC" } else { "ASC" };
    let mp = opt_usize(args, "max_points", 24).max(2);
    let nf = dax_lit(&fmt_for(&opt_str(args, "value_format", "")));
    let short_years = opt_bool(args, "axis_short_years", false);
    let lab = if short_years {
        format!("\"'\" & RIGHT ( \"\" & {}, 2 )", col)
    } else {
        format!("\"\" & {}", col)
    };

    let mut vars: Vec<(String, String)> = vec![
        ("__base".into(), format!("VALUES ( {} )", col)),
        ("__bnd".into(), format!("TOPN ( {}, __base, {}, {} )", mp, col, keep)),
        ("__t".into(), format!("ADDCOLUMNS ( __bnd, \"@d\", {}, \"@y\", {} )", col, mref)),
        // 只保留有值的点：BLANK 进入 JS 数组会变成空洞 + NaN，折线整条消失。
        // 过滤后必须用连续序号：原排名含 BLANK 月份会留下 [1,4,5,...] 的跳号，
        // JS 按数组下标绘制时会把点错位。
        ("__p".into(), "ADDCOLUMNS ( FILTER ( __t, NOT ISBLANK ( [@y] ) ), \"@i\", RANKX ( __t, [@d], , ASC, DENSE ) )".into()),
        ("__n".into(), "COUNTROWS ( __p )".into()),
        ("__vjson".into(), format!("\"[\" & CONCATENATEX ( __p, FORMAT ( [@y], \"0.############\" ), \",\", [@i], {} ) & \"]\"", ordir)),
        ("__ljson".into(), format!("\"[\" & CONCATENATEX ( __p, {}, \",\", [@i], {} ) & \"]\"", jquote(&lab), ordir)),
        ("__tjson".into(), format!("\"[\" & CONCATENATEX ( __p, {}, \",\", [@i], {} ) & \"]\"", jquote(&fmt_num("[@y]", &nf)), ordir)),
        ("__first".into(), "MAXX ( FILTER ( __p, [@i] = 1 ), [@y] )".into()),
        ("__last".into(), "MAXX ( FILTER ( __p, [@i] = __n ), [@y] )".into()),
        ("__lfirst".into(), format!("MAXX ( FILTER ( __p, [@i] = 1 ), {} )", lab)),
        ("__llast".into(), format!("MAXX ( FILTER ( __p, [@i] = __n ), {} )", lab)),
        ("__growth".into(), "IF ( ABS ( __first ) > 0, ( __last - __first ) / ABS ( __first ) * 100, 0 )".into()),
        ("__up".into(), "__growth >= 0".into()),
    ];

    let ttl = {
        let t = opt_str(args, "title", "");
        if t.is_empty() {
            format!("{} 趋势", measure_label(&measure))
        } else {
            t
        }
    };
    let stl = opt_str(args, "subtitle", "");
    let h = opt_usize(args, "height", 300).max(180);
    let badge = opt_str(args, "badge", "");
    let badge_html = if badge.is_empty() {
        String::new()
    } else {
        format!("<div class='hc-tr__badge'><svg viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><polyline points='4 16 8 12 14 18 20 8'/></svg><span>{}</span></div>", text_html(&badge.to_uppercase()))
    };

    let slots = vec![
        (
            "pill",
            "IF ( __up, \"hc-tr__pill--up\", \"hc-tr__pill--dn\" )".to_string(),
        ),
        (
            "arrow",
            "IF ( __up, \"18 15 12 9 6 15\", \"6 9 12 15 18 9\" )".to_string(),
        ),
        (
            "growth",
            "FORMAT ( __growth, \"+0.0;-0.0;0.0\" ) & \"%\"".to_string(),
        ),
        ("first", fmt_num("__first", &nf)),
        ("last", fmt_num("__last", &nf)),
        ("lfirst", "__lfirst".to_string()),
        ("llast", "__llast".to_string()),
    ];
    let body = cat(trend_shell(
        &slots,
        &badge_html,
        &ttl,
        &stl,
        h,
        !opt_bool(args, "up_is_good", true),
    ));
    vars.push((
        "__body".into(),
        format!(
            "IF ( __n < 2, {}, ( {} ) )",
            dax_lit(&empty_html("该维度下不足 2 个点，画不出趋势")),
            body
        ),
    ));

    let opts = format!(
        "{{area:{},yoy:{},peak:{},vt:{}}}",
        u8::from(opt_bool(args, "show_area", true)),
        u8::from(opt_bool(args, "show_yoy", false)),
        u8::from(opt_bool(args, "show_peak", false)),
        u8::from(opt_bool(args, "show_values", false)),
    );
    // 脚本挂在 .hc-tr 的兄弟位：靠 document.currentScript.parentNode 定位宿主。
    let script_expr = cat(vec![
        s("<script>"),
        s(TREND_JS_HEAD),
        d("__vjson"),
        s(TREND_JS_MID_L),
        d("__ljson"),
        s(TREND_JS_MID_T),
        d("__tjson"),
        s(TREND_TAIL_A),
        s(&opts),
        s(TREND_TAIL_B),
        s("</script>"),
    ]);

    let mut r = Ret::new();
    prelude(&mut r, &mut vars, &css, &theme_measure);
    r.s(format!("<div class='hc {}'>", cls));
    r.d("__body");
    let note = opt_str(args, "note", "");
    if !note.is_empty() {
        r.s(format!("<div class='hc-note'>{}</div>", text_html(&note)));
    }
    r.d(script_expr);
    r.s("</div>");
    Ok(dax(&vars, &r.dax()))
}

// ---------------------------------------------------------------------------
// 2. build_waffle_board_dax —— 100 点阵轮播板
// ---------------------------------------------------------------------------

const WB_MAX_TOP: usize = 5;
const WB_CARD_STAGGER: usize = 150;
const WB_DOT_DELAY: usize = 6;

fn wb_dots_expr(lit_var: &str, cls_expr: &str, stagger_ms: usize) -> String {
    format!(
        "CONCATENATEX ( GENERATESERIES ( 0, 99 ), VAR __k=[Value] VAR __lit={} VAR __on=__k<__lit RETURN \"<i class='hc-wb__d\" & IF(__on,\" \" & {}, \"\") & \"'\" & IF(__on,\" style='animation-delay:\" & FORMAT(__k*{}+{},\"0\") & \"ms'\",\"\") & \"></i>\", \"\" )",
        lit_var, cls_expr, WB_DOT_DELAY, stagger_ms
    )
}

fn wb_card_expr(
    r: usize,
    lit_var: &str,
    name_var: &str,
    val_var: &str,
    pct_var: &str,
    cls_expr: &str,
    ov_cls_expr: &str,
    mean_pct_expr: &str,
    with_mean: bool,
    nf: &str,
    unit: &str,
    stagger_ms: usize,
    top_var: &str,
) -> String {
    let dots = wb_dots_expr(lit_var, cls_expr, stagger_ms);
    let mut out = vec![s(
        "<div class='hc-wb__c'><div class='hc-wb__lb'><span class='hc-wb__rk'>#",
    )];
    out.push(s(r.to_string()));
    out.push(s("</span><span class='hc-wb__nm'>"));
    out.push(d(esc_dax(name_var)));
    out.push(s("</span></div><div class='hc-wb__g'>"));
    out.push(d(dots));
    if with_mean {
        // Python 的 av 是一段 `_cat`（独立表达式），不能拆成相邻静态，否则会被合并。
        out.push(d(cat(vec![
            s("<span class='hc-wb__av' style='top:"),
            d(mean_pct_expr.to_string()),
            s("%'></span>"),
        ])));
    }
    out.push(s("</div><div class='hc-wb__pc'>"));
    out.push(d(format!("FORMAT ( {}, \"0\" ) & \"%\"", pct_var)));
    out.push(s("</div><div class='hc-wb__vl'><b>"));
    out.push(d(fmt_num(val_var, nf)));
    out.push(s("</b> of "));
    out.push(d(fmt_num(top_var, nf)));
    out.push(s(" "));
    out.push(s(text_html(unit)));
    out.push(s("</div><div class='hc-wb__ov"));
    out.push(d(ov_cls_expr.to_string()));
    out.push(s("'><div class='hc-wb__ovr'>#"));
    out.push(s(r.to_string()));
    out.push(s("</div><div class='hc-wb__ovn'>"));
    out.push(d(esc_dax(name_var)));
    out.push(s("</div><div class='hc-wb__ovp'>"));
    out.push(d(format!("FORMAT ( {}, \"0\" ) & \"%\"", pct_var)));
    out.push(s("</div><div class='hc-wb__ovv'><b>"));
    out.push(d(fmt_num(val_var, nf)));
    out.push(s("</b> of "));
    out.push(s(text_html(unit)));
    out.push(s(
        "</div><div class='hc-wb__ovb'><i class='hc-wb__ovbi' style='width:",
    ));
    out.push(d(format!("FORMAT ( {}, \"0\" ) & \"%\"", pct_var)));
    out.push(s("'></i></div></div></div>"));
    cat(out)
}

fn wb_pages_dax(
    top_n: usize,
    per_page: usize,
    nf: &str,
    unit: &str,
    with_mean: bool,
) -> (String, String) {
    let pages = (top_n + per_page - 1) / per_page;
    let mut page_exprs = Vec::new();
    let mut pager_exprs = Vec::new();
    for p in 0..pages {
        // 每张卡与整页都是**原始 DAX 表达式**（对应 Python 的 `_E`），不能当静态文本。
        let mut cards: Vec<String> = Vec::new();
        for j in 0..per_page {
            let r = p * per_page + j + 1;
            if r > top_n {
                break;
            }
            let cls_expr = if !with_mean {
                dax_lit("hc-wb__d--ac")
            } else {
                format!("IF(__v{r}>=__mean,\"hc-wb__d--up\",\"hc-wb__d--dn\")")
            };
            let ov_cls_expr = if !with_mean {
                String::new()
            } else {
                format!("IF(__v{r}>=__mean,\" hc-wb__ov--up\",\" hc-wb__ov--dn\")")
            };
            let card = wb_card_expr(
                r,
                &format!("__d{}", r),
                &format!("__n{}", r),
                &format!("__v{}", r),
                &format!("__p{}", r),
                &cls_expr,
                &ov_cls_expr,
                "__meanpct",
                with_mean,
                nf,
                unit,
                (r - 1) * WB_CARD_STAGGER,
                "__tot",
            );
            cards.push(format!("IF(__cnt >= {}, ({}), \"\")", r, card));
        }
        // Python 用 `_cat(*cards)`，每个表达式都带一层括号保护。
        let page_content = cards
            .iter()
            .map(|c| format!("({})", c))
            .collect::<Vec<_>>()
            .join(" & ");
        let visible = format!("__cnt > {}", p * per_page);
        let is_on = if p == 0 { " is-on" } else { "" };
        let page_src = format!(
            "IF({}, \"<div class='hc-wb__p{}'>\" & ({}) & \"</div>\", \"\")",
            visible, is_on, page_content
        );
        page_exprs.push(page_src);
        let pager_src = format!(
            "IF({}, \"<div class='hc-wb__pgd{}'></div>\", \"\")",
            visible, is_on
        );
        pager_exprs.push(pager_src);
    }
    // 对应 Python `_cat(*page_exprs)`：每个非简单标识的表达式都包一层括号。
    let join_wrapped = |v: &[String]| -> String {
        v.iter()
            .map(|e| format!("({})", e))
            .collect::<Vec<_>>()
            .join(" & ")
    };
    (join_wrapped(&page_exprs), join_wrapped(&pager_exprs))
}

pub fn build_waffle_board_dax(args: &Value) -> Result<String, String> {
    let measure = req_str(args, "measure", "度量值")?;
    let dim_raw = req_str(args, "dimension", "维度列")?;
    let col = col_ref(&dim_raw)?;
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let cls = html_charts::theme_class(&theme);
    let (css, theme_measure) = style_for(
        &theme,
        &opt_str(args, "theme_measure", ""),
        &["waffle_board"],
    );
    let mref = measure_ref(&measure)?;
    let tn = opt_usize(args, "top_n", 5).clamp(1, WB_MAX_TOP);
    let pp = opt_usize(args, "per_page", 3).clamp(1, 5);
    let nf = dax_lit(&fmt_for(&opt_str(args, "value_format", "")));
    let mean_measure = opt_str(args, "mean_measure", "");
    let with_mean = !mean_measure.is_empty();
    let unit = opt_str(args, "unit", "");

    let mut vars: Vec<(String, String)> = vec![
        (
            "__base".into(),
            format!("ADDCOLUMNS ( VALUES ( {} ), \"@v\", {} )", col, mref),
        ),
        ("__pos".into(), "FILTER ( __base, [@v] > 0 )".into()),
        ("__n".into(), "COUNTROWS ( __pos )".into()),
        ("__tot".into(), "SUMX ( __pos, [@v] )".into()),
        (
            "__top".into(),
            format!("TOPN ( {}, __pos, [@v], DESC )", tn),
        ),
        (
            "__ranked".into(),
            "ADDCOLUMNS ( __top, \"@i\", RANKX ( __top, [@v], , DESC, DENSE ) )".into(),
        ),
    ];
    if with_mean {
        vars.push((
            "__mean".into(),
            format!("CALCULATE ( {} )", measure_ref(&mean_measure)?),
        ));
        vars.push((
            "__meanpct".into(),
            "ROUND ( DIVIDE ( __mean, __tot ), 0 ) * 100".into(),
        ));
    }
    for r in 1..=tn {
        vars.push((
            format!("__v{}", r),
            format!("MAXX ( FILTER ( __ranked, [@i] = {} ), [@v] )", r),
        ));
        vars.push((
            format!("__n{}", r),
            format!("MAXX ( FILTER ( __ranked, [@i] = {} ), {} )", r, col),
        ));
        vars.push((
            format!("__d{}", r),
            format!("ROUND ( DIVIDE ( __v{}, __tot ), 0 ) * 100", r),
        ));
        vars.push((
            format!("__p{}", r),
            format!("ROUND ( DIVIDE ( __v{}, __tot ), 0 ) * 100", r),
        ));
    }
    vars.push(("__cnt".into(), "COUNTROWS ( __top )".into()));

    let (carousel, pager) = wb_pages_dax(tn, pp, &nf, &unit, with_mean);
    let eb = {
        let e = opt_str(args, "eyebrow", "");
        if e.is_empty() {
            format!("TOP {}", tn)
        } else {
            e
        }
    };
    let ttl = {
        let t = opt_str(args, "title", "");
        if t.is_empty() {
            "各分类份额".to_string()
        } else {
            t
        }
    };
    let stl = {
        let s = opt_str(args, "subtitle", "");
        if !s.is_empty() {
            s
        } else if with_mean {
            "每个点 = 总量的 1%；高于均值标绿、低于标红".to_string()
        } else {
            "每个点 = 总量的 1%".to_string()
        }
    };
    let body = cat(vec![
        s("<div class='hc-wb'><div class='hc-wb__hdr'><div class='hc-wb__lead'>"),
        s(format!("<div class='hc-wb__eb'>{}</div>", text_html(&eb))),
        s(format!("<div class='hc-wb__ttl'>{}</div>", text_html(&ttl))),
        s(format!("<div class='hc-wb__st'>{}</div>", text_html(&stl))),
        s("</div></div><div class='hc-wb__cv'>"),
        d(carousel),
        s("</div><div class='hc-wb__pg'>"),
        d(pager),
        s("</div></div>"),
        s(script(WB_SCRIPT)),
    ]);
    vars.push((
        "__body".into(),
        format!(
            "IF ( __cnt >= 1, ( {} ), {} )",
            body,
            dax_lit(&empty_html("没有正值分类，画不出点阵板"))
        ),
    ));

    let mut r = Ret::new();
    prelude(&mut r, &mut vars, &css, &theme_measure);
    r.s(format!("<div class='hc {}'>", cls));
    r.d("__body");
    let note = opt_str(args, "note", "");
    if !note.is_empty() {
        r.s(format!("<div class='hc-note'>{}</div>", text_html(&note)));
    }
    r.s("</div>");
    Ok(dax(&vars, &r.dax()))
}

// ---------------------------------------------------------------------------
// 3. build_explorer_dax —— 明细探索表（内联 JSON + 脚本驱动）
// ---------------------------------------------------------------------------

fn measure_args(args: &Value, key: &str) -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    if let Some(Value::Array(arr)) = args.get(key) {
        for v in arr {
            if let Some(s) = v.as_str() {
                out.push(s.to_string());
            } else if let Some(o) = v.as_object() {
                if let Some(m) = o.get("measure").and_then(|v| v.as_str()) {
                    out.push(m.to_string());
                }
            }
        }
    }
    if out.is_empty() {
        out.push(req_str(args, "measure", "度量值")?);
    }
    Ok(out)
}

pub fn build_explorer_dax(args: &Value) -> Result<String, String> {
    let raw_measures = measure_args(args, "measures")?;
    if raw_measures.is_empty() {
        return Err("measures 不能为空".to_string());
    }
    if raw_measures.len() > 5 {
        return Err("最多 5 个度量值列".to_string());
    }
    let refs: Vec<String> = raw_measures
        .iter()
        .map(|m| measure_ref(m))
        .collect::<Result<_, _>>()?;
    let labs: Vec<String> = raw_measures.iter().map(|m| measure_label(m)).collect();
    let n = refs.len();
    let axis_raw = req_str(args, "axis", "分组维度列")?;
    let col = col_ref(&axis_raw)?;
    let col_name = col_parts(&axis_raw)?.1;
    let gb_raw = opt_str(args, "group_by", "");
    let (gb_col, gb_name) = if gb_raw.is_empty() {
        (String::new(), String::new())
    } else {
        let c = col_ref(&gb_raw)?;
        let nm = col_parts(&gb_raw)?.1;
        (c, nm)
    };
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let cls = html_charts::theme_class(&theme);
    let (css, theme_measure) =
        style_for(&theme, &opt_str(args, "theme_measure", ""), &["explorer"]);
    let tn = opt_usize(args, "top_n", 20).max(1);
    let bi = opt_usize(args, "sort_by", 1).clamp(1, n);
    let dirn = if is_desc(&opt_str(args, "order", "desc")) {
        "DESC"
    } else {
        "ASC"
    };
    let nfs: Vec<String> = (0..n)
        .map(|_i| dax_lit(&fmt_for(&opt_str(args, "number_format", ""))))
        .collect();
    let bal_ref = {
        let b = opt_str(args, "balance", "");
        if b.is_empty() {
            String::new()
        } else {
            measure_ref(&b)?
        }
    };
    let dlt_ref = {
        let x = opt_str(args, "delta", "");
        if x.is_empty() {
            String::new()
        } else {
            measure_ref(&x)?
        }
    };

    // 子维度行：数值走 jnum，文本走 jquote；分隔符只用逗号。
    let child_json = if gb_col.is_empty() {
        "''".to_string()
    } else {
        let inner = format!(
            "FILTER ( VALUES ( {} ), NOT ISBLANK ( {} ) )",
            gb_col, gb_col
        );
        let mut addcols = format!("ADDCOLUMNS ( {}", inner);
        for i in 0..n {
            addcols.push_str(&format!(", \"@m{}\", {}", i + 1, refs[i]));
        }
        addcols.push_str(" )");
        let mut extras = Vec::new();
        if !bal_ref.is_empty() {
            extras.extend(["\"@b\"".to_string(), bal_ref.clone()]);
        }
        if !dlt_ref.is_empty() {
            extras.extend(["\"@d\"".to_string(), dlt_ref.clone()]);
        }
        if !extras.is_empty() {
            addcols = format!("ADDCOLUMNS ( {}, {} )", addcols, extras.join(", "));
        }
        let mut c_val = Vec::new();
        let mut c_txt = Vec::new();
        for i in 0..n {
            if !c_val.is_empty() {
                c_val.push(s(","));
            }
            c_val.push(d(jnum(&format!("[@m{}]", i + 1))));
            if !c_txt.is_empty() {
                c_txt.push(s(","));
            }
            c_txt.push(d(jquote(&fmt_num(&format!("[@m{}]", i + 1), &nfs[i]))));
        }
        let mut cparts = vec![s("{\"k\":"), d(jquote(&gb_col)), s(",\"v\":[")];
        cparts.extend(c_val);
        cparts.push(s("],\"t\":["));
        cparts.extend(c_txt);
        cparts.push(s("]"));
        if !bal_ref.is_empty() {
            cparts.push(s(",\"b\":"));
            cparts.push(d(jnum("[@b]")));
        }
        if !dlt_ref.is_empty() {
            cparts.push(s(",\"d\":"));
            cparts.push(d(jnum("[@d]")));
        }
        cparts.push(s("}"));
        let crow = cat(cparts);
        format!("CONCATENATEX ( {}, {}, \",\" )", addcols, crow)
    };

    let mut vars: Vec<(String, String)> = vec![("__base".into(), format!("VALUES ( {} )", col))];
    let mut g_add = format!("ADDCOLUMNS ( __base, \"@m1\", {}", refs[0]);
    for (i, r) in refs.iter().enumerate().skip(1) {
        g_add.push_str(&format!(", \"@m{}\", {}", i + 1, r));
    }
    g_add.push_str(" )");
    vars.push(("__g".into(), g_add));
    let mut extras = Vec::new();
    if !bal_ref.is_empty() {
        extras.extend(["\"@b\"".to_string(), bal_ref.clone()]);
    }
    if !dlt_ref.is_empty() {
        extras.extend(["\"@d\"".to_string(), dlt_ref.clone()]);
    }
    if !extras.is_empty() {
        // Python 侧是**两条 VAR __g**（先加度量列，再补 b/d 列），而非嵌套一层。
        vars.push((
            "__g".into(),
            format!("ADDCOLUMNS ( __g, {} )", extras.join(", ")),
        ));
    }
    vars.push(("__n".into(), "COUNTROWS ( __base )".into()));
    vars.push((
        "__top".into(),
        format!("TOPN ( {}, __g, [@m{}], {} )", tn, bi, dirn),
    ));

    let mut g_val = Vec::new();
    let mut g_txt = Vec::new();
    for i in 0..n {
        if !g_val.is_empty() {
            g_val.push(s(","));
        }
        g_val.push(d(jnum(&format!("[@m{}]", i + 1))));
        if !g_txt.is_empty() {
            g_txt.push(s(","));
        }
        g_txt.push(d(jquote(&fmt_num(&format!("[@m{}]", i + 1), &nfs[i]))));
    }
    let mut gparts = vec![s("{\"k\":"), d(jquote(&col)), s(",\"v\":[")];
    gparts.extend(g_val);
    gparts.push(s("],\"t\":["));
    gparts.extend(g_txt);
    gparts.push(s("]"));
    if !bal_ref.is_empty() {
        gparts.push(s(",\"b\":"));
        gparts.push(d(jnum("[@b]")));
    }
    if !dlt_ref.is_empty() {
        gparts.push(s(",\"d\":"));
        gparts.push(d(jnum("[@d]")));
    }
    if !gb_col.is_empty() {
        gparts.push(s(",\"c\":["));
        gparts.push(d(child_json));
        gparts.push(s("]"));
    }
    gparts.push(s("}"));
    let grow = cat(gparts);
    vars.push((
        "__rows".into(),
        format!(
            "\"[\" & CONCATENATEX ( __top, {}, \",\", [@m{}], {} ) & \"]\"",
            grow, bi, dirn
        ),
    ));

    let sub = if gb_col.is_empty() {
        col_name.clone()
    } else {
        format!("{} · 按 {} 展开", col_name, gb_name)
    };
    let mut r = Ret::new();
    prelude(&mut r, &mut vars, &css, &theme_measure);
    r.s(format!("<div class='hc hc-exp {}'>", cls));
    let eyebrow = opt_str(args, "eyebrow", "");
    let badge = if eyebrow.is_empty() {
        "EXPLORER".to_string()
    } else {
        text_html(&eyebrow)
    };
    let mut hdr = format!("<div class='hc-exp__hdr'><div class='hc-exp__hdr-left'><div class='hc-exp__badge'><span>{}</span></div>", badge);
    let title = opt_str(args, "title", "");
    if !title.is_empty() {
        hdr.push_str(&format!(
            "<div class='hc-exp__h1'>{}</div>",
            text_html(&title)
        ));
    }
    hdr.push_str(&format!(
        "<div class='hc-exp__h-sub'>{}</div></div></div>",
        text_html(&sub)
    ));
    r.s(hdr);
    r.s("<div class='hc-exp__tb'><div class='hc-exp__s-wrap'><input class='hc-exp__search' data-hc-id='search' placeholder='筛选…'></div><span class='hc-exp__sep'></span><span class='hc-exp__tb-label'>分组</span><div class='hc-exp__pg' data-hc-id='dim'></div><span class='hc-exp__sep'></span><span class='hc-exp__tb-label'>显示</span><div class='hc-exp__pg' data-hc-id='flt'></div><span class='hc-exp__sep'></span><span class='hc-exp__tb-label'>列</span><div class='hc-exp__pg' data-hc-id='cols'></div></div>");
    r.s("<div class='hc-exp__tbl-wrap'><table><thead><tr data-hc-id='th'></tr></thead><tbody data-hc-id='body'></tbody></table></div>");
    r.s("<div class='hc-exp__ft'><div class='hc-exp__ft-l' data-hc-id='count'></div><div class='hc-exp__ft-r'><button class='hc-exp__fb' data-hc-id='expand'>展开全部</button><button class='hc-exp__fb' data-hc-id='collapse'>折叠全部</button><button class='hc-exp__fb on' data-hc-id='heat'>热力</button></div></div>");
    // __rows 自带 [..]，绝不能再包一层。
    r.s("<script>var DATA=");
    r.raw("__rows");
    let labels = format!(
        "[{}]",
        labs.iter()
            .map(|x| format!("\"{}\"", x.replace('\\', "\\\\").replace('"', "\\\"")))
            .collect::<Vec<_>>()
            .join(",")
    );
    r.s(format!(";var LABELS={};</script>", labels));
    r.s(script(EXPLORER_JS));
    r.s("</div>");
    Ok(dax(&vars, &r.dax()))
}

// ---------------------------------------------------------------------------
// 4. build_flip_cards_dax —— 翻转卡
// ---------------------------------------------------------------------------

pub fn build_flip_cards_dax(args: &Value) -> Result<String, String> {
    let raw_measures = measure_args(args, "measures")?;
    if raw_measures.is_empty() {
        return Err("measures 不能为空".to_string());
    }
    let refs: Vec<String> = raw_measures
        .iter()
        .map(|m| measure_ref(m))
        .collect::<Result<_, _>>()?;
    let labels: Vec<String> = if let Some(Value::Array(arr)) = args.get("labels") {
        arr.iter()
            .map(|v| v.as_str().unwrap_or("").to_string())
            .collect()
    } else {
        raw_measures.iter().map(|m| measure_label(m)).collect()
    };
    if labels.len() != refs.len() {
        return Err("labels 数量必须与 measures 一致".to_string());
    }
    let deltas: Vec<String> = if let Some(Value::Array(arr)) = args.get("deltas") {
        arr.iter()
            .map(|v| v.as_str().unwrap_or("").to_string())
            .collect()
    } else {
        Vec::new()
    };
    if !deltas.is_empty() && deltas.len() != refs.len() {
        return Err("deltas 数量必须与 measures 一致".to_string());
    }
    let axis_raw = req_str(args, "axis", "维度列")?;
    let col = col_ref(&axis_raw)?;
    let cname = col_parts(&axis_raw)?.1;
    let theme = resolve_theme(&opt_str(args, "theme", html_charts::DEFAULT_THEME))?;
    let cls = html_charts::theme_class(&theme);
    let (css, theme_measure) = style_for(&theme, &opt_str(args, "theme_measure", ""), &["flip"]);
    let tn = opt_usize(args, "top_n", 4).max(1);
    let number_format = fmt_for(&opt_str(args, "number_format", ""));
    let delta_format = opt_str(args, "delta_format", "+#,##0.0%;-#,##0.0%;0.0%");
    let eyebrow = opt_str(args, "eyebrow", "");
    let note = opt_str(args, "note", "");
    let rest_total = opt_bool(args, "rest_total", true);

    let mut vars: Vec<(String, String)> = vec![("__base".into(), format!("VALUES ( {} )", col))];
    let mut cards: Vec<String> = Vec::new();
    for (i, mref) in refs.iter().enumerate() {
        let n = i + 1;
        let nf = dax_lit(&number_format);
        vars.push((format!("__c{}", n), mref.clone()));
        vars.push((
            format!("__t{}", n),
            format!("ADDCOLUMNS ( __base, \"@y\", {} )", mref),
        ));
        vars.push((format!("__n{}", n), format!("COUNTROWS ( __t{} )", n)));
        vars.push((
            format!("__top{}", n),
            format!("TOPN ( {}, __t{}, [@y], DESC )", tn, n),
        ));
        vars.push((
            format!("__rest{}", n),
            format!("EXCEPT ( __t{}, __top{} )", n, n),
        ));
        vars.push((format!("__rn{}", n), format!("COUNTROWS ( __rest{} )", n)));
        vars.push((format!("__rv{}", n), format!("SUMX ( __rest{}, [@y] )", n)));

        let row = cat(vec![
            s("<div class='hc-flip__r'><b>"),
            d(esc_dax(&col)),
            s("</b><u>"),
            d(fmt_num("[@y]", &nf)),
            s("</u></div>"),
        ]);
        vars.push((
            format!("__rows{}", n),
            format!("CONCATENATEX ( __top{}, {}, \"\", [@y], DESC )", n, row),
        ));
        // Python 的 more_txt 是 `_cat(...)`（一整段表达式），再拼到 more_block 里；
        // 若拆成多个相邻静态片段会被 cat 合并，导致「项」与「合计」粘成一段。
        let mut more_txt = cat(vec![s("其他 "), d(format!("__rn{}", n)), s(" 项")]);
        if rest_total {
            more_txt = cat(vec![
                d(more_txt),
                s("合计 "),
                d(fmt_num(&format!("__rv{}", n), &nf)),
            ]);
        }
        let more_block = cat(vec![
            s("<div class='hc-flip__more'>"),
            d(more_txt),
            s("</div>"),
        ]);
        vars.push((
            format!("__more{}", n),
            format!("IF ( __rn{} > 0, {}, \"\" )", n, more_block),
        ));

        let delta = {
            let raw = deltas.get(i).cloned().unwrap_or_default();
            let raw = raw.trim();
            if raw.is_empty() {
                String::new()
            } else {
                let dref = measure_ref(raw)?;
                vars.push((format!("__d{}", n), dref.clone()));
                cat(vec![
                    s("<div class='hc-flip__d'>"),
                    d(format!(
                        "IF ( ISBLANK ( __d{n} ), \"\", IF ( __d{n} >= 0, \"▲ \", \"▼ \" ) )"
                    )),
                    d(fmt_num(&format!("__d{}", n), &delta_format)),
                    s("</div>"),
                ])
            }
        };

        let front = cat(vec![
            s("<div class='hc-flip__f'><div class='hc-flip__k'>"),
            s(text_html(&labels[i])),
            s("</div><div class='hc-flip__v'>"),
            d(fmt_num(&format!("__c{}", n), &nf)),
            s("</div>"),
            d(delta),
            s("<div class='hc-flip__hint'>拆解 "),
            s(text_html(&cname)),
            s("</div></div>"),
        ]);
        let back = cat(vec![
            s("<div class='hc-flip__b'><div class='hc-flip__bt'>拆解 · "),
            s(text_html(&cname)),
            s("</div>"),
            d(format!("__rows{}", n)),
            d(format!("__more{}", n)),
            s("</div>"),
        ]);
        cards.push(cat(vec![
            s("<div class='hc-flip__c'><div class='hc-flip__i'>"),
            d(front),
            d(back),
            s("</div></div>"),
        ]));
    }
    let body = {
        let mut v = vec![s("<div class='hc-flip'>")];
        v.extend(cards.into_iter().map(d));
        v.push(s("</div>"));
        cat(v)
    };
    vars.push((
        "__body".into(),
        format!(
            "IF ( __n1 = 0, {}, ( {} ) )",
            dax_lit(&empty_html("该维度下暂无数据")),
            body
        ),
    ));

    let mut r = Ret::new();
    prelude(&mut r, &mut vars, &css, &theme_measure);
    r.s(format!("<div class='hc {}'>", cls));
    let (open, close) = head_parts(&opt_str(args, "title", ""), &eyebrow);
    r.s(open);
    r.s(close);
    r.d("__body");
    if !note.is_empty() {
        r.s(format!("<div class='hc-note'>{}</div>", text_html(&note)));
    }
    r.s(script(FLIP_JS));
    r.s("</div>");
    Ok(dax(&vars, &r.dax()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn trend_arrays_keep_blank_as_null() {
        let out = build_trend_dax(&json!({
            "measure": "[销售额]",
            "axis": "D[Year]",
        }))
        .unwrap();
        assert!(out.contains("VAR __base ="));
        assert!(out.contains("VAR __vjson ="));
        assert!(out.contains("<script>"));
        assert!(out.contains("hc-tr__cv"));
        // 脚本用 currentScript 定位宿主，不用 data-v。
        assert!(out.contains("document.currentScript"));
        assert!(out.contains("S.parentNode.querySelector('.hc-tr')"));
        assert!(!out.contains("data-v="));
    }

    #[test]
    fn explorer_uses_jnum_and_jquote() {
        let out = build_explorer_dax(&json!({
            "measures": ["[销售额]", "[利润]"],
            "axis": "'门店'[区域]",
            "groupBy": "'门店'[城市]",
            "balance": "[净额]",
        }))
        .unwrap();
        assert!(out.contains("ISBLANK ( [@m1] )"));
        assert!(out.contains("SUBSTITUTE ( SUBSTITUTE ("));
        assert!(out.contains("var DATA="));
        assert!(out.contains("data-hc-id='body'"));
        assert!(!out.contains("hcExpBody"));
        assert!(!out.contains("[["));
    }

    #[test]
    fn waffle_board_has_script_and_100_dots() {
        let out = build_waffle_board_dax(&json!({
            "measure": "[产量]",
            "dimension": "P[品类]",
            "topN": 5,
            "perPage": 2,
            "meanMeasure": "[均值]",
        }))
        .unwrap();
        assert!(out.contains("GENERATESERIES ( 0, 99 )"));
        assert!(out.contains("<script>"));
        assert!(out.contains("hc-wb__d--up"));
    }

    #[test]
    fn flip_cards_has_full_markup() {
        let out = build_flip_cards_dax(&json!({
            "measures": ["[销售额]"],
            "axis": "P[品类]",
            "restTotal": false,
        }))
        .unwrap();
        assert!(out.contains("hc-flip__r"));
        assert!(out.contains("hc-flip__hint"));
        assert!(out.contains("<script>"));
        assert!(!out.contains("合计 "));
    }
}
