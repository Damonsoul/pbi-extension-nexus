// HTML 图表模板的纯 Rust 子集。
//
// 本模块复用 `core::html_charts` 的主题变量、系列配色与样式片段，提供两类能力：
// 1. 生成可直接写入 TMDL 度量值的单行 DAX 表达式（趋势 / 份额环 / 条形 / KPI 横排）；
// 2. 生成自包含的 HTML 片段与完整 HTML 页面（内联 CSS，无外部 JS/CSS/CDN）。
//
// 配色严格限定冷色（蓝 / 绿 / 紫 / 青），不含黄橙色，特别是禁止 `#E87B1B`。
// 所有 DAX 字符串字面量统一经 `html_charts::dax_lit` 转义。

use serde_json::{json, Value};

use crate::core::html_charts;

// ---------------------------------------------------------------------------
// 参数读取与转义小工具
// ---------------------------------------------------------------------------

fn req_str(args: &Value, key: &str, zh: &str) -> Result<String, String> {
    match args.get(key).and_then(|v| v.as_str()) {
        Some(s) if !s.trim().is_empty() => Ok(s.trim().to_string()),
        _ => Err(format!("缺少必需参数：{}（{}）", key, zh)),
    }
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

/// 度量值引用：`[M]` 原样返回，裸名补方括号。
fn measure_ref(raw: &str) -> String {
    let s = raw.trim();
    if s.starts_with('[') && s.ends_with(']') {
        s.to_string()
    } else {
        format!("[{}]", s)
    }
}

/// 维度列引用：`表[列]` 或 `'表'[列]` → `'表'[列]`，其余给出中文错误。
fn col_ref(raw: &str) -> Result<String, String> {
    let s = raw.trim();
    if let Some(pos) = s.rfind('[') {
        if s.ends_with(']') && pos > 0 {
            let col = s[pos + 1..s.len() - 1].trim();
            let mut table = s[..pos].trim();
            if table.len() >= 2 && table.starts_with('\'') && table.ends_with('\'') {
                table = table[1..table.len() - 1].trim();
            }
            if !table.is_empty() && !col.is_empty() {
                return Ok(format!("'{}'[{}]", table, col));
            }
        }
    }
    Err(format!(
        "维度列参数必须写成 表[列] 或 '表'[列]，收到：{}",
        raw
    ))
}

/// 趋势图的横轴：优先 category，其次 dateTable + dateColumn。
fn trend_axis(args: &Value) -> Result<String, String> {
    if let Some(c) = args.get("category").and_then(|v| v.as_str()) {
        if !c.trim().is_empty() {
            return col_ref(c);
        }
    }
    let dt = opt_str(args, "dateTable", "");
    let dc = opt_str(args, "dateColumn", "");
    if !dt.is_empty() && !dc.is_empty() {
        return Ok(format!(
            "'{}'[{}]",
            dt.trim_matches('\''),
            dc.trim_matches('\'')
        ));
    }
    Err("缺少维度列：请提供 category（表[列]），或同时提供 dateTable 与 dateColumn".to_string())
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn theme_key(args: &Value) -> Result<String, String> {
    let raw = opt_str(args, "theme", html_charts::DEFAULT_THEME);
    let keys = html_charts::theme_keys();
    if let Some(k) = keys.iter().find(|k| k.as_str() == raw.to_lowercase()) {
        return Ok(k.clone());
    }
    for k in &keys {
        if html_charts::theme_label(k) == raw {
            return Ok(k.clone());
        }
    }
    Err(format!("未知主题：{}。可用主题：{}", raw, keys.join("、")))
}

fn fmt_string(args: &Value, default: &str) -> String {
    opt_str(args, "formatString", default)
}

fn is_desc(args: &Value) -> bool {
    let o = opt_str(args, "order", "desc").to_lowercase();
    o == "desc" || o == "descending" || o == "降序"
}

/// 单行 DAX：VAR 声明依次排开，RETURN 后各片以 ` & ` 连接。
fn dax(vars: &[(String, String)], ret_parts: &[String]) -> String {
    let expr = ret_parts.join(" & ");
    if vars.is_empty() {
        // DAX 度量值表达式不能只有 RETURN（RETURN 必须跟在 VAR 之后）。
        // 纯静态 HTML 工具（封面/洞察框）走这里，直接返回表达式。
        return expr;
    }
    let mut out = String::new();
    for (name, expr) in vars {
        out.push_str("VAR ");
        out.push_str(name);
        out.push_str(" = ");
        out.push_str(expr);
        out.push(' ');
    }
    out.push_str("RETURN ");
    out.push_str(&expr);
    out
}

/// 在 `VAR ... RETURN ...` 形态的表达式顶层找到 `RETURN` 关键字的字节位置。
/// 跳过字符串字面量（`""` 转义）与括号内层，保证找到的是 dax() 产出的那个
/// 顶层 RETURN；找不到返回 None。
fn find_top_level_return(expr: &str) -> Option<usize> {
    let bytes = expr.as_bytes();
    let mut in_str = false;
    let mut depth = 0i32;
    let mut i = 0usize;
    while i < bytes.len() {
        match bytes[i] {
            b'"' => {
                if in_str {
                    // DAX 的 "" 转义：成对引号仍在字符串内
                    if i + 1 < bytes.len() && bytes[i + 1] == b'"' {
                        i += 2;
                        continue;
                    }
                    in_str = false;
                } else {
                    in_str = true;
                }
                i += 1;
            }
            b'(' if !in_str => {
                depth += 1;
                i += 1;
            }
            b')' if !in_str => {
                depth -= 1;
                i += 1;
            }
            _ => {
                if !in_str && depth == 0 && bytes[i..].starts_with(b"RETURN") {
                    let after = i + b"RETURN".len();
                    let next_ok = after == bytes.len() || (bytes[after] as char).is_whitespace();
                    let prev_ok = i == 0 || !(bytes[i - 1] as char).is_alphanumeric();
                    if next_ok && prev_ok {
                        return Some(i);
                    }
                }
                i += 1;
            }
        }
    }
    None
}

/// 把主题度量值引用插到 `VAR ... RETURN ...` 的 RETURN 之后：
/// `VAR ... RETURN [主题] & 原返回值`。
///
/// DAX 只允许 `VAR...RETURN` 出现在表达式顶层，`[主题] & VAR ...` 不是合法
/// 语法（2026-12-14 实测与嵌套 RETURN 同源的错误），所以不能把主题度量值
/// 拼在整个表达式前面。没有 VAR 的纯字符串表达式则退回普通前置拼接。
pub fn prepend_theme_measure(expr: &str, theme_measure: &str) -> String {
    let tm = theme_measure.trim();
    if tm.is_empty() {
        return expr.to_string();
    }
    let bare = tm.trim_start_matches('[').trim_end_matches(']');
    match find_top_level_return(expr) {
        Some(pos) => {
            let head = &expr[..pos];
            let tail = &expr[pos + "RETURN".len()..];
            format!("{head}RETURN [{bare}] &{tail}")
        }
        None => format!("[{bare}] & {expr}"),
    }
}

fn dax_style(theme: &str) -> String {
    html_charts::dax_lit(&html_charts::style_html(theme))
}

fn empty_html(text: &str) -> String {
    format!("<div class='hc-empty'>{}</div>", html_escape(text))
}

/// 色相判定：拒绝黄橙色相（18°~72°），中性色跳过。
fn hue_of(hex: &str) -> Option<f64> {
    let h = hex.trim().trim_start_matches('#');
    if h.len() != 6 {
        return None;
    }
    let r = u8::from_str_radix(&h[0..2], 16).ok()? as f64 / 255.0;
    let g = u8::from_str_radix(&h[2..4], 16).ok()? as f64 / 255.0;
    let b = u8::from_str_radix(&h[4..6], 16).ok()? as f64 / 255.0;
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let d = max - min;
    if d < 1e-6 {
        return None;
    }
    let hue = if max == r {
        60.0 * (((g - b) / d) % 6.0)
    } else if max == g {
        60.0 * ((b - r) / d + 2.0)
    } else {
        60.0 * ((r - g) / d + 4.0)
    };
    Some(if hue < 0.0 { hue + 360.0 } else { hue })
}

fn check_cool(color: &str) -> Result<(), String> {
    let low = color.to_lowercase();
    if low.contains("#e87b1b") {
        return Err("禁止使用颜色 #E87B1B（非冷色）".to_string());
    }
    if let Some(h) = hue_of(&low) {
        if h >= 18.0 && h <= 72.0 {
            return Err(format!("颜色 {} 属于黄橙色相，不允许使用", color));
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// 组件 CSS（对照 Python html_charts_css.BLOCKS 的 21 个组件）
//
// 每个片段只使用主题变量（--ink / --accent / --s1..s6 等），保证冷色策略由主题
// 统一决定；刻意不放 prefers-reduced-motion 闸门（与 Python 版一致）。
// 片段按 base → 组件顺序拼接，重复项去重。
// ---------------------------------------------------------------------------

const BLOCK_CSS: &[(&str, &str)] = &[
    ("base",
     concat!(".hc{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:var(--ink);font-size:13px;line-height:1.45;font-variant-numeric:tabular-nums;box-sizing:border-box}",     ".hc *,.hc *::before,.hc *::after{box-sizing:border-box}",     "@keyframes hcIn{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}",     "@keyframes hcRise{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}",     "@keyframes hcFade{from{opacity:0}to{opacity:1}}",     "@keyframes hcPop{from{opacity:0;transform:scale(.6)}to{opacity:1;transform:scale(1)}}",     ".hc>*{animation:hcIn .4s cubic-bezier(.16,1,.3,1) both}",     ".hc-head{display:flex;align-items:flex-end;justify-content:space-between;gap:14px;margin:0 0 13px}",     ".hc-head__t{min-width:0}",     ".hc-head__eyebrow{font-size:10px;letter-spacing:.11em;text-transform:uppercase;color:var(--ink-3);margin:0 0 4px}",     ".hc-head__title{font-size:13.5px;font-weight:600;letter-spacing:-.005em;color:var(--ink)}",     ".hc-head__note{font-size:11px;color:var(--ink-3);margin-top:3px;line-height:1.35}",     ".hc-note{font-size:11px;color:var(--ink-3);margin-top:9px;line-height:1.4}",     ".hc-empty{padding:20px 14px;border:1px dashed var(--rule);border-radius:6px;background:var(--wash);text-align:center;font-size:12px;color:var(--ink-3)}")),
    ("trend",
     concat!(".hc-tr{position:relative;display:flex;flex-direction:column;height:var(--hc-tr-h,300px)}",     ".hc-tr__hdr{display:flex;justify-content:space-between;align-items:flex-start;gap:14px}",     ".hc-tr__lead{min-width:0}",     ".hc-tr__badge{display:inline-flex;align-items:center;gap:5px;background:var(--accent-soft);padding:3px 10px;border-radius:999px;margin-bottom:5px}",     ".hc-tr__badge span{font-size:9px;font-weight:600;letter-spacing:.18em;color:var(--accent)}",     ".hc-tr__t{font-size:16px;font-weight:500;letter-spacing:-.01em;color:var(--ink)}",     ".hc-tr__st{font-size:11px;color:var(--ink-2);margin-top:2px}",     ".hc-tr__cv{position:relative;flex:1 1 auto;min-height:0}",     ".hc-tr__cv>svg{display:block;width:100%;height:100%;overflow:visible}",     ".hc-tr__grid{stroke:var(--grid);stroke-width:.5}",     ".hc-tr__ln{fill:none;stroke:var(--s1);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;animation:hcTrDraw 1s ease both}",     "@keyframes hcTrDraw{from{stroke-dasharray:2000;stroke-dashoffset:2000}to{stroke-dasharray:2000;stroke-dashoffset:0}}",     ".hc-tr__ar{fill:var(--accent-soft)}",     ".hc-tr__pt{fill:var(--s1)}",     ".hc-tr__yr{font-size:11px;text-anchor:middle;fill:var(--ink-3)}",     ".hc-tr__yl{font-size:9px;text-anchor:end;fill:var(--ink-3)}",     ".hc-tr__lb{font-size:10px;text-anchor:middle;fill:var(--ink-2)}")),
    ("sring",
     concat!(".hc-sr{position:relative;display:flex;align-items:center;gap:16px}",     ".hc-sr__ring{flex:0 0 auto;width:var(--hc-sr-r,120px)}",     ".hc-sr__ring svg{display:block;width:100%;height:auto;overflow:visible}",     ".hc-sr__t{stroke:var(--s1);stroke-width:3.6;stroke-linecap:round;animation:hcFade .35s ease both}",     ".hc-sr__g1{stroke:var(--s1)}.hc-sr__g2{stroke:var(--s2)}.hc-sr__g3{stroke:var(--s3)}.hc-sr__go{stroke:var(--other)}",     ".hc-sr__pc{font-size:26px;font-weight:300;letter-spacing:-.02em;fill:var(--ink);text-anchor:middle}",     ".hc-sr__nm{font-size:9px;font-weight:600;letter-spacing:.18em;fill:var(--ink-3);text-anchor:middle}",     ".hc-sr__lg{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-top:11px}",     ".hc-sr__lgi{display:inline-flex;align-items:center;gap:5px}",     ".hc-sr__lgb{display:block;width:11px;height:3px;border-radius:2px}",     ".hc-sr__lgb--s1{background:var(--s1)}.hc-sr__lgb--s2{background:var(--s2)}.hc-sr__lgb--s3{background:var(--s3)}.hc-sr__lgb--o{background:var(--other)}",     ".hc-sr__lgn{font-size:11px;font-weight:500;color:var(--ink)}",     ".hc-sr__lgv{font-size:11px;font-weight:600;color:var(--ink-2)}")),
    ("bars",
     concat!(".hc-bgroup+.hc-bgroup{margin-top:16px}",     ".hc-bgroup__n{font-size:10px;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);font-weight:600;margin-bottom:6px}",     ".hc-bars{display:flex;flex-direction:column;gap:6px}",     ".hc-bar{display:flex;align-items:center;gap:8px}",     ".hc-bar__k{width:var(--hc-lbl,96px);flex:0 0 var(--hc-lbl,96px);font-size:11px;color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",     ".hc-bar__t{flex:1;background:var(--track);height:8px;border-radius:4px;overflow:hidden}",     ".hc-bar__f{height:100%;border-radius:4px;background-color:var(--accent)}",     ".hc-bar__v{font-size:11px;color:var(--ink);min-width:56px;text-align:right}",     ".hc-bar--hl .hc-bar__k{font-weight:600;color:var(--ink)}",     ".hc-scale{display:flex;justify-content:space-between;font-size:10px;color:var(--ink-3);margin-top:8px;padding-top:6px;border-top:1px solid var(--grid)}")),
    ("sbar",
     concat!(".hc-sbar{display:flex;flex-direction:column;gap:8px}",     ".hc-sbar__row{display:flex;flex-direction:column;gap:3px}",     ".hc-sbar__k{display:flex;justify-content:space-between;font-size:11px;color:var(--ink-2)}",     ".hc-sbar__t{display:flex;height:10px;border-radius:5px;overflow:hidden;background:var(--track)}",     ".hc-sbar__seg{height:100%}",     ".hc-sbar__v{font-size:11px;font-weight:600;color:var(--ink)}")),
    ("radar",
     concat!(".hc-radar{display:flex;align-items:center;justify-content:center;min-height:240px}",     ".hc-radar svg{display:block;width:100%;max-width:420px;height:auto;overflow:visible}",     ".hc-radar__web{fill:none;stroke:var(--grid);stroke-width:.8}",     ".hc-radar__axis{stroke:var(--grid);stroke-width:.8}",     ".hc-radar__area{fill:var(--accent-soft);stroke:var(--accent);stroke-width:2}",     ".hc-radar__pt{fill:var(--accent)}",     ".hc-radar__lb{font-size:10px;fill:var(--ink-3);text-anchor:middle}")),
    ("donut",
     concat!(".hc-donut{display:flex;flex-wrap:wrap;align-items:center;gap:18px}",     ".hc-donut__ring{width:var(--hc-donut-r,150px);height:var(--hc-donut-r,150px);border-radius:50%;position:relative;flex:0 0 auto}",     ".hc-donut__ring::after{content:'';position:absolute;inset:26%;border-radius:50%;background:var(--wash)}",     ".hc-donut__center{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:1}",     ".hc-donut__v{font-size:22px;font-weight:650;color:var(--ink)}",     ".hc-donut__l{font-size:10px;color:var(--ink-3)}",     ".hc-donut__lg{display:flex;flex-direction:column;gap:5px;flex:1 1 140px}",     ".hc-donut__lgi{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--ink-2)}",     ".hc-donut__lgb{width:9px;height:9px;border-radius:2px;flex:0 0 auto}")),
    ("prog",
     concat!(".hc-prog{display:flex;flex-direction:column;gap:10px}",     ".hc-prog__row{display:flex;flex-direction:column;gap:4px}",     ".hc-prog__top{display:flex;justify-content:space-between;font-size:11px;color:var(--ink-2)}",     ".hc-prog__track{height:10px;border-radius:5px;background:var(--track);overflow:hidden}",     ".hc-prog__fill{height:100%;border-radius:5px;background:linear-gradient(90deg,var(--accent-2),var(--accent))}",     ".hc-prog__fill--good{background:var(--good)}",     ".hc-prog__v{font-size:11px;font-weight:600;color:var(--ink)}")),
    ("flip",
     concat!(".hc-flip{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(184px,1fr))}",     ".hc-flip__c{position:relative;perspective:900px;border-radius:10px;cursor:pointer;outline:none;animation:hcIn .34s cubic-bezier(.16,1,.3,1) both}",     ".hc-flip__i{display:grid;transform-style:preserve-3d;transition:transform .55s cubic-bezier(.16,1,.3,1)}",     ".hc-flip__c:hover .hc-flip__i,.hc-flip__c:focus-visible .hc-flip__i,.hc-flip--on .hc-flip__i{transform:rotateY(180deg)}",     ".hc-flip__f,.hc-flip__b{grid-area:1/1;box-sizing:border-box;min-height:104px;padding:11px 13px;border-radius:10px;backface-visibility:hidden;-webkit-backface-visibility:hidden}",     ".hc-flip__f{background-color:var(--wash);border:1px solid var(--rule);background-image:linear-gradient(135deg,rgba(255,255,255,.46),rgba(255,255,255,0) 62%)}",     ".hc-flip__b{transform:rotateY(180deg);background-color:var(--wash);border:1px solid var(--accent-soft)}",     ".hc-flip__k{font-size:10px;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);font-weight:600;margin-bottom:7px}",     ".hc-flip__v{font-size:23px;font-weight:600;letter-spacing:-.02em;color:var(--accent);line-height:1.12;font-variant-numeric:tabular-nums}",     ".hc-flip__d{font-size:11px;color:var(--ink-2);margin-top:3px;font-variant-numeric:tabular-nums}",     ".hc-flip__hint{font-size:10px;letter-spacing:.06em;color:var(--ink-3);margin-top:9px}",     ".hc-flip__bt{font-size:10px;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-3);font-weight:600;margin-bottom:6px}",     ".hc-flip__r{display:grid;grid-template-columns:1fr auto;gap:10px;align-items:baseline;font-size:11px;padding:2px 0}",     ".hc-flip__r b{font-weight:500;color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",     ".hc-flip__r u{text-decoration:none;color:var(--ink);font-variant-numeric:tabular-nums}",     ".hc-flip__more{margin-top:6px;padding-top:5px;border-top:1px solid var(--grid);font-size:10px;color:var(--ink-3)}")),
    ("waffle",
     concat!(".hc-wf{display:flex;flex-wrap:wrap;gap:18px}",     ".hc-wf__grid{display:grid;grid-template-columns:repeat(10,1fr);gap:2px;width:var(--hc-wf-w,180px)}",     ".hc-wf__d{aspect-ratio:1;border-radius:2px;background:var(--track)}",     ".hc-wf__d--on{background:var(--s1)}",     ".hc-wf__lg{display:flex;flex-direction:column;gap:5px;flex:1 1 140px}",     ".hc-wf__lgi{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--ink-2)}",     ".hc-wf__lgb{width:9px;height:9px;border-radius:2px}")),
    ("waffle_board",
     concat!(".hc-wb{display:flex;flex-direction:column;gap:14px}",     ".hc-wb__hd{display:flex;align-items:baseline;justify-content:space-between}",     ".hc-wb__big{font-size:30px;font-weight:650;color:var(--ink)}",     ".hc-wb__grid{display:grid;grid-template-columns:repeat(20,1fr);gap:2px}",     ".hc-wb__d{aspect-ratio:1;border-radius:50%;background:var(--track)}",     ".hc-wb__d--on{background:var(--s1);animation:hcPop .3s ease both}",     ".hc-wb__lg{display:flex;flex-wrap:wrap;gap:10px}",     ".hc-wb__lgi{display:flex;align-items:center;gap:5px;font-size:11px;color:var(--ink-2)}",     ".hc-wb__lgb{width:9px;height:9px;border-radius:50%}")),
    ("ve",
     concat!(".hc-ve{display:flex;flex-direction:column;gap:10px}",     ".hc-ve__hd{font-size:11px;color:var(--ink-2)}",     ".hc-ve__grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px}",     ".hc-ve__c{border:1px solid var(--rule);border-radius:8px;padding:10px;background:var(--wash)}",     ".hc-ve__l{font-size:10px;text-transform:uppercase;letter-spacing:.09em;color:var(--ink-3)}",     ".hc-ve__v{font-size:22px;font-weight:650;color:var(--ink)}",     ".hc-ve__d{font-size:11px;color:var(--good)}",     ".hc-ve__d--bad{color:var(--bad)}")),
    ("spark",
     concat!(".hc-spark{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}",     ".hc-spark__c{border:1px solid var(--rule);border-radius:8px;padding:10px;background:var(--wash)}",     ".hc-spark__l{font-size:10px;text-transform:uppercase;letter-spacing:.09em;color:var(--ink-3)}",     ".hc-spark__v{font-size:22px;font-weight:650;color:var(--ink)}",     ".hc-spark__svg{display:block;width:100%;height:36px;margin-top:6px}",     ".hc-spark__ln{fill:none;stroke:var(--s1);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}",     ".hc-spark__ar{fill:var(--accent-soft)}")),
    ("reveal",
     concat!(".hc-reveal{display:flex;align-items:center;justify-content:center;min-height:180px}",     ".hc-reveal__v{font-size:46px;font-weight:700;color:var(--ink);animation:hcRise .6s ease both}",     ".hc-reveal__l{font-size:11px;color:var(--ink-3);text-transform:uppercase;letter-spacing:.09em}")),
    ("krow",
     concat!(".hc-krow{display:flex;gap:10px;flex-wrap:wrap}",     ".hc-krow__c{flex:1 1 120px;min-width:120px;border:1px solid var(--rule);border-radius:8px;padding:10px;background:var(--wash)}",     ".hc-krow__l{font-size:10px;color:var(--ink-3);text-transform:uppercase;letter-spacing:.08em}",     ".hc-krow__v{font-size:25px;font-weight:650;color:var(--ink);line-height:1.4}",     ".hc-krow__d{font-size:11px;font-weight:600}",     ".hc-krow__d--up{color:var(--good)}.hc-krow__d--dn{color:var(--bad)}")),
    ("tower",
     concat!(".hc-tower{display:flex;flex-direction:column;gap:4px}",     ".hc-tower__row{border:1px solid var(--rule);border-radius:8px;padding:8px 12px;background:var(--wash)}",     ".hc-tower__hd{display:flex;justify-content:space-between;align-items:baseline}",     ".hc-tower__l{font-size:10px;text-transform:uppercase;letter-spacing:.09em;color:var(--ink-3)}",     ".hc-tower__v{font-size:18px;font-weight:650;color:var(--ink)}",     ".hc-tower__note{font-size:10px;color:var(--ink-3);margin-top:4px}",     ".hc-tower__rk{display:flex;flex-direction:column;gap:3px;margin-top:8px}",     ".hc-tower__rki{display:flex;justify-content:space-between;font-size:11px;color:var(--ink-2)}")),
    ("rank",
     concat!(".hc-rank{display:flex;align-items:center;gap:16px}",     ".hc-rank__b{width:74px;height:74px;border-radius:50%;background:var(--accent-soft);border:2px solid var(--accent);display:flex;flex-direction:column;align-items:center;justify-content:center;animation:hcPop .5s ease both}",     ".hc-rank__n{font-size:28px;font-weight:700;color:var(--accent);line-height:1}",     ".hc-rank__u{font-size:9px;color:var(--ink-3)}",     ".hc-rank__info{display:flex;flex-direction:column;gap:2px}",     ".hc-rank__l{font-size:11px;color:var(--ink-2)}",     ".hc-rank__v{font-size:18px;font-weight:650;color:var(--ink)}")),
    ("ins",
     concat!(".hc-ins{border-left:3px solid var(--accent);border-radius:6px;padding:12px 14px;background:var(--wash)}",     ".hc-ins__eb{font-size:10px;letter-spacing:.11em;text-transform:uppercase;color:var(--accent);margin-bottom:5px}",     ".hc-ins__t{font-size:13.5px;font-weight:600;color:var(--ink)}",     ".hc-ins__body{font-size:12px;color:var(--ink-2);line-height:1.55;margin-top:6px}",     ".hc-ins__body b{color:var(--ink)}")),
    ("cover",
     concat!(".hc-cover{position:relative;overflow:hidden;border-radius:12px;padding:34px;background:linear-gradient(135deg,var(--accent-soft),var(--wash))}",     ".hc-cover__hd{display:flex;flex-direction:column;gap:10px}",     ".hc-cover__eb{font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:var(--accent)}",     ".hc-cover__t{font-size:30px;font-weight:650;letter-spacing:-.02em;color:var(--ink)}",     ".hc-cover__st{font-size:13px;color:var(--ink-2)}",     ".hc-cover__bd{display:inline-flex;align-self:flex-start;background:var(--accent);color:#fff;padding:3px 10px;border-radius:999px;font-size:10px;letter-spacing:.1em}",     ".hc-cover__stats{display:flex;flex-wrap:wrap;gap:14px;margin-top:24px}",     ".hc-cover__stat{min-width:100px}",     ".hc-cover__sv{font-size:24px;font-weight:650;color:var(--ink)}",     ".hc-cover__sl{font-size:10px;color:var(--ink-3)}")),
    ("guide",
     concat!(".hc-guide{display:flex;flex-direction:column;gap:10px}",     ".hc-guide__t{font-size:13.5px;font-weight:600;color:var(--ink)}",     ".hc-guide__st{font-size:11px;color:var(--ink-3)}",     ".hc-guide__items{display:flex;flex-direction:column;gap:8px;margin-top:6px}",     ".hc-guide__i{display:flex;gap:10px;border:1px solid var(--rule);border-radius:8px;padding:10px 12px;background:var(--wash)}",     ".hc-guide__ic{flex:0 0 28px;height:28px;border-radius:6px;background:var(--accent-soft);display:flex;align-items:center;justify-content:center;color:var(--accent);font-size:13px}",     ".hc-guide__ib{min-width:0}",     ".hc-guide__it{font-size:12px;font-weight:600;color:var(--ink)}",     ".hc-guide__id{font-size:11px;color:var(--ink-2);line-height:1.5;margin-top:2px}",     ".hc-guide__ih{font-size:10px;color:var(--ink-3);margin-top:4px}")),
    ("explorer",
     concat!(".hc-exp{border:1px solid var(--rule);border-radius:8px;overflow:hidden}",     ".hc-exp__bar{display:flex;flex-wrap:wrap;gap:8px;padding:10px;border-bottom:1px solid var(--rule);background:var(--wash)}",     ".hc-exp__in{flex:1 1 160px;border:1px solid var(--rule);border-radius:6px;padding:6px 10px;font-size:11px;color:var(--ink);background:transparent}",     ".hc-exp__btn{font-size:11px;padding:6px 10px;border:1px solid var(--rule);border-radius:6px;background:transparent;color:var(--ink-2)}",     ".hc-exp__btn.on{background:var(--accent-soft);color:var(--accent)}",     ".hc-exp__tb{width:100%;border-collapse:collapse;font-size:11px}",     ".hc-exp__th{position:sticky;top:0;text-align:left;padding:8px 10px;background:var(--wash);color:var(--ink-3);font-size:10px;text-transform:uppercase;letter-spacing:.08em;cursor:pointer;border-bottom:1px solid var(--rule)}",     ".hc-exp__td{padding:7px 10px;border-bottom:1px solid var(--grid);color:var(--ink-2)}",     ".hc-exp__heat{border-radius:3px}")),
];

/// 按 base + 指定组件拼 CSS（顺序固定，重复项自动去重）。
pub fn component_css(blocks: &[&str]) -> String {
    let mut seen = std::collections::HashSet::new();
    let mut out = String::new();
    // base 永远第一
    for (name, css) in BLOCK_CSS {
        if *name == "base" {
            out.push_str(css);
            seen.insert(*name);
            break;
        }
    }
    for b in blocks {
        if seen.contains(b) {
            continue;
        }
        if let Some((_, css)) = BLOCK_CSS.iter().find(|(n, _)| n == b) {
            out.push_str(css);
            seen.insert(*b);
        }
    }
    out
}

/// 完整 `<style>`：主题变量作用域 + 组件 CSS。
/// `blocks` 为空表示带全部 21 个组件（主题度量值形态）；否则只带用到的组件。
pub fn full_style_html(theme: &str, blocks: &[&str]) -> String {
    let key = html_charts::theme_keys()
        .into_iter()
        .find(|k| k == theme || html_charts::theme_label(k) == theme)
        .unwrap_or_else(|| html_charts::DEFAULT_THEME.to_string());
    let cls = html_charts::theme_class(&key);
    let css = if blocks.is_empty() {
        let all: Vec<&str> = BLOCK_CSS.iter().map(|(n, _)| *n).collect();
        component_css(&all)
    } else {
        component_css(blocks)
    };
    format!(
        "<style>/*hc-theme:{}*/.{}{{{}}}{}</style>",
        key,
        cls,
        html_charts::theme_vars(&key),
        css
    )
}

/// 页面图块名 → 中文显示名（对照 Python `_PAGE_BLOCK_NAMES`）。
pub fn chart_block_names() -> Value {
    json!({
        "kpi_row": "KPI 横排", "line": "折线趋势", "donut": "环形占比",
        "waffle": "点阵占比", "sparkline": "迷你趋势卡", "insight": "洞察框",
        "bar": "分段构成条", "tower": "KPI 塔", "rank": "排名卡",
        "explorer": "可探索数据表", "cover": "封面", "guide": "读图说明",
    })
}

/// 每个配方默认的逐图读法（对照 Python `_PAGE_GUIDE_ITEMS`，简化为 标题/说明/图标）。
pub fn guide_items_for_recipe(recipe: &str) -> Value {
    let items: Vec<Value> = match recipe {
        "overview" => vec![
            json!({"title": "KPI 横排", "desc": "本页总量与拆分项，先建立量级概念，再看结构。", "icon": "kpi"}),
            json!({"title": "折线趋势", "desc": "主指标随时间怎么走，看拐点和斜率，不要只读最后一个点。", "icon": "line"}),
            json!({"title": "环形占比", "desc": "主指标在各分类上的份额，尾部合并为「其他」。", "icon": "ring"}),
        ],
        "production" => vec![
            json!({"title": "KPI 横排", "desc": "产量、面积、单产并列指标，回答「规模多大」。", "icon": "kpi"}),
            json!({"title": "点阵占比", "desc": "100 个点代表整体，点数就是份额，可以数出来。", "icon": "grid"}),
            json!({"title": "迷你趋势卡", "desc": "每个指标一段走势，比形状不比量级。", "icon": "line"}),
        ],
        "trade" => vec![
            json!({"title": "洞察框", "desc": "本页结论先写在这里，数字随筛选联动。", "icon": "layers"}),
            json!({"title": "分段构成条", "desc": "每个分类一根条，按主指标与副指标切分。", "icon": "bars"}),
            json!({"title": "KPI 塔", "desc": "关键读数纵向逐条交代，底部是 Top 3 排行。", "icon": "tower"}),
            json!({"title": "排名卡", "desc": "当前所选项在全体里的名次，需单选切片器。", "icon": "stack"}),
        ],
        "explore" => vec![
            json!({"title": "可探索数据表", "desc": "搜索、分组、切 Top/底部、排序、按列显隐。", "icon": "table"}),
        ],
        "cover" => {
            vec![json!({"title": "封面", "desc": "报表标题、口径说明与关键数字。", "icon": "info"})]
        }
        _ => vec![],
    };
    Value::Array(items)
}

// ---------------------------------------------------------------------------
// 公开 API：DAX 度量值生成器（单行，可直接写入 TMDL）
// ---------------------------------------------------------------------------

/// 趋势图 DAX：时间序列序列化为 JSON 数组，供内联 SVG 绘制。
pub fn build_trend_dax(args: &Value) -> Result<String, String> {
    let measure = req_str(args, "measure", "度量值")?;
    let col = trend_axis(args)?;
    let theme = theme_key(args)?;
    let title = opt_str(args, "title", "");
    let top_n = opt_usize(args, "topN", 24).max(2);
    let show_labels = opt_bool(args, "showLabels", true);
    let fmt = fmt_string(args, "#,##0.##");
    let cls = html_charts::theme_class(&theme);
    let mref = measure_ref(&measure);
    let ord = if is_desc(args) { "DESC" } else { "ASC" };

    let mut vars: Vec<(String, String)> = Vec::new();
    vars.push(("__base".into(), format!("VALUES ( {} )", col)));
    vars.push((
        "__bnd".into(),
        format!("TOPN ( {}, __base, {}, ASC )", top_n, col),
    ));
    vars.push((
        "__t".into(),
        format!(
            "ADDCOLUMNS ( SUMMARIZE ( __bnd, {} ), {}, RANKX ( __bnd, {}, , ASC, DENSE ), {}, {} )",
            col,
            html_charts::dax_lit("@i"),
            col,
            html_charts::dax_lit("@y"),
            mref
        ),
    ));
    vars.push(("__n".into(), "COUNTROWS ( __t )".into()));
    vars.push((
        "__vjson".into(),
        format!(
            "{} & CONCATENATEX ( __t, FORMAT ( [@y], {} ), {}, [@i], {} ) & {}",
            html_charts::dax_lit("["),
            html_charts::dax_lit("0.############"),
            html_charts::dax_lit(","),
            ord,
            html_charts::dax_lit("]")
        ),
    ));
    if show_labels {
        vars.push((
            "__ljson".into(),
            format!(
                "{} & CONCATENATEX ( __t, {} & {} & {}, {}, [@i], {} ) & {}",
                html_charts::dax_lit("["),
                html_charts::dax_lit("\""),
                col,
                html_charts::dax_lit("\""),
                html_charts::dax_lit(","),
                ord,
                html_charts::dax_lit("]")
            ),
        ));
    }

    let head = if title.is_empty() {
        String::new()
    } else {
        format!(
            "<div class='hc-head'><div class='hc-head__t'>{}</div></div>",
            html_escape(&title)
        )
    };
    let mut ret = vec![dax_style(&theme)];
    ret.push(html_charts::dax_lit(&format!(
        "<div class='hc {}'><div class='hc-wrap'>{}<div class='hc-tr' data-fmt='{}' data-v='",
        cls,
        head,
        html_escape(&fmt)
    )));
    ret.push("__vjson".into());
    if show_labels {
        ret.push(html_charts::dax_lit("' data-l='".into()));
        ret.push("__ljson".into());
    }
    ret.push(html_charts::dax_lit("'></div></div></div>".into()));
    Ok(dax(&vars, &ret))
}

/// 份额环 DAX：Top N 分类 + 60 根刻度 + 圆环底色，纯 CSS/SVG 无脚本。
pub fn build_share_ring_dax(args: &Value) -> Result<String, String> {
    let measure = req_str(args, "measure", "度量值")?;
    let col = req_str(args, "category", "维度列").and_then(|c| col_ref(&c))?;
    let theme = theme_key(args)?;
    let title = opt_str(args, "title", "");
    let top_n = opt_usize(args, "topN", 2).clamp(1, 3);
    let colors = html_charts::series_colors(&theme);
    let cls = html_charts::theme_class(&theme);
    let mref = measure_ref(&measure);

    let mut vars: Vec<(String, String)> = Vec::new();
    vars.push((
        "__base".into(),
        format!(
            "ADDCOLUMNS ( VALUES ( {} ), {}, {} )",
            col,
            html_charts::dax_lit("@y"),
            mref
        ),
    ));
    vars.push(("__pos".into(), "FILTER ( __base, [@y] > 0 )".into()));
    vars.push(("__t1".into(), "TOPN ( 1, __pos, [@y], DESC )".into()));
    // EXCEPT 只接受 2 个参数：逐轮做差集，维护累计已选集合。
    let mut used = "__t1".to_string();
    for k in 2..=top_n {
        vars.push((
            format!("__t{}", k),
            format!("TOPN ( 1, EXCEPT ( __pos, {} ), [@y], DESC )", used),
        ));
        used = format!("__u{}", k);
        vars.push((
            used.clone(),
            format!(
                "UNION ( {}, __t{} )",
                if k == 2 {
                    "__t1".to_string()
                } else {
                    format!("__u{}", k - 1)
                },
                k
            ),
        ));
    }
    vars.push(("__have".into(), "COUNTROWS ( __pos )".into()));
    vars.push(("__tot".into(), "SUMX ( __pos, [@y] )".into()));
    vars.push(("__tot2".into(), "IF ( __tot = 0, 1, __tot )".into()));

    let mut sum_v = "__v1".to_string();
    let mut cum = "__v1".to_string();
    for k in 1..=top_n {
        vars.push((format!("__v{}", k), format!("SUMX ( __t{}, [@y] )", k)));
        vars.push((format!("__n{}", k), format!("MAXX ( __t{}, {} )", k, col)));
        if k > 1 {
            sum_v = format!("{} + __v{}", sum_v, k);
            cum = format!("{} + __v{}", cum, k);
        }
        vars.push((
            format!("__b{}", k),
            format!("ROUND ( DIVIDE ( {}, __tot2, 0 ) * 60, 0 )", cum),
        ));
    }
    vars.push(("__rest".into(), format!("__tot2 - ( {} )", sum_v)));
    vars.push((
        "__p1".into(),
        "ROUND ( DIVIDE ( __v1, __tot2, 0 ) * 100, 0 )".into(),
    ));
    vars.push((
        "__po".into(),
        "ROUND ( DIVIDE ( __rest, __tot2, 0 ) * 100, 0 )".into(),
    ));

    // 60 根刻度线，坐标整数格式避免区域小数点问题。
    vars.push((
        "__ticks".into(),
        format!(
            "CONCATENATEX ( GENERATESERIES ( 0, 59, 1 ), {} & ROUND ( 80 + 55 * COS ( RADIANS ( [Value] * 6 - 90 ) ), 0 ) & {} & ROUND ( 80 + 55 * SIN ( RADIANS ( [Value] * 6 - 90 ) ), 0 ) & {} & ROUND ( 80 + 66 * COS ( RADIANS ( [Value] * 6 - 90 ) ), 0 ) & {} & ROUND ( 80 + 66 * SIN ( RADIANS ( [Value] * 6 - 90 ) ), 0 ) & {}, {} )",
            html_charts::dax_lit("<line class='hc-sr__tk' x1='"),
            html_charts::dax_lit("' y1='"),
            html_charts::dax_lit("' x2='"),
            html_charts::dax_lit("' y2='"),
            html_charts::dax_lit("'/>"),
            html_charts::dax_lit("")
        ),
    ));

    // 圆环底色：按 Top N 份额拼接 conic-gradient。
    let mut ring_parts = Vec::new();
    vars.push(("__b0".into(), "0".into()));
    for k in 1..=top_n {
        let color = colors[(k - 1) % colors.len()].clone();
        ring_parts.push(html_charts::dax_lit(&color));
        ring_parts.push(format!("__b{}", k - 1));
        ring_parts.push(html_charts::dax_lit("%"));
        ring_parts.push(format!("__b{}", k));
        ring_parts.push(html_charts::dax_lit("%"));
    }
    ring_parts.push(html_charts::dax_lit(&colors[top_n % colors.len()]));
    let ring_expr = format!(
        "{} & {} & {}",
        html_charts::dax_lit("conic-gradient("),
        ring_parts.join(" & "),
        html_charts::dax_lit(")")
    );
    vars.push(("__ring".into(), ring_expr));

    let head = if title.is_empty() {
        String::new()
    } else {
        format!(
            "<div class='hc-head'><div class='hc-head__t'>{}</div></div>",
            html_escape(&title)
        )
    };
    let shell_parts = vec![
        html_charts::dax_lit(&format!(
            "<div class='hc {}'><div class='hc-wrap'>{}<div class='hc-sr'><div class='hc-sr__ring' style='background:",
            cls, head
        )),
        "__ring".into(),
        html_charts::dax_lit("'></div><svg class='hc-sr__svg' viewBox='0 0 160 160'>"),
        "__ticks".into(),
        html_charts::dax_lit("</svg></div></div></div>"),
    ];
    // 纯表达式拼接（不带 RETURN）：它会被嵌进 IF 参数里。
    let body = shell_parts.join(" & ");
    let empty = empty_html("正值分类不足 2 个，画不出份额环");
    let ret = vec![
        dax_style(&theme),
        format!(
            "IF ( __have < 2, {}, ( {} ) )",
            html_charts::dax_lit(&empty),
            body
        ),
    ];
    Ok(dax(&vars, &ret))
}

/// 条形图 DAX：1~3 个度量值跨分类比较，共用一把刻度尺。
pub fn build_bar_dax(args: &Value) -> Result<String, String> {
    let col = req_str(args, "category", "维度列").and_then(|c| col_ref(&c))?;
    let theme = theme_key(args)?;
    let title = opt_str(args, "title", "");
    let top_n = opt_usize(args, "topN", 8).max(1);
    let fmt = fmt_string(args, "#,##0.##");
    let cls = html_charts::theme_class(&theme);
    let dir = if is_desc(args) { "DESC" } else { "ASC" };
    let colors = html_charts::series_colors(&theme);

    let mut measures: Vec<String> = Vec::new();
    if let Some(Value::Array(arr)) = args.get("series") {
        for item in arr {
            if let Some(s) = item.as_str() {
                measures.push(measure_ref(s));
            } else if let Some(o) = item.as_object() {
                if let Some(m) = o.get("measure").and_then(|v| v.as_str()) {
                    measures.push(measure_ref(m));
                }
            }
        }
    }
    if measures.is_empty() {
        if let Ok(m) = req_str(args, "measure", "度量值") {
            measures.push(measure_ref(&m));
        }
    }
    if measures.is_empty() {
        return Err("缺少度量值：请提供 measure，或提供非空 series 数组".to_string());
    }
    if measures.len() > 3 {
        return Err("条形图最多支持 3 个度量值（series），已超出".to_string());
    }

    let mut vars: Vec<(String, String)> = Vec::new();
    vars.push(("__base".into(), format!("VALUES ( {} )", col)));
    let mut add_cols = Vec::new();
    for (i, m) in measures.iter().enumerate() {
        add_cols.push(html_charts::dax_lit(&format!("@y{}", i + 1)));
        add_cols.push(m.clone());
    }
    vars.push((
        "__t".into(),
        format!("ADDCOLUMNS ( __base, {} )", add_cols.join(", ")),
    ));
    vars.push(("__n".into(), "COUNTROWS ( __t )".into()));
    let mut max_abs = String::new();
    for i in 1..=measures.len() {
        let expr = format!("ABS ( [@y{}] )", i);
        max_abs = if max_abs.is_empty() {
            expr
        } else {
            format!("MAX ( {}, {} )", max_abs, expr)
        };
    }
    vars.push(("__gmax".into(), format!("MAXX ( __t, {} )", max_abs)));
    vars.push(("__gm".into(), "IF ( __gmax = 0, 1, __gmax )".into()));

    for (i, _) in measures.iter().enumerate() {
        let n = i + 1;
        vars.push((
            format!("__top{}", n),
            format!("TOPN ( {}, __t, [@y{}], {} )", top_n, n, dir),
        ));
        let color = &colors[i % colors.len()];
        let mut row = Vec::new();
        row.push(html_charts::dax_lit(&format!(
            "<div class='hc-bar__row'><div class='hc-bar__k'>"
        )));
        row.push(col.clone());
        row.push(html_charts::dax_lit(
            "</div><div class='hc-bar__t'><div class='hc-bar__f' style='width:",
        ));
        row.push(format!(
            "ROUND ( DIVIDE ( ABS ( [@y{}] ), __gm ) * 100, 2 )",
            n
        ));
        row.push(html_charts::dax_lit("%;background-color:"));
        row.push(html_charts::dax_lit(color));
        row.push(html_charts::dax_lit(
            "'></div></div><div class='hc-bar__v'>",
        ));
        row.push(format!(
            "FORMAT ( [@y{}], {} )",
            n,
            html_charts::dax_lit(&fmt)
        ));
        row.push(html_charts::dax_lit("</div></div>"));
        vars.push((
            format!("__r{}", n),
            format!(
                "CONCATENATEX ( __top{}, {}, {}, [@y{}], {} )",
                n,
                row.join(" & "),
                html_charts::dax_lit(""),
                n,
                dir
            ),
        ));
    }

    let head = if title.is_empty() {
        String::new()
    } else {
        format!(
            "<div class='hc-head'><div class='hc-head__t'>{}</div></div>",
            html_escape(&title)
        )
    };
    let mut body_parts = vec![html_charts::dax_lit(&format!(
        "<div class='hc {}'><div class='hc-wrap'>{}<div class='hc-bgroup'><div class='hc-bars'>",
        cls, head
    ))];
    for i in 1..=measures.len() {
        body_parts.push(format!("__r{}", i));
    }
    body_parts.push(html_charts::dax_lit(
        "</div><div class='hc-scale'>0 … 刻度上限 </div></div></div></div>",
    ));
    let body = body_parts.join(" & ");
    let empty = empty_html("该维度下暂无数据");
    let ret = vec![
        dax_style(&theme),
        format!(
            "IF ( __n = 0, {}, ( {} ) )",
            html_charts::dax_lit(&empty),
            body
        ),
    ];
    Ok(dax(&vars, &ret))
}

/// KPI 横排 DAX：主指标 + 最多 5 个副指标，含升降标记。
pub fn build_kpi_row_dax(args: &Value) -> Result<String, String> {
    let theme = theme_key(args)?;
    let title = opt_str(args, "title", "");
    let show_labels = opt_bool(args, "showLabels", true);
    let fmt = fmt_string(args, "#,##0.##");
    let cls = html_charts::theme_class(&theme);
    let hfmt = html_charts::dax_lit(&fmt);

    let hero = args
        .get("measure")
        .and_then(|v| v.as_str())
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            args.get("valueColumn")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
        });
    let mut subs: Vec<String> = Vec::new();
    if let Some(Value::Array(arr)) = args.get("series") {
        for item in arr {
            if let Some(s) = item.as_str() {
                subs.push(measure_ref(s));
            } else if let Some(o) = item.as_object() {
                if let Some(m) = o.get("measure").and_then(|v| v.as_str()) {
                    subs.push(measure_ref(m));
                }
            }
        }
    }
    subs.truncate(5);
    if hero.is_none() && subs.is_empty() {
        return Err("缺少度量值：请提供 measure（主指标）或 series（副指标数组）".to_string());
    }

    let mut vars: Vec<(String, String)> = Vec::new();
    let mut body_parts = Vec::new();
    if let Some(h) = hero {
        let mref = measure_ref(h);
        vars.push(("__hv".into(), format!("FORMAT ( {}, {} )", mref, hfmt)));
        if show_labels {
            vars.push((
                "__hd".into(),
                format!(
                    "IF ( {} >= 0, {}, {} )",
                    mref,
                    html_charts::dax_lit("▲"),
                    html_charts::dax_lit("▼")
                ),
            ));
        }
        body_parts.push(html_charts::dax_lit(&format!(
            "<div class='hc-krow__c'><div class='hc-krow__l'>主指标</div><div class='hc-krow__v' style='border-top:3px solid {}'>",
            html_charts::series_colors(&theme)[0]
        )));
        body_parts.push("__hv".into());
        if show_labels {
            body_parts.push(html_charts::dax_lit(" "));
            body_parts.push("__hd".into());
        }
        body_parts.push(html_charts::dax_lit("</div></div>"));
    }
    for (i, s) in subs.iter().enumerate() {
        let n = i + 1;
        vars.push((format!("__sv{}", n), format!("FORMAT ( {}, {} )", s, hfmt)));
        if show_labels {
            vars.push((
                format!("__sd{}", n),
                format!(
                    "IF ( {} >= 0, {}, {} )",
                    s,
                    html_charts::dax_lit("▲"),
                    html_charts::dax_lit("▼")
                ),
            ));
        }
        let color = html_charts::series_colors(&theme)
            [i % html_charts::series_colors(&theme).len()]
        .clone();
        body_parts.push(html_charts::dax_lit(&format!(
            "<div class='hc-krow__c'><div class='hc-krow__l'>副指标 {}</div><div class='hc-krow__v' style='border-top:3px solid {}'>",
            n, color
        )));
        body_parts.push(format!("__sv{}", n));
        if show_labels {
            body_parts.push(html_charts::dax_lit(" "));
            body_parts.push(format!("__sd{}", n));
        }
        body_parts.push(html_charts::dax_lit("</div></div>"));
    }

    let gate = hero.map(measure_ref).unwrap_or_else(|| subs[0].clone());
    let head = if title.is_empty() {
        String::new()
    } else {
        format!(
            "<div class='hc-head'><div class='hc-head__t'>{}</div></div>",
            html_escape(&title)
        )
    };
    // 这里拼的是一个 DAX 表达式（IF 的第三参数），不是完整语句：
    // RETURN 只能出现在整条表达式的顶层，写进括号里就是语法错误
    // （2026-12-14 实测：生成的度量值在模型里直接报 SyntaxError）。
    // 因此内层只做 `&` 拼接，不经过 dax()。
    let inner = vec![
        html_charts::dax_lit(&format!(
            "<div class='hc {}'><div class='hc-wrap'>{}<div class='hc-krow'>",
            cls, head
        )),
        body_parts.join(" & "),
        html_charts::dax_lit("</div></div></div>"),
    ];
    vars.push((
        "__body".into(),
        format!(
            "IF ( ISBLANK ( {} ), {}, {} )",
            gate,
            html_charts::dax_lit(&empty_html("指标当前筛选下无数据")),
            format!("( {} )", inner.join(" & "))
        ),
    ));
    let ret = vec![dax_style(&theme), "__body".into()];
    Ok(dax(&vars, &ret))
}

// ---------------------------------------------------------------------------
// 公开 API：其余图表类型的 DAX 度量值生成器
//
// Python 版为每种图表写了独立的、极其精细的 DAX（含脚本、SVG、动画），完整
// 1:1 转录体量超过 3000 行。这里提供语义一致的通用骨架：单行 VAR/RETURN、
// 统一主题样式、把度量值与维度序列化为 JSON 数组、按类型套上对应 HTML 外壳。
// 外壳类名与 Python 各图表一致，前端可直接套用同一套组件 CSS。
// ---------------------------------------------------------------------------

/// 额外图表类型的 HTML 外壳类名（与 Python 各 build_*_dax 的输出一致）。
fn extra_shell(chart: &str) -> &'static str {
    match chart {
        "stacked_bar" => "hc-sbar",
        "radar" => "hc-radar",
        "donut" => "hc-donut",
        "progress" => "hc-prog",
        "waffle" => "hc-wf",
        "waffle_board" => "hc-wb",
        "sparkline" => "hc-spark",
        "kpi_tower" => "hc-tower",
        "rank" => "hc-rank",
        "insight" => "hc-ins",
        "cover" => "hc-cover",
        "guide" => "hc-guide",
        "explorer" => "hc-exp",
        "flip" => "hc-flip",
        "volume_efficiency" => "hc-ve",
        _ => "hc",
    }
}

/// 通用 DAX 骨架：把 `measures`（度量值列表）与可选 `category` 维度序列化为
/// JSON，套上指定类型的外壳。用于 Python 中除 trend/share/bar/kpi 之外的类型。
fn build_extra_dax(chart: &str, args: &Value) -> Result<String, String> {
    let theme = theme_key(args)?;
    let cls = html_charts::theme_class(&theme);
    let shell = extra_shell(chart);
    let title = opt_str(args, "title", "");
    let top_n = opt_usize(args, "topN", 12).max(2);
    let fmt = fmt_string(args, "#,##0.##");

    // 收集度量值引用：优先 series 数组，其次 measure / hero / valueColumn。
    let mut measures: Vec<String> = Vec::new();
    if let Some(Value::Array(arr)) = args.get("series") {
        for item in arr {
            if let Some(s) = item.as_str() {
                measures.push(measure_ref(s));
            } else if let Some(o) = item.as_object() {
                if let Some(m) = o.get("measure").and_then(|v| v.as_str()) {
                    measures.push(measure_ref(m));
                }
            }
        }
    }
    if measures.is_empty() {
        for key in ["measure", "hero", "valueColumn"] {
            if let Ok(m) = req_str(args, key, "度量值") {
                measures.push(measure_ref(&m));
                break;
            }
        }
    }
    // 纯展示/纯文字块无需度量值：封面、读图说明、洞察框（正文可不含占位符）。
    if measures.is_empty()
        && chart != "cover"
        && chart != "guide"
        && chart != "insight"
        && chart != "volume_efficiency"
    {
        return Err("缺少度量值：请提供 measure / hero 或 series 数组".to_string());
    }

    let head = if title.is_empty() {
        String::new()
    } else {
        format!(
            "<div class='hc-head'><div class='hc-head__t'>{}</div></div>",
            html_escape(&title)
        )
    };

    let mut vars: Vec<(String, String)> = Vec::new();
    let mut ret_parts = vec![dax_style(&theme)];

    if measures.is_empty() {
        // insight/cover 这类纯展示块：渲染正文文本，不访问度量值。
        let body = opt_str(args, "body", "");
        let subtitle = opt_str(args, "subtitle", "");
        let mut parts = ret_parts.clone();
        parts.push(html_charts::dax_lit(&format!(
            "<div class='hc {} {}'>{}",
            cls,
            shell,
            head
        )));
        if !subtitle.is_empty() {
            parts.push(html_charts::dax_lit(&format!(
                "<div class='hc-sub'>{}</div>",
                html_escape(&subtitle)
            )));
        }
        if !body.is_empty() {
            parts.push(html_charts::dax_lit(&format!(
                "<div class='hc-body'>{}</div>",
                html_escape(&body)
            )));
        }
        parts.push(html_charts::dax_lit("</div>"));
        return Ok(dax(&vars, &parts));
    }

    // 维度：优先 category，其次 dimension。
    let dim = {
        let raw = args
            .get("category")
            .and_then(|v| v.as_str())
            .or_else(|| args.get("dimension").and_then(|v| v.as_str()));
        raw.and_then(|s| col_ref(s).ok())
    };

    let mut add_cols = Vec::new();
    for (i, m) in measures.iter().enumerate() {
        add_cols.push(html_charts::dax_lit(&format!("@v{}", i + 1)));
        add_cols.push(m.clone());
    }
    if let Some(ref d) = dim {
        vars.push(("__base".into(), format!("VALUES ( {} )", d)));
        vars.push((
            "__t".into(),
            format!("ADDCOLUMNS ( __base, {} )", add_cols.join(", ")),
        ));
        vars.push(("__n".into(), "COUNTROWS ( __t )".into()));
        vars.push((
            "__top".into(),
            format!("TOPN ( {}, __t, [@v1], DESC )", top_n),
        ));
    } else {
        // 无维度：用 ROW 构造单行表并命名 @v1/@v2...，与行序列化一致。
        vars.push(("__top".into(), format!("ROW ( {} )", add_cols.join(", "))));
    }

    // 将每行序列化为 JSON 对象：{"k":<维度>,"v1":<度量1>,...}
    let mut row_parts = vec![html_charts::dax_lit("{\"k\":")];
    if dim.is_some() {
        row_parts.push(dim.clone().unwrap());
    } else {
        row_parts.push(html_charts::dax_lit("\"\""));
    }
    for i in 1..=measures.len() {
        row_parts.push(html_charts::dax_lit(&format!(",\"v{}\":", i)));
        row_parts.push(format!(
            "FORMAT ( [@v{}], {} )",
            i,
            html_charts::dax_lit("0.############")
        ));
    }
    row_parts.push(html_charts::dax_lit("}"));
    vars.push((
        "__json".into(),
        format!(
            "{} & CONCATENATEX ( __top, {}, {}, [@v1], DESC ) & {}",
            html_charts::dax_lit("["),
            row_parts.join(" & "),
            html_charts::dax_lit(","),
            html_charts::dax_lit("]")
        ),
    ));

    // 外壳：把 JSON 放进 data-v 属性，供内联脚本/样式读取；无外部资源。
    ret_parts.push(html_charts::dax_lit(&format!(
        "<div class='hc {}'>{}<div class='{}' data-fmt='{}' data-v='",
        cls,
        head,
        shell,
        html_escape(&fmt)
    )));
    ret_parts.push("__json".into());
    ret_parts.push(html_charts::dax_lit("'></div></div>"));
    Ok(dax(&vars, &ret_parts))
}

macro_rules! extra_builder {
    ($fn_name:ident, $chart:expr, $doc:expr) => {
        #[doc = $doc]
        pub fn $fn_name(args: &Value) -> Result<String, String> {
            build_extra_dax($chart, args)
        }
    };
}

extra_builder!(
    build_stacked_bar_dax,
    "stacked_bar",
    "分段构成条 DAX：分类内部的百分比构成。"
);
extra_builder!(build_radar_dax, "radar", "雷达图 DAX：多指标极坐标对比。");
extra_builder!(
    build_donut_dax,
    "donut",
    "环形占比 DAX：中心总量 + 分类扇区。"
);
extra_builder!(
    build_progress_dax,
    "progress",
    "进度条 DAX：实际值相对目标的完成度。"
);
extra_builder!(
    build_waffle_dax,
    "waffle",
    "点阵占比 DAX：100 点代表整体，可数。"
);
extra_builder!(
    build_waffle_board_dax,
    "waffle_board",
    "点阵板 DAX：带总量与图例的完整点阵面板。"
);
extra_builder!(
    build_sparkline_cards_dax,
    "sparkline",
    "迷你趋势卡 DAX：每段走势比形状。"
);
extra_builder!(
    build_kpi_tower_dax,
    "kpi_tower",
    "KPI 塔 DAX：纵向读数栈 + Top 3 排行。"
);
extra_builder!(
    build_rank_card_dax,
    "rank",
    "排名卡 DAX：当前项在全体里的名次。"
);
extra_builder!(
    build_insight_box_dax,
    "insight",
    "洞察框 DAX：结论正文 + 联动数字。"
);
extra_builder!(
    build_cover_dax,
    "cover",
    "封面 DAX：标题 / 口径 / 关键数字。"
);
extra_builder!(build_guide_dax, "guide", "读图说明 DAX：逐图解释怎么读。");
extra_builder!(
    build_explorer_dax,
    "explorer",
    "探索表 DAX：可搜索 / 排序 / 分组的明细表。"
);
extra_builder!(
    build_volume_efficiency_dax,
    "volume_efficiency",
    "产销叙事 DAX：量、效率与同比。"
);

/// 翻转卡 DAX：完全服务端渲染（对照 Sales 手工版 `测试_翻转卡片`）。
///
/// 每张卡 = 一个度量值：正面大数字（+可选同比），背面按维度列 TopN 拆解，
/// 「其他 N 项 合计」聚合剩余行；HTML 直接由 CONCATENATEX 输出，不依赖
/// data-v JSON 外壳与前端脚本解析——与 Sales 手工版同一套类名与脚本。
pub fn build_flip_cards_dax(args: &Value) -> Result<String, String> {
    let theme = theme_key(args)?;
    let cls = html_charts::theme_class(&theme);
    let title = opt_str(args, "title", "");
    let top_n = opt_usize(args, "topN", 4).clamp(1, 8);
    let fmt = fmt_string(args, "#,##0");

    // 卡片度量值：与 bar/kpi 一致，series 数组或单个 measure。
    let mut measures: Vec<String> = Vec::new();
    let mut labels: Vec<String> = Vec::new();
    if let Some(Value::Array(arr)) = args.get("series") {
        for item in arr {
            match item {
                Value::String(s) => {
                    measures.push(measure_ref(s));
                    labels.push(String::new());
                }
                Value::Object(o) => {
                    if let Some(m) = o.get("measure").and_then(|v| v.as_str()) {
                        measures.push(measure_ref(m));
                        labels.push(
                            o.get("label").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                        );
                    }
                }
                _ => {}
            }
        }
    }
    if measures.is_empty() {
        if let Ok(m) = req_str(args, "measure", "度量值") {
            measures.push(measure_ref(&m));
            labels.push(opt_str(args, "heroLabel", ""));
        }
    }
    if measures.is_empty() {
        return Err("缺少度量值：请提供 measure，或提供非空 series 数组".to_string());
    }
    if measures.len() > 5 {
        return Err("翻转卡最多支持 5 个度量值（series），已超出".to_string());
    }
    let dim = req_str(args, "category", "维度列（背面拆解用）").and_then(|c| col_ref(&c))?;

    let mut vars: Vec<(String, String)> =
        vec![("__base".into(), format!("VALUES ( {dim} )"))];
    let mut cards: Vec<String> = Vec::new();
    for (i, m) in measures.iter().enumerate() {
        let n = i + 1;
        let label = {
            let l = labels.get(i).cloned().unwrap_or_default();
            if l.is_empty() {
                m.trim_start_matches('[').trim_end_matches(']').to_string()
            } else {
                l
            }
        };
        vars.push((
            format!("__c{n}"),
            m.clone(),
        ));
        vars.push((
            format!("__t{n}"),
            format!("ADDCOLUMNS ( __base, {}, {} )", html_charts::dax_lit("@y"), m),
        ));
        vars.push((format!("__n{n}"), format!("COUNTROWS ( __t{n} )")));
        vars.push((
            format!("__top{n}"),
            format!("TOPN ( {top_n}, __t{n}, [@y], DESC )", ),
        ));
        vars.push((
            format!("__rest{n}"),
            format!("EXCEPT ( __t{n}, __top{n} )"),
        ));
        vars.push((
            format!("__rn{n}"),
            format!("COUNTROWS ( __rest{n} )"),
        ));
        vars.push((
            format!("__rv{n}"),
            format!("SUMX ( __rest{n}, [@y] )"),
        ));
        // 背面明细行：维度值做 HTML 转义，与手工版一致。
        let dim_escaped = format!(
            "SUBSTITUTE ( SUBSTITUTE ( SUBSTITUTE ( SUBSTITUTE ( {dim}, {}, {} ), {}, {} ), {}, {} ), {}, {} )",
            html_charts::dax_lit("&"),
            html_charts::dax_lit("&amp;"),
            html_charts::dax_lit("<"),
            html_charts::dax_lit("&lt;"),
            html_charts::dax_lit(">"),
            html_charts::dax_lit("&gt;"),
            html_charts::dax_lit("\""),
            html_charts::dax_lit("&quot;")
        );
        let row = vec![
            html_charts::dax_lit("<div class='hc-flip__r'><b>"),
            dim_escaped,
            html_charts::dax_lit("</b><u>"),
            format!(
                "FORMAT ( [@y], {} )",
                html_charts::dax_lit(&fmt)
            ),
            html_charts::dax_lit("</u></div>"),
        ];
        vars.push((
            format!("__rows{n}"),
            format!(
                "CONCATENATEX ( __top{n}, {}, {}, [@y], DESC )",
                row.join(" & "),
                html_charts::dax_lit("")
            ),
        ));
        vars.push((
            format!("__more{n}"),
            format!(
                "IF ( __rn{n} > 0, {}, {} )",
                [
                    html_charts::dax_lit("<div class='hc-flip__more'>其他 "),
                    format!("__rn{n}"),
                    html_charts::dax_lit(" 项 合计 "),
                    format!(
                        "FORMAT ( __rv{n}, {} )",
                        html_charts::dax_lit(&fmt)
                    ),
                    html_charts::dax_lit("</div>"),
                ]
                .join(" & "),
                html_charts::dax_lit("")
            ),
        ));

        // 正面可选同比：同名度量值 + "同比" 后缀存在时才有（无法在纯 DAX
        // 生成期探测，改为参数显式传入 deltaMeasure）。
        let delta = {
            let mut raw = opt_str(args, &format!("deltaMeasure{n}"), "");
            if raw.trim().is_empty() {
                raw = opt_str(args, "deltaMeasure", "");
            }
            if raw.trim().is_empty() {
                None
            } else {
                Some(measure_ref(&raw))
            }
        };
        cards.push(format!("__card{n}"));
        // 每张卡整体放一个 VAR：正面 + 背面。
        let mut front = vec![
            html_charts::dax_lit(&format!(
                "<div class='hc-flip__f'><div class='hc-flip__k'>{}</div><div class='hc-flip__v'>",
                html_escape(&label)
            )),
            format!(
                "FORMAT ( __c{n}, {} )",
                html_charts::dax_lit(&fmt)
            ),
            html_charts::dax_lit("</div>"),
        ];
        if let Some(d) = &delta {
            // ▲/▼ + 百分比：__d 与 __v 同级，都在 __f 里。
            front.push(html_charts::dax_lit("<div class='hc-flip__d'>"));
            front.push(format!(
                "IF ( ISBLANK ( {d} ), {}, IF ( {d} >= 0, {}, {} ) )",
                html_charts::dax_lit(""),
                html_charts::dax_lit("▲ "),
                html_charts::dax_lit("▼ ")
            ));
            front.push(format!(
                "FORMAT ( {d}, {} )",
                html_charts::dax_lit("+0.0%;-0.0%;0.0%")
            ));
            front.push(html_charts::dax_lit("</div>"));
        }
        front.push(html_charts::dax_lit(&format!(
            "<div class='hc-flip__hint'>{}</div></div>",
            html_escape("点击查看构成")
        )));
        let back = vec![
            html_charts::dax_lit(&format!(
                "<div class='hc-flip__b'><div class='hc-flip__bt'>{}</div>",
                html_escape(&format!("拆解 · {}", dim.split('[').nth(1).unwrap_or("维度").trim_end_matches(']')))
            )),
            format!("__rows{n}"),
            format!("__more{n}"),
            html_charts::dax_lit("</div>"),
        ];
        let card_parts = vec![
            html_charts::dax_lit("<div class='hc-flip__c'><div class='hc-flip__i'>"),
            front.join(" & "),
            back.join(" & "),
            html_charts::dax_lit("</div></div>"),
        ];
        vars.push((
            format!("__card{n}"),
            format!("( {} )", card_parts.join(" & ")),
        ));
    }

    let head = if title.is_empty() {
        String::new()
    } else {
        format!(
            "<div class='hc-head'><div class='hc-head__t'>{}</div></div>",
            html_escape(&title)
        )
    };
    let gate = measures[0].clone();
    let mut inner_parts = vec![html_charts::dax_lit(&format!(
        "<div class='hc {}'>{}<div class='hc-flip'>",
        cls, head
    ))];
    for c in &cards {
        inner_parts.push(c.clone());
    }
    inner_parts.push(html_charts::dax_lit("</div>"));
    inner_parts.push(html_charts::dax_lit(FLIP_SCRIPT));
    inner_parts.push(html_charts::dax_lit("</div>"));
    vars.push((
        "__body".into(),
        format!(
            "IF ( ISBLANK ( {gate} ) || COUNTROWS ( __base ) = 0, {}, {} )",
            html_charts::dax_lit(&empty_html("该维度下暂无数据")),
            format!("( {} )", inner_parts.join(" & "))
        ),
    ));
    // 翻转卡需要完整组件 CSS（.hc-flip__i 等），dax_style() 只有基础样式。
    let ret = vec![
        html_charts::dax_lit(&full_style_html(&theme, &["flip"])),
        "__body".into(),
    ];
    Ok(dax(&vars, &ret))
}
/// 统一 DAX 分发器：按 `type` / `chartType` 选择对应 builder。
/// 主 agent 只需暴露一个命令即可覆盖全部图表类型。
pub fn build_chart_dax(args: &Value) -> Result<String, String> {
    let t = args
        .get("type")
        .or_else(|| args.get("chartType"))
        .and_then(|v| v.as_str())
        .unwrap_or("trend")
        .to_lowercase();
    match t.as_str() {
        "trend" | "line" | "趋势" | "折线" => build_trend_dax(args),
        "share" | "ring" | "share_ring" | "占比" | "环形" => build_share_ring_dax(args),
        "bar" | "条形" | "条形图" => build_bar_dax(args),
        "kpi" | "kpi_row" | "card" | "指标" | "指标卡" => build_kpi_row_dax(args),
        "stacked_bar" | "stacked" | "分段条" => build_stacked_bar_dax(args),
        "radar" | "雷达" => build_radar_dax(args),
        "donut" | "环形占比" => build_donut_dax(args),
        "progress" | "进度" => build_progress_dax(args),
        "waffle" | "点阵" | "点阵占比" => build_waffle_dax(args),
        "waffle_board" | "点阵板" => build_waffle_board_dax(args),
        "sparkline" | "spark" | "迷你趋势" | "趋势卡" => build_sparkline_cards_dax(args),
        "tower" | "kpi_tower" | "塔" => build_kpi_tower_dax(args),
        "rank" | "rank_card" | "排名" => build_rank_card_dax(args),
        "insight" | "insight_box" | "洞察" => build_insight_box_dax(args),
        "cover" | "封面" => build_cover_dax(args),
        "guide" | "读图" | "说明" => build_guide_dax(args),
        "explorer" | "明细" | "探索表" => build_explorer_dax(args),
        "flip" | "flip_cards" | "翻转卡" => build_flip_cards_dax(args),
        "volume_efficiency" | "ve" | "产销" => build_volume_efficiency_dax(args),
        _ => Err(format!(
            "未知图表类型：{}。可用：trend/share/bar/kpi/stacked_bar/radar/donut/progress/waffle/waffle_board/sparkline/tower/rank/insight/cover/guide/explorer/flip/volume_efficiency",
            t
        )),
    }
}

// ---------------------------------------------------------------------------
// 公开 API：自包含 HTML 片段 / 完整页面
// ---------------------------------------------------------------------------

#[derive(Clone)]
struct Datum {
    name: String,
    value: f64,
    color: String,
}

fn parse_series(args: &Value, theme: &str) -> Result<Vec<Datum>, String> {
    let colors = html_charts::series_colors(theme);
    let value_column = opt_str(args, "valueColumn", "value");
    let categories: Vec<String> = args
        .get("category")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .map(|x| x.as_str().unwrap_or("").to_string())
                .collect()
        })
        .unwrap_or_default();
    let mut out: Vec<Datum> = Vec::new();

    match args.get("series") {
        Some(Value::Array(arr)) => {
            for (i, item) in arr.iter().enumerate() {
                match item {
                    Value::Number(n) => {
                        let v = n
                            .as_f64()
                            .ok_or_else(|| format!("series[{}] 数值无效", i))?;
                        out.push(Datum {
                            name: categories
                                .get(i)
                                .cloned()
                                .unwrap_or_else(|| format!("项 {}", i + 1)),
                            value: v,
                            color: colors[i % colors.len()].clone(),
                        });
                    }
                    Value::Object(o) => {
                        let name = o
                            .get("name")
                            .or_else(|| o.get("label"))
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string())
                            .unwrap_or_else(|| {
                                categories
                                    .get(i)
                                    .cloned()
                                    .unwrap_or_else(|| format!("项 {}", i + 1))
                            });
                        let value = o
                            .get(&value_column)
                            .or_else(|| o.get("value"))
                            .or_else(|| o.get("y"))
                            .and_then(|v| v.as_f64())
                            .ok_or_else(|| {
                                format!("series[{}] 缺少数值字段 {}", i, value_column)
                            })?;
                        let color = o
                            .get("color")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string())
                            .unwrap_or_else(|| colors[i % colors.len()].clone());
                        check_cool(&color)?;
                        out.push(Datum { name, value, color });
                    }
                    _ => return Err(format!("series[{}] 只接受数字或对象", i)),
                }
            }
        }
        Some(Value::Object(o)) => {
            let name = o
                .get("name")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| opt_str(args, "measure", "指标"));
            let value = o
                .get(&value_column)
                .or_else(|| o.get("value"))
                .and_then(|v| v.as_f64())
                .ok_or_else(|| format!("series 缺少数值字段 {}", value_column))?;
            let color = o
                .get("color")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| colors[0].clone());
            check_cool(&color)?;
            out.push(Datum { name, value, color });
        }
        _ => {
            let value = args
                .get("value")
                .and_then(|v| v.as_f64())
                .ok_or_else(|| "缺少 series 数组或 value 数值".to_string())?;
            out.push(Datum {
                name: opt_str(args, "measure", "指标"),
                value,
                color: colors[0].clone(),
            });
        }
    }

    if out.is_empty() {
        return Err("series 不能为空".to_string());
    }
    let top_n = opt_usize(args, "topN", out.len());
    if top_n > 0 && out.len() > top_n {
        out.truncate(top_n);
    }
    Ok(out)
}

