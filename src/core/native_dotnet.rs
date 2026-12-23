//! 进程内 .NET 桥接：用 hostfxr 启动 CoreCLR，并调用随包托管的 NexusBridge.dll。
//!
//! 这是 PowerShell 之外的主路径。Rust 不直接引用 CLR 类型，只通过 hostfxr 暴露的
//! `load_assembly_and_get_function_pointer` 取 3 个 C 函数指针：
//! - `Run(utf16_json, len) -> byte_len`：执行请求，内部缓存 UTF-8 JSON 结果；
//! - `Take(buffer, capacity) -> copied`：取出结果；
//! - `Reset(_, _)`：清空缓存。
//!
//! 托管端持有 TOM / ADOMD 连接，避免每条语句都重新启动解释器和加载程序集。

use crate::core::paths;
use libloading::{Library, Symbol};
use serde_json::{json, Value};
use std::ffi::{c_void, OsStr};
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::ptr;
use std::sync::{Arc, Mutex, OnceLock};

#[repr(C)]
#[derive(Debug)]
struct HostfxrInitializeParameters {
    size: usize,
    host_path: *const u16,
    dotnet_root: *const u16,
}

type HostfxrInitialize =
    unsafe extern "C" fn(*const u16, *const HostfxrInitializeParameters, *mut *mut c_void) -> i32;
type HostfxrGetDelegate = unsafe extern "C" fn(*mut c_void, i32, *mut *mut c_void) -> i32;
type HostfxrClose = unsafe extern "C" fn(*mut c_void);
type LoadAssembly = unsafe extern "C" fn(
    *const u16,
    *const u16,
    *const u16,
    *const u16,
    *const u16,
    *mut *mut c_void,
) -> i32;
type BridgeRun = unsafe extern "C" fn(*const u16, i32) -> i32;
type BridgeTake = unsafe extern "C" fn(*mut u8, i32) -> i32;
type BridgeReset = unsafe extern "C" fn(*const u16, i32) -> i32;

#[derive(Debug)]
struct BridgeLibs {
    // hostfxr must outlive the runtime context and the loaded assembly delegates.
    _hostfxr: Library,
    _ctx: HostContext,
    run: Symbol<'static, BridgeRun>,
    take: Symbol<'static, BridgeTake>,
    reset: Symbol<'static, BridgeReset>,
}

#[derive(Debug)]
struct HostContext(*mut c_void);

impl Drop for HostContext {
    fn drop(&mut self) {
        // SAFETY: initialized once by hostfxr_initialize_for_runtime_config and never
        // used after BridgeLibs drops its hostfxr Library.
        unsafe {
            if let Some(close) = HOSTFXR_CLOSE.get() {
                close(self.0);
            }
        }
    }
}

// SAFETY: hostfxr's runtime context and CoreCLR entry points are process-global and
// thread-safe; all bridge calls are additionally serialized by `BRIDGE_LOCK`.
unsafe impl Send for BridgeLibs {}
unsafe impl Sync for BridgeLibs {}

static BRIDGE: OnceLock<Result<Arc<BridgeLibs>, String>> = OnceLock::new();
static HOSTFXR_CLOSE: OnceLock<HostfxrClose> = OnceLock::new();
static BRIDGE_LOCK: Mutex<()> = Mutex::new(());

