//! 临时诊断：直接验证进程内 .NET 桥接能否连上指定 PBI 端口。
//! `NEXUS_PROBE_PORT=62423 cargo test --test native_probe -- --include-ignored --nocapture`

use nexus_rust::core::native_dotnet;
use serde_json::json;

fn probe_port() -> u16 {
    std::env::var("NEXUS_PROBE_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(62423)
}

#[test]
#[ignore]
fn native_connect_probe() {
    let port = probe_port();
    println!("native_available = {}", native_dotnet::native_available());
    match native_dotnet::connect_tom(port) {
        Ok(v) => println!("connect_tom OK: {v}"),
        Err(e) => panic!("connect_tom({port}) FAILED: {e}"),
    }
    match native_dotnet::native_catalog(port) {
        Ok(c) => println!("native_catalog = {c}"),
        Err(e) => panic!("native_catalog FAILED: {e}"),
    }
    let v = native_dotnet::call_native(&json!({
        "op": "adomd.query",
        "port": port,
        "query": "EVALUATE ROW(\"ok\", 1)",
        "catalog": "",
        "topN": 5,
    }))
    .expect("adomd query failed");
    println!("adomd query OK: {v}");
}

#[tokio::test]
#[ignore]
async fn native_tmsl_roundtrip_probe() {
    let port = probe_port();
    let catalog = native_dotnet::native_catalog(port).expect("native catalog failed");
    let table =
        std::env::var("NEXUS_PROBE_TABLE").unwrap_or_else(|_| "__工具测试_临时日期表".to_string());
    let measure = format!(
        "__NexusToolProbe_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs()
    );

    let create = json!({
        "create": {
            "parentObject": { "database": catalog, "table": table },
            "measure": { "name": measure, "expression": "1" }
        }
    });
    native_dotnet::execute_tmsl_native(port, &catalog, &create).expect("native TMSL create failed");
    println!("native TMSL create OK: [{table}].[{measure}]");

    native_dotnet::execute_tmsl_native(
        port,
        &catalog,
        &json!({
            "delete": {
                "object": {
                    "database": catalog,
                    "table": table,
                    "measure": measure
                }
            }
        }),
    )
    .expect("native TMSL delete failed");
    println!("native TMSL delete OK: [{table}].[{measure}]");
}