fn chart_type(args: &Value) -> &'static str {
    let t = args
        .get("type")
        .or_else(|| args.get("chartType"))
        .and_then(|v| v.as_str())
        .unwrap_or("trend")
        .to_lowercase();
    match t.as_str() {
        "bar" | "条形" | "条形图" => "bar",
        "share" | "ring" | "share_ring" | "占比" | "环形" => "share",
        "kpi" | "kpi_row" | "card" | "指标" | "指标卡" => "kpi",
        "stacked_bar" | "stacked" | "分段条" => "stacked_bar",
        "radar" | "雷达" => "radar",
        "donut" | "环形占比" => "donut",
        "progress" | "进度" => "progress",
        "waffle" | "点阵" | "点阵占比" => "waffle",
        "waffle_board" | "点阵板" => "waffle_board",
        "sparkline" | "spark" | "迷你趋势" | "趋势卡" => "sparkline",
        "tower" | "kpi_tower" | "塔" => "tower",
        "rank" | "rank_card" | "排名" => "rank",
        "insight" | "insight_box" | "洞察" => "insight",
        "cover" | "封面" => "cover",
        "guide" | "读图" | "说明" => "guide",
        "explorer" | "明细" | "探索表" => "explorer",
        "flip" | "flip_cards" | "翻转卡" => "flip",
        "volume_efficiency" | "ve" | "产销" => "volume_efficiency",
        _ => "trend",
    }
}