/// 给托管进程设置程序集探测路径。托管的 TOM/ADOMD 程序集随安装包放在 assets/lib，
/// 不能依赖 GAC（旧版本会在 Server.Connect 时抛 WindowsImpersonationContext）。
fn native_env() -> Result<Vec<PathBuf>, String> {
    let assets = paths::assets_dir();
    let bridge_dir = bridge_dir();
    let lib_dir = assets.join("lib");
    let runtime_dir = latest_runtime_dir().ok_or_else(|| {
        // 常见误装：机器上只有 32 位 .NET 8（C:\Program Files (x86)\dotnet），
        // x64 目录仍是 .NET 6 或为空。Nexus 是 x64 进程，加载不了 32 位运行时，
        // 提示里必须点明要装 x64 版本，否则用户会以为已经装过了。
        if x86_runtime_has_net8() {
            "只找到 32 位 .NET 8 运行时，Nexus 需要 64 位版本：请安装 .NET 8 Desktop Runtime (x64)"
                .to_string()
        } else {
            "未找到 .NET 8 运行时（Microsoft.NETCore.App 8.0.x x64）".to_string()
        }
    })?;

    // Component dependency resolution probes the DLL's directory, so the bridge
    // assembly ships next to the bundled TOM/ADOMD assemblies in assets/lib.
    let bridge_dll = lib_dir.join("NexusBridge.dll");
    let runtime_config = bridge_dir.join("NexusBridge.runtimeconfig.json");
    if !bridge_dll.is_file() {
        return Err(format!("缺少托管桥接程序集：{}", bridge_dll.display()));
    }
    if !runtime_config.is_file() {
        return Err(format!("缺少托管运行时配置：{}", runtime_config.display()));
    }

    let mut trusted = Vec::new();
    for dll in sorted_dlls(&runtime_dir) {
        trusted.push(dll);
    }
    for dll in sorted_dlls(&lib_dir) {
        trusted.push(dll);
    }
    trusted.push(bridge_dll.clone());
    // hostfxr 的组件依赖解析发生在 TRUSTED_PLATFORM_ASSEMBLIES 设置之前，
    // 因此它不会自动探测 assets/lib；把桥接 DLL 放在/lib 同目录的硬链接，
    // 让 corehost_resolve_component_dependencies 的 “local dir” 阶段直接看到全部 AMO DLL。
    let trusted_env = join_paths(&trusted);

    // SAFETY: set_var is safe on Windows; altering process env here is intentional so
    // CoreCLR resolves bundled assemblies before any GAC copy.
    unsafe {
        std::env::set_var("TRUSTED_PLATFORM_ASSEMBLIES", &trusted_env);
        std::env::set_var("PROBING_DIRECTORIES", join_paths(&[lib_dir, runtime_dir]));
    }
    Ok(vec![bridge_dll, runtime_config])
}

fn latest_runtime_dir() -> Option<PathBuf> {
    let root = dotnet_root().join("shared").join("Microsoft.NETCore.App");
    let mut versions: Vec<PathBuf> = std::fs::read_dir(&root)
        .ok()?
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.is_dir() && p.join("System.Private.CoreLib.dll").is_file())
        .collect();
    // Prefer the newest 8.0.x patch available.
    versions.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
    versions
        .into_iter()
        .find(|p| {
            p.file_name()
                .and_then(OsStr::to_str)
                .unwrap_or("")
                .starts_with("8.")
        })
        .or_else(|| versions_first(&root))
}

fn versions_first(root: &Path) -> Option<PathBuf> {
    let mut all: Vec<PathBuf> = std::fs::read_dir(root)
        .ok()?
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.is_dir() && p.join("System.Private.CoreLib.dll").is_file())
        .collect();
    all.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
    all.into_iter().next()
}

fn sorted_dlls(dir: &Path) -> Vec<PathBuf> {
    let mut dlls: Vec<PathBuf> = std::fs::read_dir(dir)
        .ok()
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.extension().and_then(OsStr::to_str) == Some("dll"))
        .collect();
    dlls.sort();
    dlls
}

fn join_paths(paths: &[PathBuf]) -> String {
    paths
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join(";")
}

