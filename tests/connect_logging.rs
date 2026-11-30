//! 最终验收：在工作区外（Medium 完整性）运行，验证完整链路。
//! `cargo test --test connect_logging -- --include-ignored --nocapture`

use nexus_rust::core::{logging, pbi_diag, xmla};

#[test]
fn log_event_actually_lands_on_disk() {
    let marker = format!("e2e-marker-{}", uuid::Uuid::new_v4());
    logging::info_with(
        "e2e.test",
        "端到端日志写入验证",
        &[("marker", marker.clone()), ("port", "0".to_string())],
    );
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let path = logging::log_file_for(&today);
    assert!(path.is_file(), "日志文件应存在: {}", path.display());
    let content = std::fs::read_to_string(&path).unwrap();
    let line = content
        .lines()
        .find(|l| l.contains(&marker))
        .expect("应有包含标记的行");
    assert!(
        line.contains("[INFO] [e2e.test]"),
        "级别与模块标记缺失: {line}"
    );
    assert!(line.contains("| marker="), "结构化字段缺失: {line}");
    assert!(!line.contains('\n'), "日志行必须是单行");
}

#[test]
fn diagnostic_bundle_contains_paths_and_lines() {
    logging::info("e2e.test", "diagnostic bundle 验证");
    let bundle = logging::diagnostic_bundle(50);
    assert!(bundle["log_dir"]
        .as_str()
        .map(|s| !s.is_empty())
        .unwrap_or(false));
    assert!(bundle["log_file"]
        .as_str()
        .map(|s| s.contains("nexus-"))
        .unwrap_or(false));
    assert!(bundle["text"]
        .as_str()
        .unwrap_or("")
        .contains("diagnostic bundle 验证"));
}

#[test]
fn environment_snapshot_reports_integrity() {
    let env = pbi_diag::environment_snapshot();
    println!("ENV = {}", serde_json::to_string_pretty(&env).unwrap());
    assert!(env["process_integrity"].is_string());
    assert!(env["low_integrity_suspected"].is_boolean());
    let f = pbi_diag::build_failure("测试错误", 12345);
    assert_eq!(f["port"], 12345);
    assert!(!f["suggestions"].as_array().unwrap().is_empty());
    // 建议里必须包含可操作内容
    let joined = f["suggestions"].to_string();
    assert!(joined.contains("日志") || joined.contains("目录") || joined.contains("PowerShell"));
}

#[tokio::test]
#[ignore]
async fn real_connect_writes_log_entries() {
    let port: u16 = std::env::var("NEXUS_PROBE_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(62144);

    let today = chrono::Local::now().format("%Y-%m-%d").to_string();
    let path = logging::log_file_for(&today);
    let before = std::fs::read_to_string(&path).unwrap_or_default().len();

    let result = xmla::execute_via_adomd_powershell(
        port,
        "SELECT [CATALOG_NAME] FROM $SYSTEM.DBSCHEMA_CATALOGS",
        "",
        5,
    )
    .await;

    let content = std::fs::read_to_string(&path).unwrap_or_default();
    let new_part = &content[before.min(content.len())..];
    println!(
        "CONNECT RESULT = {:?}",
        result.as_ref().map(|v| v["data"].clone())
    );
    println!("NEW LOG:\n{new_part}");

    assert!(
        new_part.contains("[pbi.adomd]"),
        "必须留下 pbi.adomd 记录；实际:\n{new_part}"
    );
    assert!(new_part.contains("ADOMD 查询开始"));
    match result {
        Ok(v) => {
            assert!(new_part.contains("ADOMD 查询成功"));
            let rows = v["data"].as_array().cloned().unwrap_or_default();
            assert!(!rows.is_empty(), "应返回至少一个 catalog");
            println!("✓ 连接成功，catalog = {}", rows[0]);
        }
        Err(err) => {
            assert!(new_part.contains("ADOMD 查询失败"));
            assert!(new_part.contains("err_type"));
            assert!(!err.contains('\u{FFFD}'), "错误文本含替换字符");
            assert!(!err.contains("锟"), "错误文本含锟斤拷乱码");
            println!("连接失败（环境原因），但日志与错误文本均正常: {err}");
        }
    }
}