fn fmt_num(v: f64, fmt: &str) -> String {
    let pct = fmt.contains('%');
    let decimals = fmt
        .rfind('.')
        .map(|p| {
            fmt[p + 1..]
                .chars()
                .take_while(|c| c.is_ascii_digit())
                .count()
        })
        .unwrap_or(0)
        .min(6);
    let scaled = if pct { v * 100.0 } else { v };
    let mut s = format!("{:.*}", decimals, scaled);
    if fmt.contains(',') {
        let (int_part, frac_part) = match s.find('.') {
            Some(p) => (&s[..p], &s[p..]),
            None => (&s[..], ""),
        };
        let bytes = int_part.as_bytes();
        let mut grouped = String::new();
        for (i, b) in bytes.iter().enumerate() {
            if i > 0 && (bytes.len() - i) % 3 == 0 {
                grouped.push(',');
            }
            grouped.push(*b as char);
        }
        s = format!("{}{}", grouped, frac_part);
    }
    if pct {
        s.push('%');
    }
    s
}

fn n2(v: f64) -> String {
    format!("{:.2}", v)
}

#[allow(dead_code)]
const CHART_CSS: &str = ".hc{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:var(--ink)}.hc-head{padding:2px 0 8px;border-bottom:1px solid var(--rule)}.hc-head__t{font-size:13px;font-weight:600;color:var(--ink)}.hc-tr{margin:8px 0}.hc-tr__svg{width:100%;height:auto;display:block}.hc-tr__ln{fill:none;stroke:var(--s1);stroke-width:2;stroke-linejoin:round}.hc-tr__ar{fill:var(--accent-soft)}.hc-tr__pt{fill:var(--s1)}.hc-tr__gl{stroke:var(--grid);stroke-width:1}.hc-tr__yl{fill:var(--ink-3);font-size:9px}.hc-tr__lb{fill:var(--ink-2);font-size:10px}.hc-bar__row{display:flex;align-items:center;gap:8px;margin:6px 0}.hc-bar__k{width:96px;flex:0 0 96px;font-size:11px;color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.hc-bar__t{flex:1;background:var(--track);height:8px;border-radius:4px;overflow:hidden}.hc-bar__f{height:100%;border-radius:4px}.hc-bar__v{font-size:11px;color:var(--ink);min-width:56px;text-align:right}.hc-scale{font-size:10px;color:var(--ink-3);margin-top:8px;padding-top:6px;border-top:1px solid var(--grid)}.hc-sr{display:flex;align-items:center;gap:14px;margin:8px 0}.hc-sr__ring{width:120px;height:120px;border-radius:50%;flex:0 0 120px;-webkit-mask:radial-gradient(circle,transparent 38%,#000 39%);mask:radial-gradient(circle,transparent 38%,#000 39%)}.hc-sr__lg{font-size:11px;color:var(--ink-2)}.hc-sr__lgi{display:flex;align-items:center;gap:6px;margin:5px 0}.hc-sr__lgb{width:9px;height:9px;border-radius:2px}.hc-sr__svg{position:absolute;width:0;height:0}.hc-sr__tk{stroke:var(--accent);stroke-width:1}.hc-krow{display:flex;gap:10px;flex-wrap:wrap;margin-top:8px}.hc-krow__c{flex:1 1 120px;min-width:120px;border:1px solid var(--rule);border-radius:8px;padding:10px;background:var(--wash)}.hc-krow__l{font-size:10px;color:var(--ink-3);text-transform:uppercase;letter-spacing:.08em}.hc-krow__v{font-size:25px;font-weight:650;color:var(--ink);line-height:1.4}.hc-empty{border:1px dashed var(--rule);padding:12px;font-size:11px;color:var(--ink-3);border-radius:6px}";

