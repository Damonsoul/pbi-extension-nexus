//! 临时实模型验证（需先连接 Power BI）：
//! NEXUS_PROBE_PORT=62423 cargo test --test model_tools_probe -- --ignored --nocapture

use nexus_rust::core::{model_ops, native_dotnet};
use serde_json::Value;

fn port() -> u16 {
    std::env::var("NEXUS_PROBE_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(62423)
}

#[tokio::test]
#[ignore]
async fn model_tools_roundtrip() {
    let p = port();
    native_dotnet::ensure_tom(p).expect("connect");
    let catalog = native_dotnet::native_catalog(p).expect("catalog");
    println!("catalog = {catalog}");

    let refresh = model_ops::add_last_refresh_apply(p, &catalog)
        .await
        .expect("refresh");
    println!("refresh = {refresh}");
    assert_eq!(refresh["success"], true);

    let holidays = model_ops::update_holidays_apply(p, &catalog, 2026, 2026)
        .await
        .expect("holidays");
    println!("holidays = {holidays}");
    assert_eq!(holidays["success"], true);

    let dates = model_ops::create_date_table_apply(p, &catalog, 2025, 2025)
        .await
        .expect("dates");
    println!("dates = {dates}");
    assert_eq!(dates["success"], true);

    let bases: Vec<Value> = vec![serde_json::json!({"name": "测试销售额"})];
    let ti = model_ops::generate_time_intelligence_apply(
        p,
        &catalog,
        &bases,
        "Date[Date]",
        &[],
        "Time Intelligence",
        "__NexusToolProbeTarget",
    )
    .await
    .expect("ti");
    println!("ti = {ti}");
    assert_eq!(ti["success"], true);
}