fn wide(path: &Path) -> Vec<u16> {
    path.as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn dotnet_root() -> PathBuf {
    let program_files = std::env::var_os("ProgramFiles")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Program Files"));
    program_files.join("dotnet")
}

/// 32 位 dotnet 根目录（ProgramFiles(x86)\dotnet）里是否有 .NET 8。
/// 只用于生成更准确的诊断信息：x64 进程加载不了它们。
fn x86_runtime_has_net8() -> bool {
    let program_files_x86 = std::env::var_os("ProgramFiles(x86)")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Program Files (x86)"));
    let root = program_files_x86
        .join("dotnet")
        .join("shared")
        .join("Microsoft.NETCore.App");
    std::fs::read_dir(&root)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .any(|e| e.file_name().to_string_lossy().starts_with("8."))
}

fn hostfxr_path() -> Result<PathBuf, String> {
    let root = dotnet_root().join("host").join("fxr");
    let mut versions: Vec<PathBuf> = std::fs::read_dir(&root)
        .map_err(|e| format!("找不到 .NET host/fxr 目录：{e}"))?
        .filter_map(Result::ok)
        .map(|e| e.path().join("hostfxr.dll"))
        .filter(|p| p.is_file())
        .collect();
    versions.sort_by(|a, b| b.parent().cmp(&a.parent()));
    versions
        .into_iter()
        .next()
        .ok_or_else(|| "未找到 hostfxr.dll，请安装 .NET 8 运行时".to_string())
}

fn init_bridge() -> Result<Arc<BridgeLibs>, String> {
    let (bridge_dll, runtime_config) = {
        let paths = native_env()?;
        (paths[0].clone(), paths[1].clone())
    };
    let hfxr = hostfxr_path()?;

    // SAFETY: load a well-known OS library by absolute path; symbols are checked below.
    unsafe {
        let hostfxr = Library::new(&hfxr).map_err(|e| format!("加载 hostfxr.dll 失败：{e}"))?;
        let init: Symbol<HostfxrInitialize> = hostfxr
            .get(b"hostfxr_initialize_for_runtime_config\0")
            .map_err(|e| format!("读取 hostfxr 初始化函数失败：{e}"))?;
        let get_delegate: Symbol<HostfxrGetDelegate> = hostfxr
            .get(b"hostfxr_get_runtime_delegate\0")
            .map_err(|e| format!("读取 hostfxr delegate 函数失败：{e}"))?;
        let close: HostfxrClose = *hostfxr
            .get::<HostfxrClose>(b"hostfxr_close\0")
            .map_err(|e| format!("读取 hostfxr_close 失败：{e}"))?;
        let _ = HOSTFXR_CLOSE.set(close);

        let cfg = wide(&runtime_config);
        // Include assets/dotnet in the probing path so the component resolver finds
        // the runtime config and the managed bridge before hostfxr initializes.
        let dotnet_root = wide(&dotnet_root());
        let params = HostfxrInitializeParameters {
            size: std::mem::size_of::<HostfxrInitializeParameters>(),
            host_path: ptr::null(),
            dotnet_root: dotnet_root.as_ptr(),
        };
        let mut ctx: *mut c_void = ptr::null_mut();
        let rc = init(cfg.as_ptr(), &params, &mut ctx as *mut *mut c_void);
        if rc < 0 || ctx.is_null() {
            return Err(format!("初始化 CoreCLR 失败（hostfxr 返回 {rc:#x}）"));
        }
        let context = HostContext(ctx);

        let mut raw_delegate: *mut c_void = ptr::null_mut();
        // hdt_load_assembly_and_get_function_pointer == 5 in hostfxr's enum.
        let rc = get_delegate(context.0, 5, &mut raw_delegate);
        if rc < 0 || raw_delegate.is_null() {
            return Err(format!("获取 hostfxr 程序集加载器失败（返回 {rc}）"));
        }
        // SAFETY: hostfxr returned a function pointer for the requested delegate type.
        let loader: LoadAssembly = std::mem::transmute::<*mut c_void, LoadAssembly>(raw_delegate);
        let assembly = wide(&bridge_dll);
        let type_name: Vec<u16> = "NexusNative.Bridge, NexusBridge\0".encode_utf16().collect();
        let run_name: Vec<u16> = "Run\0".encode_utf16().collect();
        let take_name: Vec<u16> = "Take\0".encode_utf16().collect();
        let reset_name: Vec<u16> = "Reset\0".encode_utf16().collect();

        let mut run_ptr: *mut c_void = ptr::null_mut();
        let rc = loader(
            assembly.as_ptr(),
            type_name.as_ptr(),
            run_name.as_ptr(),
            ptr::null(),
            ptr::null(),
            &mut run_ptr,
        );
        if rc < 0 || run_ptr.is_null() {
            return Err(format!(
                "取托管 Run 函数失败（返回 {rc:#x}）；请确认桥接方法签名是 int(IntPtr,int)"
            ));
        }
        let mut take_ptr: *mut c_void = ptr::null_mut();
        let rc = loader(
            assembly.as_ptr(),
            type_name.as_ptr(),
            take_name.as_ptr(),
            ptr::null(),
            ptr::null(),
            &mut take_ptr,
        );
        if rc < 0 || take_ptr.is_null() {
            return Err(format!("取托管 Take 函数失败（返回 {rc:#x}）"));
        }
        let mut reset_ptr: *mut c_void = ptr::null_mut();
        let rc = loader(
            assembly.as_ptr(),
            type_name.as_ptr(),
            reset_name.as_ptr(),
            ptr::null(),
            ptr::null(),
            &mut reset_ptr,
        );
        if rc < 0 || reset_ptr.is_null() {
            return Err(format!("取托管 Reset 函数失败（返回 {rc:#x}）"));
        }

        let run: Symbol<BridgeRun> = std::mem::transmute(run_ptr);
        let take: Symbol<BridgeTake> = std::mem::transmute(take_ptr);
        let reset: Symbol<BridgeReset> = std::mem::transmute(reset_ptr);

        Ok(Arc::new(BridgeLibs {
            _hostfxr: hostfxr,
            _ctx: context,
            run,
            take,
            reset,
        }))
    }
}

fn bridge() -> Result<Arc<BridgeLibs>, String> {
    BRIDGE.get_or_init(init_bridge).clone()
}

/// 调用托管桥接。输入/输出均为 JSON；结果中的 `success=false` 会转换成 Err。
pub fn call_native(payload: &Value) -> Result<Value, String> {
    let payload_text =
        serde_json::to_string(payload).map_err(|e| format!("托管桥接请求序列化失败：{e}"))?;
    let bridge = bridge()?;
    let guard = BRIDGE_LOCK
        .lock()
        .map_err(|_| "托管桥接锁已损坏".to_string())?;
    let _guard = guard;
    unsafe {
        (bridge.reset)(ptr::null(), 0);
        let input: Vec<u16> = payload_text
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();
        let len = (bridge.run)(input.as_ptr(), (input.len() - 1) as i32);
        let mut buf = vec![0u8; len.max(0) as usize];
        let got = (bridge.take)(buf.as_mut_ptr(), buf.len() as i32);
        (bridge.reset)(ptr::null(), 0);
        if got <= 0 {
            return Err(format!("托管桥接未返回结果（声明 {len} 字节）"));
        }
        buf.truncate(got as usize);
        let text = String::from_utf8(buf).map_err(|e| format!("托管桥接返回非法 UTF-8：{e}"))?;
        let value: Value = serde_json::from_str(&text)
            .map_err(|e| format!("托管桥接返回非法 JSON：{e}；原文：{text}"))?;
        if value.get("success").and_then(Value::as_bool) == Some(false) {
            return Err(value
                .get("msg")
                .and_then(Value::as_str)
                .unwrap_or("托管桥接调用失败")
                .to_string());
        }
        Ok(value)
    }
}

pub fn dotnet_status() -> Value {
    let runtime = latest_runtime_dir().map(|p| p.to_string_lossy().into_owned());
    let hostfxr = hostfxr_path()
        .ok()
        .map(|p| p.to_string_lossy().into_owned());
    let bridge_path = bridge_dir().join("NexusBridge.dll");
    let bridge_exists = bridge_path.is_file();
    let available = runtime.is_some() && hostfxr.is_some() && bridge_exists && bridge().is_ok();
    json!({
        "available": available,
        "hostfxr": hostfxr,
        "runtime": runtime,
        "bridge": bridge_path.to_string_lossy(),
        "bridge_exists": bridge_exists,
        "runtime_config": bridge_dir().join("NexusBridge.runtimeconfig.json").to_string_lossy(),
        "message": if available {
            "已检测到 .NET 8 运行时和 Nexus 托管桥接。"
        } else if x86_runtime_has_net8() {
            "只检测到 32 位 .NET 8 运行时，Nexus 需要 64 位版本。请安装 .NET 8 Desktop Runtime (x64) 后重启 Nexus。"
        } else {
            "未检测到可用的 .NET 8 运行时。请安装 .NET 8 Desktop Runtime (x64) 后重启 Nexus。"
        },
    })
}

fn bridge_dir() -> PathBuf {
    paths::assets_dir().join("dotnet")
}

pub fn native_available() -> bool {
    bridge().is_ok()
}

pub fn native_ping() -> Result<Value, String> {
    let payload = json!({"op": "ping"});
    call_native(&payload)
}

/// Resolve the first catalog through the persistent in-process ADOMD connection.
pub fn native_catalog(port: u16) -> Result<String, String> {
    let value = call_native(&json!({
        "op": "adomd.query",
        "port": port,
        "query": "SELECT [CATALOG_NAME] FROM $SYSTEM.DBSCHEMA_CATALOGS",
        "catalog": "",
        "topN": 1,
    }))?;
    let cat = value
        .get("data")
        .and_then(Value::as_array)
        .and_then(|rows| rows.first())
        .and_then(|row| {
            row.get("CATALOG_NAME")
                .or_else(|| row.get("CatalogName"))
                .or_else(|| row.get("catalog_name"))
        })
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    Ok(cat)
}

/// TOM 连接复用：托管端缓存同一个 Server 实例；每次写入前确保端口一致。
pub fn connect_tom(port: u16) -> Result<Value, String> {
    // 若端口变化，先断开旧连接再建立新连接。托管端 tom.connect 内部也会
    // DisconnectTom，这里只负责让 Rust 侧缓存失效。
    if let Ok(guard) = tom_port().lock() {
        if guard.is_some() {
            let _ = call_native(&json!({"op": "tom.disconnect"}));
        }
    }
    let value = call_native(&json!({"op": "tom.connect", "port": port}))?;
    if let Ok(mut guard) = tom_port().lock() {
        *guard = Some(port);
    }
    Ok(value)
}

/// 已连接 TOM 的端口；批量操作里避免每次都断开重连（每次重连约 400ms）。
static TOM_PORT: OnceLock<Mutex<Option<u16>>> = OnceLock::new();

fn tom_port() -> &'static Mutex<Option<u16>> {
    TOM_PORT.get_or_init(|| Mutex::new(None))
}