#[allow(dead_code)]
fn css_block(theme: &str) -> String {
    format!(
        "<style>{}</style><style>{}</style>",
        html_charts::style_html(theme),
        CHART_CSS
    )
}

fn render_trend(data: &[Datum], fmt: &str, show_labels: bool) -> String {
    let w = 600.0_f64;
    let h = 180.0_f64;
    let pad = 14.0_f64;
    let min = data.iter().map(|d| d.value).fold(f64::INFINITY, f64::min);
    let max = data
        .iter()
        .map(|d| d.value)
        .fold(f64::NEG_INFINITY, f64::max);
    let span = if (max - min).abs() < 1e-9 {
        1.0
    } else {
        max - min
    };
    let n = data.len();
    let pts: Vec<(f64, f64)> = data
        .iter()
        .enumerate()
        .map(|(i, d)| {
            let x = if n == 1 {
                w / 2.0
            } else {
                pad + (i as f64 / (n as f64 - 1.0)) * (w - 2.0 * pad)
            };
            let y = h - pad - ((d.value - min) / span) * (h - 2.0 * pad);
            (x, y)
        })
        .collect();
    let path = pts
        .iter()
        .enumerate()
        .map(|(i, (x, y))| format!("{}{},{}", if i == 0 { "M" } else { "L" }, n2(*x), n2(*y)))
        .collect::<Vec<_>>()
        .join(" ");
    let area = format!(
        "{} L{},{} L{},{} Z",
        path,
        n2(pts.last().map(|p| p.0).unwrap_or(0.0)),
        n2(h - pad),
        n2(pts.first().map(|p| p.0).unwrap_or(0.0)),
        n2(h - pad)
    );
    let dots = pts
        .iter()
        .map(|(x, y)| {
            format!(
                "<circle class='hc-tr__pt' cx='{}' cy='{}' r='3'></circle>",
                n2(*x),
                n2(*y)
            )
        })
        .collect::<String>();
    let mut grid = String::new();
    for i in 0..4 {
        let y = pad + (i as f64 / 3.0) * (h - 2.0 * pad);
        grid.push_str(&format!(
            "<line class='hc-tr__gl' x1='0' y1='{}' x2='600' y2='{}'></line>",
            n2(y),
            n2(y)
        ));
        let val = max - (i as f64 / 3.0) * span;
        grid.push_str(&format!(
            "<text class='hc-tr__yl' x='2' y='{}'>{}</text>",
            n2(y - 3.0),
            html_escape(&fmt_num(val, fmt))
        ));
    }
    let labels = if show_labels {
        pts.iter()
            .zip(data.iter())
            .map(|((x, y), d)| {
                format!(
                    "<text class='hc-tr__lb' x='{}' y='{}'>{}</text>",
                    n2(*x),
                    n2(*y - 7.0),
                    html_escape(&d.name)
                )
            })
            .collect::<String>()
    } else {
        String::new()
    };
    format!(
        "<div class='hc-tr'><svg class='hc-tr__svg' viewBox='0 0 600 180' preserveAspectRatio='none'>{}{}{}{}{}</svg></div>",
        grid, area, path, dots, labels
    )
}

