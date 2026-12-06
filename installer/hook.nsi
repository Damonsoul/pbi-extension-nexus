; Nexus NSIS installer hook — register the app as a Power BI external tool.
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

!macro NSIS_HOOK_POSTINSTALL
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