/// 确保托管端已连接到指定端口，端口一致时直接复用现有连接。
pub fn ensure_tom(port: u16) -> Result<(), String> {
    if let Ok(guard) = tom_port().lock() {
        if *guard == Some(port) {
            return Ok(());
        }
    }
    connect_tom(port).map(|_| ())
}

/// 断开后失效缓存，供切换连接时调用。
pub fn disconnect_tom() {
    if let Ok(mut guard) = tom_port().lock() {
        *guard = None;
    }
}

pub fn measure_exists_globally(port: u16, catalog: &str, name: &str) -> Result<bool, String> {
    ensure_tom(port)?;
    let value = call_native(&json!({
        "op": "tom.apply",
        "action": "findmeasureglobal",
        "port": port,
        "catalog": catalog,
        "name": name,
    }))?;
    Ok(value
        .get("exists")
        .and_then(Value::as_bool)
        .unwrap_or(false))
}

pub fn table_exists(port: u16, catalog: &str, table: &str) -> Result<bool, String> {
    ensure_tom(port)?;
    let value = call_native(&json!({
        "op": "tom.apply",
        "action": "tableexists",
        "port": port,
        "catalog": catalog,
        "table": table,
    }))?;
    Ok(value
        .get("exists")
        .and_then(Value::as_bool)
        .unwrap_or(false))
}