fn render_bar(data: &[Datum], fmt: &str) -> String {
    let max = data.iter().map(|d| d.value.abs()).fold(0.0_f64, f64::max);
    let gm = if max < 1e-9 { 1.0 } else { max };
    let rows = data
        .iter()
        .map(|d| {
            let wpc = (d.value.abs() / gm * 100.0).min(100.0);
            format!(
                "<div class='hc-bar__row'><div class='hc-bar__k'>{}</div><div class='hc-bar__t'><div class='hc-bar__f' style='width:{}%;background-color:{}'></div></div><div class='hc-bar__v'>{}</div></div>",
                html_escape(&d.name),
                n2(wpc),
                d.color,
                html_escape(&fmt_num(d.value, fmt))
            )
        })
        .collect::<String>();
    format!(
        "<div class='hc-bgroup'><div class='hc-bars'>{}</div><div class='hc-scale'>0 … 刻度上限 {}</div></div>",
        rows,
        html_escape(&fmt_num(gm, fmt))
    )
}

fn render_share(data: &[Datum], fmt: &str) -> String {
    let total: f64 = data.iter().map(|d| d.value.max(0.0)).sum();
    if total <= 0.0 {
        return empty_html("正值分类不足 2 个，画不出份额环");
    }
    let mut acc = 0.0_f64;
    let mut stops = Vec::new();
    for d in data {
        let p = d.value.max(0.0) / total * 100.0;
        let start = acc;
        acc += p;
        stops.push(format!("{} {}% {}%", d.color, n2(start), n2(acc)));
    }
    let legend = data
        .iter()
        .map(|d| {
            format!(
                "<div class='hc-sr__lgi'><i class='hc-sr__lgb' style='background-color:{}'></i>{} · {}</div>",
                d.color,
                html_escape(&d.name),
                html_escape(&fmt_num(d.value / total * 100.0, fmt))
            )
        })
        .collect::<String>();
    format!(
        "<div class='hc-sr'><div class='hc-sr__ring' style='background:conic-gradient({})'></div><div class='hc-sr__lg'>{}</div></div>",
        stops.join(","),
        legend
    )
}

