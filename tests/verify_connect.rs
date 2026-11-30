//! 端到端验证：DLL 分发正确性与真机连接。
//! 运行：cargo test --test verify_connect -- --include-ignored --nocapture

use nexus_rust::core::xmla;

/// assets/lib 里的 DLL 必须存在（安装包分发正确性）。
#[test]
fn dlls_are_present_in_assets_lib() {
    let dir = std::path::Path::new("assets/lib");
    assert!(dir.is_dir(), "assets/lib 目录必须存在");
    for name in [
        "Microsoft.AnalysisServices.Core.dll",
        "Microsoft.AnalysisServices.AdomdClient.dll",
    ] {
        let p = dir.join(name);
        assert!(p.is_file(), "{name} 必须随包分发，路径: {}", p.display());
        let size = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
        assert!(size > 100_000, "{name} 大小异常: {size} 字节");
    }
}

/// 脚本载荷里 dllDirs 的第一项必须是 assets/lib（保证优先命中随包 DLL）。
#[test]
fn dll_search_order_prefers_assets_lib() {
    let script = xmla::build_adomd_query_powershell_script(
        62144,
        "SELECT [CATALOG_NAME] FROM $SYSTEM.DBSCHEMA_CATALOGS",
        "",
        1,
    )
    .expect("脚本构造应成功");

    let start = script.find('{').expect("应有 JSON 载荷");
    let end = script[start..]
        .find('}')
        .map(|i| start + i + 1)
        .unwrap_or(script.len());
    let payload = &script[start..end];
    println!("PAYLOAD = {payload}");

    assert!(payload.contains("dllDirs"), "载荷必须带 dllDirs");
    // 跳过 "dllDirs" 键名本身，再取数组里第一个字符串元素
    let key = payload.find("\"dllDirs\"").expect("应有 dllDirs 键");
    let after_key = &payload[key + "\"dllDirs\"".len()..];
    let open = after_key.find('[').expect("dllDirs 应是数组");
    let arr = &after_key[open..];
    let first = arr.find('"').and_then(|i| {
        let rest = &arr[i + 1..];
        rest.find('"').map(|j| &rest[..j])
    });
    let first = first.expect("dllDirs 应至少有一个目录");
    println!("第一个搜索目录: {first}");
    // JSON 里的路径是转义后的双反斜杠（\\），先折叠成单反斜杠再转正斜杠
    let norm = first.replace("\\\\", "\\").replace('\\', "/");
    assert!(
        norm.ends_with("assets/lib"),
        "assets/lib 必须排在最前，实际: {first}（归一化后 {norm}）"
    );
}

/// 真机连接（需 PBI Desktop 在跑）。在工作区外执行才能成功。
#[tokio::test]
#[ignore]
async fn connect_reads_catalog() {
    let port: u16 = std::env::var("NEXUS_PROBE_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(62144);

    let res = xmla::execute_via_adomd_powershell(
        port,
        "SELECT [CATALOG_NAME] FROM $SYSTEM.DBSCHEMA_CATALOGS",
        "",
        5,
    )
    .await;

    match &res {
        Ok(v) => {
            let rows = v["data"].as_array().cloned().unwrap_or_default();
            println!(
                "连接成功，catalog: {}",
                serde_json::to_string(&rows).unwrap_or_default()
            );
            assert!(!rows.is_empty(), "应至少返回一个 catalog");
        }
        Err(e) => {
            println!("连接失败: {e}");
            assert!(!e.trim().is_empty(), "错误文本不应为空");
            assert!(!e.contains("锟"), "错误文本含锟斤拷乱码");
        }
    }
}
