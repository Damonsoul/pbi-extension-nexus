//! HTML 图表离线子集：主题调色板、主题 CSS 预览与主题度量值 DAX。
//! 完整图表模板（趋势/环形/KPI 等）体量很大，本模块先提供可独立验证的主题基础设施，
//! 生成的 DAX 可直接交给 `pbip_measure_add` 写入模型。

use serde_json::{json, Value};

pub const DEFAULT_THEME: &str = "iris";

/// 主题变量顺序与 Python `html_charts_css._VAR_MAP` 一致。
const VAR_MAP: &[(&str, &str)] = &[
    ("ink", "--ink"),
    ("ink_2", "--ink-2"),
    ("ink_3", "--ink-3"),
    ("rule", "--rule"),
    ("grid", "--grid"),
    ("accent", "--accent"),
    ("accent_2", "--accent-2"),
    ("accent_soft", "--accent-soft"),
    ("wash", "--wash"),
    ("track", "--track"),
    ("good", "--good"),
    ("bad", "--bad"),
    ("other", "--other"),
    ("shadow", "--shadow"),
    ("s1", "--s1"),
    ("s2", "--s2"),
    ("s3", "--s3"),
    ("s4", "--s4"),
    ("s5", "--s5"),
    ("s6", "--s6"),
];

/// (key, 名称, 明暗, 20 个变量值，与 VAR_MAP 顺序一致)
type ThemeDef = (&'static str, &'static str, &'static str, [&'static str; 20]);

const THEMES: &[ThemeDef] = &[
    (
        "iris",
        "鸢尾紫",
        "light",
        [
            "#151C2A",
            "#46536B",
            "#6B7688",
            "rgba(21,28,42,.10)",
            "rgba(21,28,42,.06)",
            "#4C46C8",
            "#39329E",
            "rgba(76,70,200,.13)",
            "rgba(76,70,200,.07)",
            "#EAEDF3",
            "#12855F",
            "#C0392B",
            "#8C97A8",
            "rgba(21,28,42,.10)",
            "#4C46C8",
            "#8A83EC",
            "#157F76",
            "#5CC4BA",
            "#64748B",
            "#26344D",
        ],
    ),
    (
        "ocean",
        "深海蓝",
        "light",
        [
            "#0F1F33",
            "#41566E",
            "#64788F",
            "rgba(15,31,51,.10)",
            "rgba(15,31,51,.06)",
            "#1B57C4",
            "#133F8F",
            "rgba(27,87,196,.13)",
            "rgba(27,87,196,.07)",
            "#E9EEF5",
            "#0F7B5A",
            "#B03A2E",
            "#8496AB",
            "rgba(15,31,51,.10)",
            "#1B57C4",
            "#6FA5E6",
            "#0F7B7A",
            "#5FC6BF",
            "#5B6B84",
            "#1E2E45",
        ],
    ),
    (
        "mint",
        "薄荷绿",
        "light",
        [
            "#10241C",
            "#45605A",
            "#667A75",
            "rgba(16,36,28,.10)",
            "rgba(16,36,28,.06)",
            "#0F7B5A",
            "#0A5A41",
            "rgba(15,123,90,.13)",
            "rgba(15,123,90,.07)",
            "#E8F1EC",
            "#0B6E7A",
            "#B23A48",
            "#85988F",
            "rgba(16,36,28,.10)",
            "#0F7B5A",
            "#5FC79B",
            "#21649E",
            "#7FB3E0",
            "#5D7A72",
            "#17342A",
        ],
    ),
    (
        "midnight",
        "午夜星河",
        "dark",
        [
            "#E9EDF7",
            "#A9B4CE",
            "#7C89A8",
            "rgba(233,237,247,.12)",
            "rgba(233,237,247,.08)",
            "#8E86EE",
            "#6E64DE",
            "rgba(142,134,238,.22)",
            "rgba(142,134,238,.16)",
            "#232C46",
            "#34D399",
            "#F87171",
            "#78859F",
            "rgba(0,0,0,.45)",
            "#8E86EE",
            "#53CFC2",
            "#6FA5E6",
            "#C4B5FD",
            "#94A2C0",
            "#F1F4FB",
        ],
    ),
    (
        "graphite",
        "石墨灰蓝",
        "dark",
        [
            "#E6EAF0",
            "#A2ADBD",
            "#79869A",
            "rgba(230,234,240,.11)",
            "rgba(230,234,240,.07)",
            "#5B8DEF",
            "#3F6FCC",
            "rgba(91,141,239,.22)",
            "rgba(91,141,239,.16)",
            "#232B38",
            "#34D399",
            "#F87171",
            "#75839A",
            "rgba(0,0,0,.45)",
            "#5B8DEF",
            "#3FCFC0",
            "#A5B4FC",
            "#7DD3FC",
            "#94A2B2",
            "#EEF2F7",
        ],
    ),
];