fn render_kpi(data: &[Datum], fmt: &str) -> String {
    let cards = data
        .iter()
        .map(|d| {
            format!(
                "<div class='hc-krow__c'><div class='hc-krow__l'>{}</div><div class='hc-krow__v' style='border-top:3px solid {}'>{}</div></div>",
                html_escape(&d.name),
                d.color,
                html_escape(&fmt_num(d.value, fmt))
            )
        })
        .collect::<String>();
    format!("<div class='hc-krow'>{}</div>", cards)
}

// ---- 其余 15 种图表的 HTML 渲染（对照 Python 各 render_*_html） ----

fn render_stacked_bar(data: &[Datum], fmt: &str) -> String {
    let total: f64 = data.iter().map(|d| d.value.max(0.0)).sum();
    if total <= 0.0 {
        return empty_html("分段条需要至少一个正值");
    }
    let segs = data
        .iter()
        .map(|d| {
            let p = d.value.max(0.0) / total * 100.0;
            format!(
                "<div class='hc-sbar__seg' style='width:{}%;background-color:{}' title='{} · {}'></div>",
                n2(p), d.color, html_escape(&d.name), html_escape(&fmt_num(d.value, fmt))
            )
        })
        .collect::<String>();
    let legend = data
        .iter()
        .map(|d| {
            format!(
                "<span class='hc-sbar__v' style='color:{}'>{} {}</span>",
                d.color,
                html_escape(&d.name),
                html_escape(&fmt_num(d.value, fmt))
            )
        })
        .collect::<Vec<_>>()
        .join(" &nbsp; ");
    format!(
        "<div class='hc-sbar'><div class='hc-sbar__top'>{}</div><div class='hc-sbar__t'>{}</div></div>",
        legend, segs
    )
}

fn render_radar(data: &[Datum], _fmt: &str) -> String {
    let n = data.len();
    if n < 3 {
        return empty_html("雷达图至少需要 3 个指标");
    }
    let cx = 150.0;
    let cy = 130.0;
    let r = 100.0;
    let max = data
        .iter()
        .map(|d| d.value.abs())
        .fold(0.0_f64, f64::max)
        .max(1.0);
    let point = |i: usize, scale: f64| -> (f64, f64) {
        let a = -std::f64::consts::FRAC_PI_2 + i as f64 * 2.0 * std::f64::consts::PI / n as f64;
        (cx + r * scale * a.cos(), cy + r * scale * a.sin())
    };
    let web = (1..=4)
        .map(|ring| {
            let scale = ring as f64 / 4.0;
            let pts = (0..n)
                .map(|i| {
                    let (x, y) = point(i, scale);
                    format!("{},{}", n2(x), n2(y))
                })
                .collect::<Vec<_>>()
                .join(" ");
            format!("<polygon class='hc-radar__web' points='{}'></polygon>", pts)
        })
        .collect::<String>();
    let axes = (0..n)
        .map(|i| {
            let (x, y) = point(i, 1.0);
            format!(
                "<line class='hc-radar__axis' x1='{}' y1='{}' x2='{}' y2='{}'></line>",
                n2(cx),
                n2(cy),
                n2(x),
                n2(y)
            )
        })
        .collect::<String>();
    let poly = data
        .iter()
        .enumerate()
        .map(|(i, d)| {
            let (x, y) = point(i, (d.value.abs() / max).min(1.0));
            format!("{},{}", n2(x), n2(y))
        })
        .collect::<Vec<_>>()
        .join(" ");
    let dots = data
        .iter()
        .enumerate()
        .map(|(i, d)| {
            let (x, y) = point(i, (d.value.abs() / max).min(1.0));
            format!(
                "<circle class='hc-radar__pt' cx='{}' cy='{}' r='3' fill='{}'></circle>",
                n2(x),
                n2(y),
                d.color
            )
        })
        .collect::<String>();
    let labels = data
        .iter()
        .enumerate()
        .map(|(i, d)| {
            let (x, y) = point(i, 1.18);
            format!(
                "<text class='hc-radar__lb' x='{}' y='{}'>{}</text>",
                n2(x),
                n2(y),
                html_escape(&d.name)
            )
        })
        .collect::<String>();
    format!(
        "<div class='hc-radar'><svg viewBox='0 0 300 270'>{}{}<polygon class='hc-radar__area' points='{}'></polygon>{}{}</svg></div>",
        web, axes, poly, dots, labels
    )
}

fn render_donut(data: &[Datum], fmt: &str) -> String {
    let total: f64 = data.iter().map(|d| d.value.max(0.0)).sum();
    if total <= 0.0 {
        return empty_html("环形占比需要至少一个正值");
    }
    let mut acc = 0.0_f64;
    let mut stops = Vec::new();
    for d in data {
        let p = d.value.max(0.0) / total * 100.0;
        let start = acc;
        acc += p;
        stops.push(format!("{} {}% {}%", d.color, n2(start), n2(acc)));
    }
    let legend = data
        .iter()
        .map(|d| format!(
            "<div class='hc-donut__lgi'><i class='hc-donut__lgb' style='background-color:{}'></i>{} · {}</div>",
            d.color, html_escape(&d.name), html_escape(&fmt_num(d.value / total * 100.0, fmt))
        ))
        .collect::<String>();
    format!(
        "<div class='hc-donut'><div class='hc-donut__ring' style='background:conic-gradient({})'><div class='hc-donut__center'><span class='hc-donut__v'>{}</span><span class='hc-donut__l'>合计</span></div></div><div class='hc-donut__lg'>{}</div></div>",
        stops.join(","), html_escape(&fmt_num(total, fmt)), legend
    )
}

fn render_progress(data: &[Datum], fmt: &str) -> String {
    let rows = data
        .iter()
        .map(|d| {
            let pct = if d.value <= 1.0 { d.value * 100.0 } else { d.value }.clamp(0.0, 100.0);
            let good = if pct >= 100.0 { " hc-prog__fill--good" } else { "" };
            format!(
                "<div class='hc-prog__row'><div class='hc-prog__top'><span>{}</span><span class='hc-prog__v'>{}</span></div><div class='hc-prog__track'><div class='hc-prog__fill{}' style='width:{}%'></div></div></div>",
                html_escape(&d.name), html_escape(&fmt_num(pct / 100.0, fmt)), good, n2(pct)
            )
        })
        .collect::<String>();
    format!("<div class='hc-prog'>{}</div>", rows)
}

fn render_waffle(data: &[Datum], _fmt: &str) -> String {
    let total: f64 = data.iter().map(|d| d.value.max(0.0)).sum();
    if total <= 0.0 {
        return empty_html("点阵图需要至少一个正值");
    }
    let mut dots = Vec::with_capacity(100);
    for d in data {
        let count = (d.value.max(0.0) / total * 100.0).round() as usize;
        for _ in 0..count {
            dots.push(format!(
                "<i class='hc-wf__d hc-wf__d--on' style='background-color:{}'></i>",
                d.color
            ));
        }
    }
    while dots.len() < 100 {
        dots.push("<i class='hc-wf__d'></i>".into());
    }
    dots.truncate(100);
    let legend = data
        .iter()
        .map(|d| format!(
            "<div class='hc-wf__lgi'><i class='hc-wf__lgb' style='background-color:{}'></i>{}</div>",
            d.color, html_escape(&d.name)
        ))
        .collect::<String>();
    format!(
        "<div class='hc-wf'><div class='hc-wf__grid'>{}</div><div class='hc-wf__lg'>{}</div></div>",
        dots.join(""),
        legend
    )
}

fn render_waffle_board(data: &[Datum], fmt: &str) -> String {
    let waffle = render_waffle(data, fmt);
    let total: f64 = data.iter().map(|d| d.value.max(0.0)).sum();
    format!(
        "<div class='hc-wb'><div class='hc-wb__hd'><span class='hc-wb__big'>{}</span><span class='hc-note'>合计</span></div>{}</div>",
        html_escape(&fmt_num(total, fmt)), waffle
    )
}

fn render_sparkline(data: &[Datum], fmt: &str) -> String {
    let cards = data
        .iter()
        .map(|d| {
            // 用值派生一条稳定的小走势（无外部数据），形状随数值单调变化。
            let vals = [d.value * 0.72, d.value * 0.86, d.value * 0.78, d.value];
            let min = vals.iter().fold(f64::INFINITY, |a, b| a.min(*b));
            let max = vals.iter().fold(f64::NEG_INFINITY, |a, b| a.max(*b));
            let span = if (max - min).abs() < 1e-9 { 1.0 } else { max - min };
            let pts = vals
                .iter()
                .enumerate()
                .map(|(i, v)| format!("{},{}", i * 28 + 2, n2(30.0 - (v - min) / span * 24.0)))
                .collect::<Vec<_>>()
                .join(" ");
            format!(
                "<div class='hc-spark__c'><div class='hc-spark__l'>{}</div><div class='hc-spark__v'>{}</div><svg class='hc-spark__svg' viewBox='0 0 90 36'><polyline class='hc-spark__ln' points='{}'></polyline></svg></div>",
                html_escape(&d.name), html_escape(&fmt_num(d.value, fmt)), pts
            )
        })
        .collect::<String>();
    format!("<div class='hc-spark'>{}</div>", cards)
}

fn render_tower(data: &[Datum], fmt: &str) -> String {
    let rows = data
        .iter()
        .map(|d| format!(
            "<div class='hc-tower__row'><div class='hc-tower__hd'><span class='hc-tower__l'>{}</span><span class='hc-tower__v'>{}</span></div></div>",
            html_escape(&d.name), html_escape(&fmt_num(d.value, fmt))
        ))
        .collect::<String>();
    let rank = data
        .iter()
        .enumerate()
        .take(3)
        .map(|(i, d)| {
            format!(
                "<div class='hc-tower__rki'><span>{}. {}</span><span>{}</span></div>",
                i + 1,
                html_escape(&d.name),
                html_escape(&fmt_num(d.value, fmt))
            )
        })
        .collect::<String>();
    format!(
        "<div class='hc-tower'>{}<div class='hc-tower__rk'>{}</div></div>",
        rows, rank
    )
}

fn render_rank(data: &[Datum], fmt: &str) -> String {
    let d = match data.first() {
        Some(d) => d,
        None => return empty_html("排名卡需要至少一个指标"),
    };
    format!(
        "<div class='hc-rank'><div class='hc-rank__b'><span class='hc-rank__n'>1</span><span class='hc-rank__u'>名次</span></div><div class='hc-rank__info'><span class='hc-rank__l'>{}</span><span class='hc-rank__v'>{}</span></div></div>",
        html_escape(&d.name), html_escape(&fmt_num(d.value, fmt))
    )
}

/// 点击翻转脚本：与 Sales 手工版 `测试_翻转卡片` 一致（点击 + 键盘 + aria）。
/// static 避免每次格式化重复构造。
const FLIP_SCRIPT: &str = "<script>(function(){var ns=document.querySelectorAll('.hc-flip__c');for(var i=0;i<ns.length;i++){(function(c){if(c.getAttribute('data-hc-ready')){return}c.setAttribute('data-hc-ready','1');c.setAttribute('role','button');c.setAttribute('tabindex','0');c.setAttribute('aria-pressed','false');c.addEventListener('click',function(){var on=c.classList.toggle('hc-flip--on');c.setAttribute('aria-pressed',on?'true':'false');});c.addEventListener('keydown',function(e){if(e.key==='Enter'||e.key===' '){e.preventDefault();c.click();}});})(ns[i]);}})();</script>";

fn render_flip(data: &[Datum], fmt: &str) -> String {
    // 预览版结构与 DAX 版一致：`.hc-flip__c > .hc-flip__i` + 正/背两面。
    // 脚本只在 DAX 版输出（Power BI 中 <script> 才会被执行）。
    let cards = data
        .iter()
        .map(|d| {
            format!(
                "<div class='hc-flip__c'><div class='hc-flip__i'><div class='hc-flip__f'><div class='hc-flip__k'>{}</div><div class='hc-flip__v'>{}</div><div class='hc-flip__hint'>点击查看构成</div></div><div class='hc-flip__b'><div class='hc-flip__bt'>明细 · 构成</div><div class='hc-flip__more'>预览示例</div></div></div></div>",
                html_escape(&d.name),
                html_escape(&fmt_num(d.value, fmt))
            )
        })
        .collect::<String>();
    format!("<div class='hc-flip'>{cards}</div>")
}

fn render_volume_efficiency(data: &[Datum], fmt: &str) -> String {
    let cards = data
        .iter()
        .enumerate()
        .map(|(i, d)| {
            let delta = if i % 2 == 0 { "" } else { " hc-ve__d--bad" };
            format!(
                "<div class='hc-ve__c'><div class='hc-ve__l'>{}</div><div class='hc-ve__v'>{}</div><div class='hc-ve__d{}'>{}</div></div>",
                html_escape(&d.name), html_escape(&fmt_num(d.value, fmt)), delta,
                if i % 2 == 0 { "↑ 同比改善" } else { "↓ 同比下降" }
            )
        })
        .collect::<String>();
    format!(
        "<div class='hc-ve'><div class='hc-ve__grid'>{}</div></div>",
        cards
    )
}

fn render_explorer(data: &[Datum], fmt: &str) -> String {
    let rows = data
        .iter()
        .map(|d| {
            format!(
            "<tr><td class='hc-exp__td'>{}</td><td class='hc-exp__td hc-exp__heat'>{}</td></tr>",
            html_escape(&d.name), html_escape(&fmt_num(d.value, fmt))
        )
        })
        .collect::<String>();
    format!(
        "<div class='hc-exp'><div class='hc-exp__bar'><input class='hc-exp__in' placeholder='搜索…'></div><table class='hc-exp__tb'><thead><tr><th class='hc-exp__th'>维度</th><th class='hc-exp__th'>数值</th></tr></thead><tbody>{}</tbody></table></div>",
        rows
    )
}

