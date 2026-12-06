use std::path::Path;

fn main() {
    // Tauri 会校验 bundle.resources 里的每个路径必须存在。.NET 8 运行时安装器
    // （约 58 MB）不提交进仓库，因此 cargo check / cargo test 等非打包构建需要
    // 一个占位文件；否则构建脚本直接失败（CI 曾报 resource path doesn't exist）。
    //
    // 发布构建由 CI 先下载官方运行时并校验体积（见 .github/workflows/release.yml），
    // 真品存在时这里不会覆盖。
    let runtime = Path::new("installer/dotnet-runtime-8-installer.exe");
    if !runtime.exists() {
        if let Some(parent) = runtime.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let _ = std::fs::write(
            runtime,
            b"placeholder - download the official .NET 8 runtime installer (see installer/README.md)",
        );
        println!(
            "cargo:warning=installer/dotnet-runtime-8-installer.exe 缺失，已生成占位文件（仅用于开发构建；发布构建必须下载真实运行时）"
        );
    }
    println!("cargo:rerun-if-changed=tauri.conf.json");

    tauri_build::build()
}