fn find_theme(key: &str) -> &'static ThemeDef {
    THEMES.iter().find(|t| t.0 == key).unwrap_or(&THEMES[0])
}

fn normalize_key(key: &str) -> String {
    let k = key.trim().to_lowercase();
    if THEMES.iter().any(|t| t.0 == k) {
        k
    } else {
        DEFAULT_THEME.to_string()
    }
}

pub fn theme_keys() -> Vec<String> {
    THEMES.iter().map(|t| t.0.to_string()).collect()
}

pub fn theme_label(key: &str) -> String {
    find_theme(&normalize_key(key)).1.to_string()
}

pub fn theme_mode(key: &str) -> String {
    find_theme(&normalize_key(key)).2.to_string()
}

pub fn series_colors(key: &str) -> Vec<String> {
    let v = find_theme(&normalize_key(key)).3;
    v[14..20].iter().map(|s| s.to_string()).collect()
}

pub fn theme_class(key: &str) -> String {
    format!("hc-t-{}", normalize_key(key))
}

/// CSS 变量声明，顺序固定便于测试。
pub fn theme_vars(key: &str) -> String {
    let vals = find_theme(&normalize_key(key)).3;
    VAR_MAP
        .iter()
        .zip(vals.iter())
        .map(|((_, var), val)| format!("{}:{};", var, val))
        .collect()
}

/// 轻量基础组件 CSS：只使用主题变量与系统字体，无外部资源、无黄橙色。
fn base_css() -> &'static str {
    ".hc-wrap{font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:var(--ink);background:transparent;line-height:1.5}.hc-card{border:1px solid var(--rule);border-radius:10px;padding:12px 14px;background:var(--wash)}.hc-label{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-3)}.hc-value{font-size:28px;font-weight:650;color:var(--ink)}.hc-good{color:var(--good)}.hc-bad{color:var(--bad)}.hc-track{height:6px;border-radius:3px;background:var(--track);overflow:hidden}.hc-bar{height:100%;background:var(--accent)}.hc-dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px;background:var(--s1)}.hc-grid{border-top:1px solid var(--grid);margin-top:8px;padding-top:8px}"
}

/// 完整 `<style>` 片段：主题变量 + 组件 CSS。
pub fn style_html(key: &str) -> String {
    let key = normalize_key(key);
    let cls = theme_class(&key);
    format!(
        "<style>/*hc-theme:{}*/.{}{{{}}}{}</style>",
        key,
        cls,
        theme_vars(&key),
        base_css()
    )
}

/// DAX 字符串字面量：双引号包裹，内部双引号翻倍，禁止换行。
pub fn dax_lit(text: &str) -> String {
    format!("\"{}\"", text.replace('"', "\"\""))
}

/// 主题度量值的 DAX 表达式（纯字符串，无 VAR/RETURN）。
pub fn build_theme_dax(key: &str) -> String {
    dax_lit(&style_html(key))
}

/// 供 AI / 用户查看的主题说明。
pub fn list_html_themes() -> String {
    let mut lines = vec![format!(
        "HTML 图表预设主题（共 {} 套），每行一套：",
        THEMES.len()
    )];
    for (key, label, mode, vals) in THEMES {
        let mark = if *key == DEFAULT_THEME {
            "（默认）"
        } else {
            ""
        };
        let cols = vals[14..20].join(" ");
        lines.push(format!(
            "{}{} | 名称：{} | 模式：{} | 主色：{} | 系列色：{}",
            key,
            mark,
            label,
            if *mode == "dark" { "深色" } else { "浅色" },
            vals[5],
            cols
        ));
    }
    lines.extend([
        "".to_string(),
        "用法：把主题名传给 html_theme_preview 或 add_html_theme。".to_string(),
        "配色约定：全部主题只使用蓝 / 紫 / 青 / 绿冷色，不含黄橙色。".to_string(),
    ]);
    lines.join("\n")
}

pub fn themes_json() -> Value {
    Value::Array(
        THEMES
            .iter()
            .map(|(key, label, mode, vals)| {
                json!({
                    "key": key,
                    "label": label,
                    "mode": mode,
                    "accent": vals[5],
                    "colors": vals[14..20].iter().copied().collect::<Vec<&str>>(),
                })
            })
            .collect(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn theme_vars_are_stable_and_cold() {
        let vars = theme_vars("iris");
        assert!(vars.starts_with("--ink:#151C2A;"));
        assert!(vars.contains("--accent:#4C46C8;"));
        assert!(!vars.to_lowercase().contains("#e87b1b"));
        assert_eq!(theme_keys().len(), 5);
    }

    #[test]
    fn dax_lit_escapes_quotes_and_theme_dax_is_single_line() {
        assert_eq!(dax_lit("a\"b"), "\"a\"\"b\"");
        let dax = build_theme_dax("ocean");
        assert!(!dax.contains('\n'));
        assert!(dax.starts_with("\"<style>/*hc-theme:ocean*/"));
    }
}