pub fn tom_measure_apply(request: &Value) -> Result<Value, String> {
    let port = request
        .get("port")
        .and_then(Value::as_u64)
        .ok_or_else(|| "缺少端口号".to_string())? as u16;
    ensure_tom(port)?;
    call_native(request)
}

/// 通过已连接的 TOM Server.Execute 执行 TMSL（不需要 HTTP XMLA 端点）。
pub fn execute_tmsl_native(port: u16, catalog: &str, tmsl: &Value) -> Result<(), String> {
    let tmsl_text = serde_json::to_string(tmsl).map_err(|e| format!("TMSL 序列化失败：{e}"))?;
    ensure_tom(port)?;
    call_native(&json!({
        "op": "tom.tmsl",
        "port": port,
        "catalog": catalog,
        "package": "model-tool",
        "tmsl": tmsl_text,
    }))?;
    Ok(())
}

/// 通过 TOM 的 TMDL 反序列化直接部署完整表/度量值结构（Python 版 deploy_tmdl_content 等价路径）。
pub fn deploy_tmdl_structured(
    port: u16,
    catalog: &str,
    tmdl: &str,
    package: &str,
) -> Result<Value, String> {
    ensure_tom(port)?;
    call_native(&json!({
        "op": "tom.tmdl.structured",
        "port": port,
        "catalog": catalog,
        "package": package,
        "tmdl": tmdl,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dotnet_status_reports_runtime_requirement() {
        let status = dotnet_status();
        assert!(status.get("available").is_some());
        assert!(status.get("message").and_then(Value::as_str).is_some());
        assert!(status
            .get("runtime_config")
            .and_then(Value::as_str)
            .is_some());
    }

    #[test]
    fn bridge_assembly_is_adjacent_to_bundled_libraries() {
        let assets = paths::assets_dir();
        assert!(assets.join("lib").join("NexusBridge.dll").is_file());
        assert!(assets
            .join("dotnet")
            .join("NexusBridge.runtimeconfig.json")
            .is_file());
    }

    #[test]
    fn runtime_config_requests_net8() {
        let cfg = include_str!("../../assets/dotnet/NexusBridge.runtimeconfig.json");
        assert!(cfg.contains("net8.0"));
        assert!(cfg.contains("Microsoft.NETCore.App"));
    }

    #[test]
    fn bridge_source_exports_required_entrypoints() {
        let src = include_str!("../dotnet/NexusBridge.cs");
        assert!(src.contains("public static int Run(IntPtr arg, int len)"));
        assert!(src.contains("public static int Take(IntPtr dest, int capacity)"));
        assert!(src.contains("public static int Reset(IntPtr arg, int len)"));
        assert!(src.contains("case \"tom.tmsl\""));
        assert!(src.contains("case \"tom.tmdl.structured\""));
    }

    #[test]
    fn join_paths_uses_semicolon() {
        assert_eq!(
            join_paths(&[PathBuf::from(r"C:\a"), PathBuf::from(r"D:\b")]),
            r"C:\a;D:\b"
        );
    }

    #[test]
    #[ignore = "requires .NET 8 runtime, bundled bridge assets and a live Power BI Desktop"]
    fn native_connect_live() {
        let instances = crate::core::pbi_ports::scan_ports();
        let port = instances.first().map(|p| p.port).unwrap_or(62313);
        let value = connect_tom(port).expect("native TOM connect failed");
        assert_eq!(
            value.get("transport").and_then(Value::as_str),
            Some("dotnet-native")
        );
    }

    #[test]
    #[ignore = "requires .NET 8 runtime, bundled bridge assets and a live Power BI Desktop"]
    fn native_dax_live() {
        let instances = crate::core::pbi_ports::scan_ports();
        let port = instances.first().map(|p| p.port).unwrap_or(62313);
        let value = call_native(&json!({
            "op": "adomd.query",
            "port": port,
            "query": "EVALUATE ROW(\"ok\", 1)",
            "topN": 5,
        }))
        .expect("native ADOMD query failed");
        assert_eq!(
            value.get("transport").and_then(Value::as_str),
            Some("dotnet-native")
        );
    }
}

#[cfg(test)]
mod bridge_probe_tests {
    /// 临时探针：验证 assets/lib 的新 NexusBridge.dll 能经 hostfxr 加载并响应 ping。
    /// 需要真机 .NET 8 运行时；CI 上无运行时时会失败，因此仅手动 --ignored 运行。
    #[test]
    #[ignore]
    fn rebuilt_bridge_dll_loads_and_pings() {
        let v = super::native_ping().expect("ping 失败：桥接 DLL 无法加载");
        assert_eq!(
            v.get("success").and_then(serde_json::Value::as_bool),
            Some(true)
        );
        println!("ping = {v}");
    }
}
