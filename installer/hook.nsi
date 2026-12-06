; Nexus NSIS installer hook — register the app as a Power BI external tool,
; and install the .NET 8 runtime when it is missing.
;
; Tauri 的 NSIS 模板会在安装完成后执行 NSIS_HOOK_POSTINSTALL。这里用
; nsis_tauri_utils::StrReplace 把 Windows 路径里的反斜杠转义为 JSON 的 \\，
; 并先创建 External Tools 目录（新机器上可能不存在）。
;
; iconData 由首次启动 src/core/pbitool.rs 的 register() 重写为桌面图标 icons/128x128.png 的 base64，
; 该图标带透明通道，夜间模式下不会出现白色方块。
;
; 卸载时 NSIS_HOOK_POSTUNINSTALL 删除注册文件，Power BI 外部工具列表
; 随之消失；应用数据目录不动。

; ---------- .NET 8 运行时 ----------
; Nexus 的进程内 TOM/CLR 桥接需要 Microsoft.NETCore.App 8.0.x（hostfxr）。
; 安装包内嵌官方运行时安装器（installer/dotnet-runtime-8-installer.exe，随
; bundle.resources 解到 $INSTDIR），检测到未安装时静默安装，装完删除安装器。
;
; 检测方式：查 %ProgramFiles%\dotnet\shared\Microsoft.NETCore.App\8.*。
; 安装参数 /install /quiet /norestart 是微软官方推荐的无提示安装方式。
!macro NSIS_HOOK_POSTINSTALL
  ; ---- .NET 8 运行时检测与安装 ----
  ; 用 cmd 列出 Microsoft.NETCore.App 下的版本目录（IfFileExists 不支持通配符）。
  ; Nexus 是 x64 进程，只能加载 64 位 hostfxr，因此**只检查 64 位 dotnet 根目录**。
  ; 旧逻辑同时检查 32 位目录，任一存在 8.x 即判为已安装；当机器上装了 x86 版
  ; .NET 8、x64 只有 .NET 6 时会误判，导致 x64 运行时始终缺失、模型写入降级。
  StrCpy $3 ""
  nsExec::ExecToStack 'cmd /c dir /b "$PROGRAMFILES64\dotnet\shared\Microsoft.NETCore.App" 2>nul | findstr /b /c:"8."'
  Pop $0    ; 退出码
  Pop $1    ; stdout
  StrCpy $3 $1
  StrCmp $3 "" dotnet_missing dotnet_ok

  dotnet_missing:
    ; 完整版：安装包内嵌运行时安装器，本地静默安装。
    IfFileExists "$INSTDIR\installer\dotnet-runtime-8-installer.exe" 0 dotnet_online
      DetailPrint "Installing bundled .NET 8 runtime (x64)..."
      nsExec::Exec '"$INSTDIR\installer\dotnet-runtime-8-installer.exe" /install /quiet /norestart'
      Pop $0
      ; 0 = 成功；1602/1603/1641/3010 是常见成功变体（含需重启）。
      DetailPrint ".NET 8 runtime install exit code: $0"
      Delete "$INSTDIR\installer\dotnet-runtime-8-installer.exe"
      Goto dotnet_verify

    ; 轻量版：无内嵌安装器，联网下载后安装。下载失败不阻断 Nexus 安装，
    ; 应用会以兼容模式运行（连接/查询正常，模型写入降级 PowerShell）。
  dotnet_online:
    DetailPrint "Downloading .NET 8 runtime..."
    ; 写成临时 .ps1 再执行：NSIS 字符串里嵌套 PowerShell 的引号与 $ 极易转义出错，
    ; 用 FileWrite 逐行生成脚本最可靠（$$ 表示字面 $，$TEMP 由 NSIS 展开）。
    FileOpen $9 "$TEMP\nexus-download-dotnet8.ps1" w
    StrCmp $9 "0" dotnet_download_failed
    FileWrite $9 "$$ProgressPreference = 'SilentlyContinue'$\r$\n"
    FileWrite $9 "try {$\r$\n"
    FileWrite $9 "  Invoke-WebRequest -Uri 'https://aka.ms/dotnet/8.0/windowsdesktop-runtime-win-x64.exe' -OutFile '$TEMP\nexus-dotnet8.exe' -UseBasicParsing -TimeoutSec 600$\r$\n"
    FileWrite $9 "  exit 0$\r$\n"
    FileWrite $9 "} catch { exit 1 }$\r$\n"
    FileClose $9
    nsExec::ExecToStack 'powershell -NoProfile -ExecutionPolicy Bypass -File "$TEMP\nexus-download-dotnet8.ps1"'
    Pop $0
    Delete "$TEMP\nexus-download-dotnet8.ps1"
    StrCmp $0 "0" 0 dotnet_download_failed
      DetailPrint "Installing downloaded .NET 8 runtime (x64)..."
      nsExec::Exec '"$TEMP\nexus-dotnet8.exe" /install /quiet /norestart'
      Pop $0
      DetailPrint ".NET 8 runtime install exit code: $0"
      Delete "$TEMP\nexus-dotnet8.exe"
      Goto dotnet_verify
    dotnet_download_failed:
      DetailPrint "Could not download the .NET 8 runtime; Nexus will run in compatibility mode."
      MessageBox MB_ICONINFORMATION|MB_OK "Could not download the .NET 8 runtime (x64).$\r$\nNexus is installed and will run in compatibility mode (model writes use PowerShell).$\r$\n$\r$\nYou can install it later from https://aka.ms/dotnet/8.0/runtime"
      Goto dotnet_verify

  ; 安装后复核：只有 64 位目录里真的出现 8.x 才算成功，否则明确告知用户。
  dotnet_verify:
    nsExec::ExecToStack 'cmd /c dir /b "$PROGRAMFILES64\dotnet\shared\Microsoft.NETCore.App" 2>nul | findstr /b /c:"8."'
    Pop $0
    Pop $1
    StrCpy $3 $1
    StrCmp $3 "" dotnet_verify_failed dotnet_done
    dotnet_verify_failed:
      DetailPrint ".NET 8 x64 runtime still missing after install attempt."
      MessageBox MB_ICONEXCLAMATION|MB_OK "The .NET 8 Desktop Runtime (x64) could not be installed automatically.$\r$\nModel write features will run in compatibility mode (PowerShell).$\r$\n$\r$\nInstall it manually from https://aka.ms/dotnet/8.0/runtime and restart Nexus."
      Goto dotnet_done

  dotnet_ok:
    ; 已安装运行时：删除随包安装器（轻量版没有该文件，Delete 对不存在文件无害）。
    Delete "$INSTDIR\installer\dotnet-runtime-8-installer.exe"

  dotnet_done:

  ; ---- Power BI 外部工具注册 ----
  ; 目标目录：优先 32 位 Common Files（Power BI Desktop 实际读取的位置），
  ; 不存在时回退到当前架构的 $COMMONFILES。
  StrCpy $1 "$COMMONFILES32\Microsoft Shared\Power BI Desktop\External Tools"
  IfFileExists "$COMMONFILES32\*.*" 0 use_native_common
    Goto have_common
  use_native_common:
    StrCpy $1 "$COMMONFILES\Microsoft Shared\Power BI Desktop\External Tools"
  have_common:
  CreateDirectory "$1"

  ; JSON 字符串中的 \ 必须写成 \\（$INSTDIR 形如 C:\Program Files\Nexus）。
  StrCpy $2 "$INSTDIR\nexus-rust.exe"
  nsis_tauri_utils::StrReplace $2 "\" "\\"
  Pop $2

  ; 用 $\" 转义双引号；避免 $\t（tab）与后续字符产生解析歧义。
  FileOpen $0 "$1\nexus.pbitool.json" w
  StrCmp $0 "0" done_write
    FileWrite $0 "{$\r$\n"
    FileWrite $0 "$\"version$\": $\"1.0$\",$\r$\n"
    FileWrite $0 "$\"name$\": $\"Nexus$\",$\r$\n"
    FileWrite $0 "$\"description$\": $\"DAX and Power BI model workbench$\",$\r$\n"
    FileWrite $0 "$\"path$\": $\"$2$\",$\r$\n"
    FileWrite $0 "$\"arguments$\": $\"$\"$\r$\n"
    FileWrite $0 "}$\r$\n"
    FileClose $0
  done_write:
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$COMMONFILES32\Microsoft Shared\Power BI Desktop\External Tools\nexus.pbitool.json"
  Delete "$COMMONFILES\Microsoft Shared\Power BI Desktop\External Tools\nexus.pbitool.json"
!macroend