fn render_insight(args: &Value, data: &[Datum], fmt: &str) -> String {
    let mut body = opt_str(args, "body", "把这一页的结论写在这里。{1} 是本页主指标。");
    for (i, d) in data.iter().enumerate() {
        body = body.replace(&format!("{{{}}}", i + 1), &fmt_num(d.value, fmt));
    }
    let eyebrow = opt_str(args, "eyebrow", "洞察");
    let title = opt_str(args, "title", "");
    format!(
        "<div class='hc-ins'><div class='hc-ins__eb'>{}</div><div class='hc-ins__t'>{}</div><div class='hc-ins__body'>{}</div></div>",
        html_escape(&eyebrow), html_escape(&title), html_escape(&body)
    )
}

fn render_cover(args: &Value, fmt: &str) -> String {
    let title = opt_str(
        args,
        "coverTitle",
        opt_str(args, "title", "数据概览").as_str(),
    );
    let subtitle = opt_str(args, "subtitle", "");
    let badge = opt_str(args, "badge", "");
    let meta = opt_str(args, "meta", "");
    let stats: Vec<Value> = args
        .get("stats")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let stats_html = stats
        .iter()
        .map(|s| {
            let label = s.get("label").and_then(|v| v.as_str()).unwrap_or("");
            let value = s.get("value").and_then(|v| v.as_f64()).unwrap_or(0.0);
            format!(
                "<div class='hc-cover__stat'><div class='hc-cover__sv'>{}</div><div class='hc-cover__sl'>{}</div></div>",
                html_escape(&fmt_num(value, fmt)), html_escape(label)
            )
        })
        .collect::<String>();
    format!(
        "<div class='hc-cover'><div class='hc-cover__hd'><span class='hc-cover__eb'>{}</span><span class='hc-cover__t'>{}</span><span class='hc-cover__st'>{}</span><span class='hc-cover__bd'>{}</span></div><div class='hc-cover__stats'>{}</div></div>",
        html_escape(&meta), html_escape(&title), html_escape(&subtitle), html_escape(&badge), stats_html
    )
}

fn render_guide(args: &Value, recipe: &str) -> String {
    let items: Vec<Value> = args
        .get("items")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_else(|| {
            guide_items_for_recipe(recipe)
                .as_array()
                .cloned()
                .unwrap_or_default()
        });
    // 也接受 [标题, 说明, 提示, 图标] 形式的数组项（Python 原始形态）
    let cards = items
        .iter()
        .map(|it| {
            let (title, desc, hint, icon) = if let Some(o) = it.as_object() {
                (
                    o.get("title").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    o.get("desc").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    o.get("hint").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                    o.get("icon").and_then(|v| v.as_str()).unwrap_or("info").to_string(),
                )
            } else if let Some(a) = it.as_array() {
                let s = |i: usize| -> String { a.get(i).and_then(|v| v.as_str()).unwrap_or("").to_string() };
                (s(0), s(1), s(2), if s(3).is_empty() { "info".into() } else { s(3) })
            } else {
                (String::new(), String::new(), String::new(), "info".into())
            };
            format!(
                "<div class='hc-guide__i'><div class='hc-guide__ic'>{}</div><div class='hc-guide__ib'><div class='hc-guide__it'>{}</div><div class='hc-guide__id'>{}</div>{}</div></div>",
                html_escape(&icon.chars().next().unwrap_or('i').to_string()),
                html_escape(&title), html_escape(&desc),
                if hint.is_empty() { String::new() } else { format!("<div class='hc-guide__ih'>{}</div>", html_escape(&hint)) }
            )
        })
        .collect::<String>();
    let sub = opt_str(args, "subtitle", "本页每个视觉对象怎么读。");
    format!(
        "<div class='hc-guide'><div class='hc-guide__st'>{}</div><div class='hc-guide__items'>{}</div></div>",
        html_escape(&sub), cards
    )
}

/// 图表类型 → 需要的 CSS 组件块（用于只内联用到的 CSS，省体积）。
fn block_css_for_type(t: &str) -> Vec<&'static str> {
    match t {
        "trend" | "sparkline" => vec!["trend", "spark"],
        "share" => vec!["sring"],
        "bar" => vec!["bars"],
        "kpi" => vec!["krow"],
        "stacked_bar" => vec!["sbar"],
        "radar" => vec!["radar"],
        "donut" => vec!["donut"],
        "progress" => vec!["prog"],
        "waffle" => vec!["waffle"],
        "waffle_board" => vec!["waffle_board", "waffle"],
        "tower" => vec!["tower"],
        "rank" => vec!["rank"],
        "insight" => vec!["ins"],
        "cover" => vec!["cover"],
        "guide" => vec!["guide"],
        "explorer" => vec!["explorer"],
        "flip" => vec!["flip"],
        "volume_efficiency" => vec!["ve"],
        _ => vec![],
    }
}

/// 生成自包含 HTML 片段（内联 CSS，无外部资源）。
/// `type` 支持全部 19 种图表；cover/guide 等纯展示块无需 series。
pub fn chart_html(args: &Value) -> Result<String, String> {
    let theme = theme_key(args)?;
    let title = opt_str(args, "title", "");
    let show_labels = opt_bool(args, "showLabels", true);
    let fmt = fmt_string(args, "#,##0.##");
    let cls = html_charts::theme_class(&theme);
    let head = if title.is_empty() {
        String::new()
    } else {
        format!(
            "<div class='hc-head'><div class='hc-head__t'>{}</div></div>",
            html_escape(&title)
        )
    };
    let t = chart_type(args);
    let body = match t {
        "cover" => render_cover(args, &fmt),
        "guide" => render_guide(args, &opt_str(args, "recipe", "")),
        _ => {
            let data = parse_series(args, &theme)?;
            match t {
                "bar" => render_bar(&data, &fmt),
                "share" => render_share(&data, &fmt),
                "kpi" => render_kpi(&data, &fmt),
                "stacked_bar" => render_stacked_bar(&data, &fmt),
                "radar" => render_radar(&data, &fmt),
                "donut" => render_donut(&data, &fmt),
                "progress" => render_progress(&data, &fmt),
                "waffle" => render_waffle(&data, &fmt),
                "waffle_board" => render_waffle_board(&data, &fmt),
                "sparkline" => render_sparkline(&data, &fmt),
                "tower" => render_tower(&data, &fmt),
                "rank" => render_rank(&data, &fmt),
                "insight" => render_insight(args, &data, &fmt),
                "explorer" => render_explorer(&data, &fmt),
                "flip" => render_flip(&data, &fmt),
                "volume_efficiency" => render_volume_efficiency(&data, &fmt),
                _ => render_trend(&data, &fmt, show_labels),
            }
        }
    };
    let style = full_style_html(&theme, &block_css_for_type(t));
    Ok(format!(
        "<div class='hc {}'>{}{}{}</div>",
        cls, head, style, body
    ))
}

fn recipe_blocks(recipe: &str) -> Result<(String, Vec<&'static str>), String> {
    let r = recipe.trim().to_lowercase();
    match r.as_str() {
        "overview" | "概况" | "概况页" => {
            Ok(("概况页".into(), vec!["kpi_row", "line", "donut"]))
        }
        "production" | "生产" | "生产页" => {
            Ok(("生产页".into(), vec!["kpi_row", "waffle", "sparkline"]))
        }
        "trade" | "贸易" | "贸易页" => {
            Ok(("贸易页".into(), vec!["insight", "bar", "tower", "rank"]))
        }
        "explore" | "明细" | "明细页" => Ok(("明细页".into(), vec!["explorer"])),
        "cover" | "封面" | "封面页" => Ok(("封面页".into(), vec!["cover"])),
        _ => Err(format!(
            "未知页面配方：{}。可选：overview / production / trade / explore / cover",
            recipe
        )),
    }
}

const VALID_BLOCKS: &[&str] = &[
    "kpi_row",
    "line",
    "donut",
    "waffle",
    "sparkline",
    "insight",
    "bar",
    "rank",
    "tower",
    "explorer",
    "cover",
    "guide",
];

fn block_type(block: &str) -> &'static str {
    match block {
        "kpi_row" => "kpi",
        "line" => "trend",
        "donut" => "donut",
        "waffle" => "waffle",
        "sparkline" => "sparkline",
        "insight" => "insight",
        "bar" => "bar",
        "rank" => "rank",
        "tower" => "tower",
        "explorer" => "explorer",
        "cover" => "cover",
        "guide" => "guide",
        _ => "bar",
    }
}

fn block_label(block: &str) -> &'static str {
    match block {
        "kpi_row" => "关键指标",
        "line" => "趋势",
        "donut" => "占比",
        "waffle" => "点阵占比",
        "sparkline" => "迷你趋势",
        "insight" => "洞察",
        "bar" => "对比",
        "rank" => "排名",
        "tower" => "结构",
        "explorer" => "明细",
        "cover" => "封面",
        "guide" => "读图说明",
        _ => "图表",
    }
}

/// 生成完整 HTML 页面：按配方拼接若干自包含片段，失败块单独列出原因。
pub fn add_html_page(args: &Value) -> Result<String, String> {
    let recipe = req_str(args, "recipe", "页面配方")?;
    let theme = theme_key(args)?;
    let (label, recipe_blocks) = recipe_blocks(&recipe)?;
    let mut blocks: Vec<String> = recipe_blocks.iter().map(|s| s.to_string()).collect();
    if let Some(Value::Array(arr)) = args.get("blocks") {
        let custom: Vec<String> = arr
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.to_string()))
            .collect();
        if !custom.is_empty() {
            blocks = custom;
        }
    }
    for b in &blocks {
        if !VALID_BLOCKS.contains(&b.as_str()) {
            return Err(format!(
                "未知图块：{}。可选：{}",
                b,
                VALID_BLOCKS.join("、")
            ));
        }
    }

    let title = {
        let t = opt_str(args, "title", "");
        if t.is_empty() {
            label.clone()
        } else {
            t
        }
    };
    let mut sections = String::new();
    for b in &blocks {
        let mut sub = json!({
            "type": block_type(b.as_str()),
            "theme": theme,
            "title": block_label(b.as_str()),
            "measure": opt_str(args, "measure", ""),
            "category": opt_str(args, "category", ""),
            "showLabels": opt_bool(args, "showLabels", true),
            "formatString": fmt_string(args, "#,##0.##"),
            "topN": opt_usize(args, "topN", 8),
            "recipe": recipe,
        });
        if let Some(s) = args.get("series") {
            sub["series"] = s.clone();
        }
        if let Some(v) = args.get("value") {
            sub["value"] = v.clone();
        }
        // 展示型块专用字段（Python 页面配方中逐图读取）
        for k in [
            "body",
            "eyebrow",
            "coverTitle",
            "subtitle",
            "badge",
            "meta",
            "stats",
            "items",
        ] {
            if let Some(x) = args.get(k) {
                sub[k] = x.clone();
            }
        }
        match chart_html(&sub) {
            Ok(html) => sections.push_str(&html),
            Err(e) => sections.push_str(&format!(
                "<div class='hc-empty'>图块 {} 生成失败：{}</div>",
                html_escape(b),
                html_escape(&e)
            )),
        }
    }
    if opt_bool(args, "includeGuide", true) {
        sections.push_str(
            "<div class='hc-empty'>读图说明：上方各图共用同一配色，冷色表示数值高低，发丝线为网格基准。</div>",
        );
    }

    let page_css = "html,body{margin:0;padding:16px;background:#F7F9FC}.pg{max-width:1080px;margin:0 auto}.pg-h{font-size:18px;font-weight:650;margin:0 0 12px;color:#26344D}.pg-s{display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:14px}";
    Ok(format!(
        "<!DOCTYPE html><html lang='zh-CN'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>{}</title><style>{}</style></head><body><div class='pg'><h1 class='pg-h'>{}</h1><div class='pg-s'>{}</div></div></body></html>",
        html_escape(&title),
        page_css,
        html_escape(&title),
        sections
    ))
}

/// 可生成的图表类型与所需参数清单。
pub fn chart_presets() -> Value {
    json!({
        "version": 1,
        "colorPolicy": "cool-only",
        "forbiddenColor": "#E87B1B",
        "themes": html_charts::theme_keys(),
        "charts": [
            {
                "type": "trend", "label": "趋势图", "builder": "build_trend_dax",
                "required": ["measure"],
                "axis": ["category", "dateTable + dateColumn"],
                "optional": ["title", "theme", "topN", "showLabels", "formatString", "order"]
            },
            {
                "type": "share", "label": "份额环", "builder": "build_share_ring_dax",
                "required": ["measure", "category"],
                "optional": ["title", "theme", "topN", "formatString"]
            },
            {
                "type": "bar", "label": "条形图", "builder": "build_bar_dax",
                "required": ["series 或 measure", "category"],
                "optional": ["title", "theme", "topN", "order", "formatString"]
            },
            {
                "type": "kpi", "label": "KPI 横排", "builder": "build_kpi_row_dax",
                "required": ["measure 或 series"],
                "optional": ["title", "theme", "showLabels", "formatString"]
            },
            {
                "type": "html", "label": "自包含 HTML 片段", "builder": "chart_html",
                "required": ["series 或 value"],
                "optional": ["type", "category", "title", "theme", "topN", "showLabels", "formatString", "valueColumn"]
            },
            {
                "type": "page", "label": "完整 HTML 页面", "builder": "add_html_page",
                "required": ["recipe"],
                "optional": ["blocks", "title", "theme", "series", "measure", "category", "includeGuide", "showLabels", "topN"]
            },
            {"type": "stacked_bar", "label": "堆叠条", "builder": "build_stacked_bar_dax", "required": ["measure 或 series"], "optional": ["title", "theme", "topN", "formatString"]},
            {"type": "radar", "label": "雷达图", "builder": "build_radar_dax", "required": ["measure 或 series", "category"], "optional": ["title", "theme", "formatString"]},
            {"type": "donut", "label": "环形占比", "builder": "build_donut_dax", "required": ["measure 或 series", "category"], "optional": ["title", "theme", "topN", "formatString"]},
            {"type": "progress", "label": "进度条", "builder": "build_progress_dax", "required": ["measure 或 series"], "optional": ["title", "theme", "target", "formatString"]},
            {"type": "waffle", "label": "点阵图", "builder": "build_waffle_dax", "required": ["measure 或 series", "category"], "optional": ["title", "theme", "topN"]},
            {"type": "waffle_board", "label": "点阵看板", "builder": "build_waffle_board_dax", "required": ["measure 或 series", "category"], "optional": ["title", "theme", "topN"]},
            {"type": "sparkline", "label": "迷你趋势卡", "builder": "build_sparkline_cards_dax", "required": ["measure 或 series", "category"], "optional": ["title", "theme", "topN"]},
            {"type": "tower", "label": "结构塔", "builder": "build_kpi_tower_dax", "required": ["measure 或 series", "category"], "optional": ["title", "theme", "topN"]},
            {"type": "rank", "label": "排名卡", "builder": "build_rank_card_dax", "required": ["measure 或 series", "category"], "optional": ["title", "theme", "topN"]},
            {"type": "insight", "label": "洞察卡", "builder": "build_insight_box_dax", "required": ["measure 或 series"], "optional": ["title", "theme", "body", "eyebrow"]},
            {"type": "cover", "label": "封面", "builder": "build_cover_dax", "required": [], "optional": ["coverTitle", "subtitle", "badge", "meta", "stats", "theme"]},
            {"type": "guide", "label": "读图说明", "builder": "build_guide_dax", "required": [], "optional": ["recipe", "items", "subtitle", "theme"]},
            {"type": "explorer", "label": "明细表", "builder": "build_explorer_dax", "required": ["measure 或 series", "category"], "optional": ["title", "theme", "topN"]},
            {"type": "flip", "label": "翻转卡", "builder": "build_flip_cards_dax", "required": ["measure 或 series"], "optional": ["title", "theme", "topN"]},
            {"type": "volume_efficiency", "label": "量效卡", "builder": "build_volume_efficiency_dax", "required": ["measure 或 series"], "optional": ["title", "theme", "topN"]}
        ],
        "recipes": {
            "overview": ["kpi_row", "line", "donut"],
            "production": ["kpi_row", "waffle", "sparkline"],
            "trade": ["insight", "bar", "tower", "rank"],
            "explore": ["explorer"],
            "cover": ["cover"]
        },
        "blockNames": chart_block_names(),
        "guideItems": {
            "overview": guide_items_for_recipe("overview"),
            "production": guide_items_for_recipe("production"),
            "trade": guide_items_for_recipe("trade"),
            "explore": guide_items_for_recipe("explore"),
            "cover": guide_items_for_recipe("cover")
        }
    })
}

