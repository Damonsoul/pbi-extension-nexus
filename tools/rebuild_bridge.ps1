# 重新编译进程内 .NET 桥接 NexusBridge.dll（assets/lib 与 assets/dotnet 各一份）。
#
# 关键约束（2026-12-24 探针验证）：
# 1. 必须用 Roslyn csc（VS 2022 BuildTools 自带），不能用 Framework64 v4.0.30319
#    的老 csc —— 后者不把 façade 引用归一化，产物引用 mscorlib(Framework)，
#    hostfxr/CoreCLR 下 Run 函数解析失败（0x80131509）。
# 2. 输出路径必须叫 NexusBridge.dll：程序集名取自 /out 文件名，
#    Rust 侧按 "NexusNative.Bridge, NexusBridge" 定位，名字不符即 MissingMethod。
# 3. 引用集用 .NET 8 运行时目录的 façade（含 type-forwarding 的 mscorlib.dll），
#    不要混入 Framework 的 System.dll/System.Data.dll（身份不同会引发 CS1703/绑定冲突）。
# 4. 改完 src/dotnet/NexusBridge.cs 必须重跑本脚本并重编译，否则打包的 DLL 仍是旧逻辑。
#
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File tools\rebuild_bridge.ps1

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$src  = Join-Path $root 'src\dotnet\NexusBridge.cs'
$lib  = Join-Path $root 'assets\lib'
$rt   = 'C:\Program Files\dotnet\shared\Microsoft.NETCore.App\8.0.34'
$out  = Join-Path $env:TEMP 'NexusBridge_build\NexusBridge.dll'

$cscCandidates = @(
  'C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\MSBuild\Current\Bin\Roslyn\csc.exe',
  'C:\Program Files\Microsoft Visual Studio\2022\*\MSBuild\Current\Bin\Roslyn\csc.exe',
  'C:\Program Files (x86)\Microsoft Visual Studio\2019\*\MSBuild\Current\Bin\Roslyn\csc.exe'
)
$csc = $null
foreach ($c in $cscCandidates) {
  $hit = Get-Item $c -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($hit) { $csc = $hit.FullName; break }
}
if (-not $csc) { throw '未找到 Roslyn csc.exe（VS 2019/2022 BuildTools 或完整 VS 安装）' }

New-Item -ItemType Directory -Force -Path (Split-Path -Parent $out) | Out-Null
$refs = @(
  "$rt\mscorlib.dll",              # type-forwarding façade：ICloneable/MarshalByRefObject
  "$rt\netstandard.dll",
  "$rt\System.Runtime.dll",
  "$rt\System.Private.CoreLib.dll",
  "$rt\System.dll",                # 运行时目录的 façade 版（非 Framework）
  "$rt\System.Data.dll",
  "$rt\System.Data.Common.dll",
  "$rt\System.Collections.dll",
  "$rt\System.Linq.dll",
  "$rt\System.IO.dll",
  "$rt\System.Threading.dll",
  "$rt\System.Text.Encoding.Extensions.dll",
  "$rt\System.Runtime.Extensions.dll",
  "$rt\System.Runtime.InteropServices.dll",
  "$rt\System.Globalization.dll",
  "$rt\System.Diagnostics.Process.dll",
  "$rt\System.ComponentModel.Primitives.dll",
  "$rt\System.ComponentModel.TypeConverter.dll",
  "$lib\Microsoft.AnalysisServices.Core.dll",
  "$lib\Microsoft.AnalysisServices.Tabular.dll",
  "$lib\Microsoft.AnalysisServices.Tabular.Json.dll",
  "$lib\Microsoft.AnalysisServices.AdomdClient.dll"
)
$refArgs = @()
foreach ($r in $refs) { $refArgs += ('-reference:' + $r) }

& $csc -nologo -nostdlib+ -noconfig -target:library -optimize+ `
  -out:$out @refArgs $src
if ($LASTEXITCODE -ne 0) { throw "csc 失败（exit $LASTEXITCODE）" }

foreach ($dest in @((Join-Path $lib 'NexusBridge.dll'), (Join-Path $root 'assets\dotnet\NexusBridge.dll'))) {
  Copy-Item $out $dest -Force
  Write-Output "已更新 $dest"
}

# 冒烟：确认程序集名与类型可解析（需要 pwsh 7 / .NET Core 运行时）。
$pwsh = (Get-Command pwsh -ErrorAction SilentlyContinue)
if ($pwsh) {
  $smoke = Join-Path (Split-Path -Parent $out) 'smoke.ps1'
  @'
$a = [System.Runtime.Loader.AssemblyLoadContext]::Default.LoadFromAssemblyPath($args[0]);
Write-Output ('assembly: ' + $a.GetName().Name);
if ($a.GetName().Name -ne 'NexusBridge') { throw 'assembly name must be NexusBridge (from /out file name)' }
$t = $a.GetType('NexusNative.Bridge');
if (-not $t) { throw 'type NexusNative.Bridge not found' }
Write-Output ('Run: ' + $t.GetMethod('Run').ToString())
'@ | Set-Content -Path $smoke -Encoding UTF8
  & $pwsh.Source -NoProfile -ExecutionPolicy Bypass -File $smoke $out
}
Write-Output '完成。运行 `cargo test --lib rebuilt_bridge_dll -- --ignored` 可做 hostfxr 加载探针。'
