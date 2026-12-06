# 安装器资源

`dotnet-runtime-8-installer.exe` 是随安装包分发的 .NET 8 运行时安装器（约 58 MB），
**不提交进仓库**（见 `.gitignore`）。

## 用途

Nexus 的进程内 TOM/CLR 桥接需要 `Microsoft.NETCore.App 8.0.x`。
安装时 `hook.nsi` 的 `NSIS_HOOK_POSTINSTALL` 会检测该运行时：

- 已安装 → 删除随包安装器，节省磁盘
- 未安装 → 静默执行 `/install /quiet /norestart`，装完删除

## 本地构建前准备

CI 会自动下载，本地 `cargo tauri build` 前需手动执行一次：

```powershell
New-Item -ItemType Directory -Force -Path installer | Out-Null
Invoke-WebRequest -Uri "https://aka.ms/dotnet/8.0/windowsdesktop-runtime-win-x64.exe" `
  -OutFile "installer/dotnet-runtime-8-installer.exe"
```

如果只是想验证编译、不需要出安装包，可以临时注释 `tauri.conf.json`
`bundle.resources` 里的这一行——但这样打出的安装包不带运行时安装器。