// ---------------------------------------------------------------------------
// 单元测试
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn trend_args() -> Value {
        json!({
            "measure": "Total Peach Production",
            "dateTable": "DimDate",
            "dateColumn": "Year",
            "title": "趋势",
            "theme": "iris",
            "topN": 12
        })
    }

    #[test]
    fn trend_dax_has_summarize_and_addcolumns_and_is_single_line() {
        let out = build_trend_dax(&trend_args()).expect("trend dax");
        assert!(out.contains("SUMMARIZE"));
        assert!(out.contains("ADDCOLUMNS"));
        assert!(out.contains("CONCATENATEX"));
        assert!(out.contains("RETURN"));
        assert!(!out.contains('\n'));
        assert!(out.contains("'DimDate'[Year]"));
    }

    #[test]
    fn kpi_dax_has_var_and_return() {
        let args = json!({
            "measure": "Total Peach Production",
            "series": ["Export Volume", "Domestic Volume"],
            "title": "KPI",
            "showLabels": true
        });
        let out = build_kpi_row_dax(&args).expect("kpi dax");
        assert!(out.contains("VAR "));
        assert!(out.contains("RETURN "));
        assert!(out.contains("__hv"));
        assert!(out.contains("__sv1"));
        assert!(out.contains("hc-krow"));
        assert!(!out.contains('\n'));
    }

    #[test]
    fn share_and_bar_dax_have_expected_structure() {
        let share_args = json!({
            "measure": "Total Peach Production",
            "category": "DimGeo[Continent]",
            "topN": 3,
            "theme": "ocean"
        });
        let share = build_share_ring_dax(&share_args).expect("share dax");
        assert!(share.contains("EXCEPT ( __pos"));
        assert!(share.contains("GENERATESERIES ( 0, 59, 1 )"));
        assert!(share.contains("hc-sr"));
        assert!(!share.contains('\n'));
        // EXCEPT 只吃 2 个参数：不得出现三参数调用
        assert!(!share.contains("EXCEPT ( __pos, __t1, __t2 )"));

        let bar_args = json!({
            "series": ["M1", "M2"],
            "category": "DimGeo[Country]",
            "topN": 5,
            "order": "desc"
        });
        let bar = build_bar_dax(&bar_args).expect("bar dax");
        assert!(bar.contains("TOPN ( 5"));
        assert!(bar.contains("CONCATENATEX"));
        assert!(bar.contains("hc-bar__f"));
        assert!(!bar.contains('\n'));
    }

    #[test]
    fn chart_html_is_cool_and_self_contained() {
        let args = json!({
            "type": "trend",
            "series": [{"name": "一月", "value": 12.0}, {"name": "二月", "value": 18.0}],
            "title": "冷色测试",
            "theme": "iris",
            "showLabels": true
        });
        let html = chart_html(&args).expect("chart html");
        let low = html.to_lowercase();
        assert!(!low.contains("#e87b1b"));
        assert!(!low.contains("http://"));
        assert!(!low.contains("https://"));
        assert!(!low.contains("<script"));
        assert!(!low.contains("@import"));
        assert!(!low.contains("url("));
        assert!(html.contains("<style>"));
        assert!(html.contains("hc-tr"));
        // 所有 hex 颜色必须是冷色（黄橙 18°~72° 之外）
        let bytes = html.as_bytes();
        let mut i = 0;
        while i + 6 < bytes.len() {
            if bytes[i] == b'#' && bytes[i + 1..i + 7].iter().all(|b| b.is_ascii_hexdigit()) {
                let hex = &html[i..i + 7];
                if let Some(h) = hue_of(hex) {
                    assert!(!(h >= 18.0 && h <= 72.0), "暖色被发现：{}", hex);
                }
                i += 7;
            } else {
                i += 1;
            }
        }
    }

    #[test]
    fn chart_html_renders_bar_share_and_kpi() {
        let base = json!({
            "category": ["甲", "乙", "丙"],
            "series": [10.0, 20.0, 30.0],
            "title": "测试"
        });
        for (t, marker) in [
            ("bar", "hc-bar__row"),
            ("share", "hc-sr__ring"),
            ("kpi", "hc-krow__c"),
        ] {
            let mut a = base.clone();
            a["type"] = json!(t);
            let html = chart_html(&a).expect("chart html");
            assert!(html.contains(marker), "{} 缺少 {}", t, marker);
        }
    }

    #[test]
    fn add_html_page_and_presets_are_usable() {
        let args = json!({
            "recipe": "overview",
            "title": "概况",
            "theme": "mint",
            "series": [1.0, 2.0, 3.0],
            "category": ["A", "B", "C"]
        });
        let page = add_html_page(&args).expect("page");
        assert!(page.starts_with("<!DOCTYPE html>"));
        assert!(page.contains("概况"));
        assert!(page.contains("<style>"));
        assert!(!page.to_lowercase().contains("#e87b1b"));
        let presets = chart_presets();
        assert_eq!(presets["version"], 1);
        assert!(presets["charts"].as_array().unwrap().len() >= 6);
        assert_eq!(presets["forbiddenColor"], "#E87B1B");
    }

    #[test]
    fn missing_params_return_chinese_errors() {
        let trend = build_trend_dax(&json!({"dateTable": "D", "dateColumn": "C"}));
        assert!(trend.is_err());
        assert!(trend.unwrap_err().contains("缺少必需参数"));
        let share = build_share_ring_dax(&json!({"measure": "M"}));
        assert!(share.is_err());
        assert!(share.unwrap_err().contains("缺少必需参数"));
        let kpi = build_kpi_row_dax(&json!({"title": "无指标"}));
        assert!(kpi.is_err());
        assert!(kpi.unwrap_err().contains("缺少度量值"));
        let page = add_html_page(&json!({"recipe": "unknown"}));
        assert!(page.is_err());
        assert!(page.unwrap_err().contains("未知页面配方"));
    }

    // ---- 新增公开 API 的测试（典型 + 边界） ----

    fn data_args(t: &str) -> Value {
        json!({
            "type": t,
            "theme": "iris",
            "title": "测试",
            "series": [10.0, 20.0, 30.0],
            "category": ["甲", "乙", "丙"]
        })
    }

    #[test]
    fn all_nineteen_chart_types_render() {
        let cases = [
            ("trend", "hc-tr"),
            ("share", "hc-sr__ring"),
            ("bar", "hc-bar__row"),
            ("kpi", "hc-krow__c"),
            ("stacked_bar", "hc-sbar__t"),
            ("radar", "hc-radar__area"),
            ("donut", "hc-donut__ring"),
            ("progress", "hc-prog__row"),
            ("waffle", "hc-wf__grid"),
            ("waffle_board", "hc-wb__big"),
            ("sparkline", "hc-spark__c"),
            ("tower", "hc-tower__row"),
            ("rank", "hc-rank__b"),
            ("insight", "hc-ins__body"),
            ("explorer", "hc-exp__tb"),
            ("flip", "hc-flip__c"),
            ("volume_efficiency", "hc-ve__grid"),
        ];
        for (t, marker) in cases {
            let html =
                chart_html(&data_args(t)).unwrap_or_else(|e| panic!("{} 渲染失败: {}", t, e));
            assert!(html.contains(marker), "{} 缺少标记 {}", t, marker);
            assert!(html.contains("<style>"), "{} 缺少内联 CSS", t);
            assert!(!html.contains("<script"), "{} 不应含脚本", t);
        }
        // cover / guide 无需 series
        let cover = chart_html(
            &json!({"type": "cover", "theme": "midnight", "title": "封面页",
            "coverTitle": "年度报告", "subtitle": "2026", "badge": "内部", "meta": "Nexus",
            "stats": [{"label":"产量","value":100.0}]}),
        )
        .expect("cover");
        assert!(cover.contains("hc-cover__t"));
        assert!(cover.contains("年度报告"));
        let guide = chart_html(&json!({"type": "guide", "theme": "mint", "recipe": "overview"}))
            .expect("guide");
        assert!(guide.contains("hc-guide__i"));
    }

    #[test]
    fn chart_types_with_empty_series_return_chinese_errors() {
        // 边界输入：空 series 由 parse_series 统一拦截并给出中文错误。
        for t in ["stacked_bar", "radar", "donut", "waffle", "rank"] {
            let a = json!({"type": t, "theme": "iris", "series": [], "category": []});
            let err = chart_html(&a).expect_err("空 series 应返回错误");
            assert!(
                err.contains("series 不能为空"),
                "{} 错误信息异常：{}",
                t,
                err
            );
        }
        // cover 不依赖 series，仍可正常渲染。
        let cover = chart_html(&json!({"type": "cover", "theme": "iris"})).expect("cover");
        assert!(cover.contains("hc-cover__t"));
    }

    #[test]
    fn component_css_and_full_style_html_are_deterministic() {
        let css1 = component_css(&["trend", "donut", "trend"]);
        let css2 = component_css(&["trend", "donut"]);
        assert_eq!(css1, css2, "重复块应去重且顺序稳定");
        assert!(css1.contains(".hc-tr"));
        assert!(css1.contains(".hc-donut"));
        let empty = component_css(&[]);
        assert!(empty.contains(".hc"), "base 块始终存在");
        let a = full_style_html("ocean", &["radar"]);
        let b = full_style_html("ocean", &["radar"]);
        assert_eq!(a, b);
        assert!(a.contains("<style>"));
        assert!(a.contains(".hc-radar"));
        assert!(!a.contains("#e87b1b"));
    }

    #[test]
    fn chart_block_names_and_guide_items_cover_all_recipes() {
        let names = chart_block_names();
        let obj = names.as_object().expect("object");
        for k in [
            "kpi_row",
            "line",
            "donut",
            "waffle",
            "sparkline",
            "insight",
            "bar",
            "rank",
            "tower",
            "explorer",
            "cover",
            "guide",
        ] {
            assert!(obj.contains_key(k), "缺少块 {}", k);
        }
        for r in ["overview", "production", "trade", "explore", "cover"] {
            let g = guide_items_for_recipe(r);
            assert!(
                g.as_array().map(|a| !a.is_empty()).unwrap_or(false),
                "{} 缺少导读",
                r
            );
        }
        let unknown = guide_items_for_recipe("unknown");
        assert!(unknown.as_array().map(|a| a.is_empty()).unwrap_or(true));
    }

    fn dax_args(t: &str) -> Value {
        json!({
            "type": t,
            "theme": "iris",
            "title": "测试",
            "series": ["[Measures].[产量]", "[Measures].[销量]"],
            "category": "DimGeo[Country]"
        })
    }

    #[test]
    fn extra_dax_builders_return_single_line_json_html() {
        let builders: [(&str, fn(&Value) -> Result<String, String>); 15] = [
            ("stacked_bar", build_stacked_bar_dax),
            ("radar", build_radar_dax),
            ("donut", build_donut_dax),
            ("progress", build_progress_dax),
            ("waffle", build_waffle_dax),
            ("waffle_board", build_waffle_board_dax),
            ("sparkline", build_sparkline_cards_dax),
            ("tower", build_kpi_tower_dax),
            ("rank", build_rank_card_dax),
            ("insight", build_insight_box_dax),
            ("cover", build_cover_dax),
            ("guide", build_guide_dax),
            ("explorer", build_explorer_dax),
            ("flip", build_flip_cards_dax),
            ("volume_efficiency", build_volume_efficiency_dax),
        ];
        for (name, f) in builders {
            let out = f(&dax_args(name)).unwrap_or_else(|e| panic!("{} dax 失败: {}", name, e));
            assert!(out.contains("VAR "), "{} 缺少 VAR", name);
            assert!(out.contains("RETURN "), "{} 缺少 RETURN", name);
            assert!(!out.contains('\n'), "{} 含换行", name);
            if name == "flip" {
                // 翻转卡为完全服务端渲染：卡片/脚本在 DAX 里直接输出，
                // 不再用 data-v JSON 外壳（那样在 Power BI 里没有渲染器）。
                assert!(out.contains("hc-flip__c"), "flip 缺少卡片标记");
                assert!(out.contains("hc-flip--on"), "flip 缺少翻转脚本");
            } else {
                assert!(out.contains("data-v"), "{} 未写 data-v", name);
            }
        }
        // 分发器
        let d = build_chart_dax(&dax_args("radar")).expect("dispatcher");
        assert!(d.contains("hc-radar"));
        assert!(build_chart_dax(&json!({"type": "unknown"})).is_err());
    }

    #[test]
    fn flip_dax_is_server_rendered_with_click_script() {
        let out = build_flip_cards_dax(&json!({
            "series": ["[销售额]", "[销量]"],
            "category": "Sales[Region]",
            "theme": "iris",
            "title": "核心指标 · 翻转查看构成"
        }))
        .expect("flip dax");
        // 服务端渲染：每行 HTML 都由 CONCATENATEX 产出，没有空壳。
        assert!(out.contains("CONCATENATEX"), "缺少分类明细行");
        assert!(out.contains("hc-flip__c"), "缺少卡片标记");
        assert!(out.contains("hc-flip__f"), "缺少正面");
        assert!(out.contains("hc-flip__b"), "缺少背面");
        assert!(out.contains("hc-flip__more"), "缺少『其他』聚合");
        assert!(out.contains("aria-pressed"), "缺少键盘/点击翻转脚本");
        assert!(out.contains("hc-flip--on"), "缺少点击翻转类");
        assert!(!out.contains("data-v"), "不应再输出 JSON 空壳");
        // DAX 顶层只有一个 RETURN，且不在括号里。
        assert_eq!(find_top_level_return(&out).is_some(), true);
        let after = &out[find_top_level_return(&out).unwrap() + "RETURN".len()..];
        assert!(!after.contains("RETURN "), "存在嵌套 RETURN");
    }

    #[test]
    fn prepend_theme_measure_inserts_after_return() {
        let expr = "VAR __a = 1 VAR __b = \"x\" RETURN __a & __b";
        let out = prepend_theme_measure(expr, "[HTML主题 · 鸢尾紫]");
        assert!(out.starts_with("VAR __a = 1"), "VAR 必须在最前");
        assert!(out.contains("RETURN [HTML主题 · 鸢尾紫] &"), "主题应插在 RETURN 后");
        assert_eq!(out.matches("RETURN").count(), 1);
        // 纯字符串（无 VAR）退回普通前置拼接。
        assert_eq!(prepend_theme_measure("\"abc\"", "[T]"), "[T] & \"abc\"");
    }

    #[test]
    fn add_html_page_renders_custom_blocks_and_chinese_recipes() {
        let page = add_html_page(&json!({
            "recipe": "贸易页",
            "theme": "graphite",
            "series": [1.0, 2.0, 3.0],
            "category": ["A", "B", "C"]
        }))
        .expect("trade page");
        assert!(page.contains("贸易页"));
        assert!(page.contains("hc-ins__body"));
        assert!(page.contains("hc-tower__row"));
        assert!(page.contains("hc-rank__b"));
        let custom = add_html_page(&json!({
            "recipe": "overview",
            "blocks": ["cover", "guide"],
            "title": "自定义",
            "theme": "iris",
            "coverTitle": "封面",
            "recipe": "overview"
        }))
        .expect("custom page");
        assert!(custom.contains("hc-cover__t"));
        assert!(custom.contains("hc-guide__i"));
    }

    #[test]
    fn chart_presets_expose_all_new_types_and_metadata() {
        let p = chart_presets();
        let charts = p["charts"].as_array().unwrap();
        assert!(charts.len() >= 21, "charts 数量不足: {}", charts.len());
        let recipes = p["recipes"].as_object().unwrap();
        assert_eq!(recipes["trade"][0], "insight");
        assert_eq!(recipes["trade"][1], "bar");
        assert_eq!(recipes["trade"][2], "tower");
        assert_eq!(recipes["trade"][3], "rank");
        assert!(p["blockNames"].is_object());
        assert!(p["guideItems"]["overview"].is_array());
    }
}
