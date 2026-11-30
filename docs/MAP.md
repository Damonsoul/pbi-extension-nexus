# 项目地图（Rust 版）

本目录 `rust/` 是 Nexus 的 Rust + Tauri 2 重写版本，与 Python 原版并存，互不覆盖。

## 目录结构

```
rust/
├── Cargo.toml / build.rs / tauri.conf.json   # 构建与 Tauri 配置
├── src/
│   ├── main.rs          # windows 子系统入口
│   ├── lib.rs           # Tauri Builder、插件、命令注册
│   ├── state.rs         # AppState：配置、HTTP 客户端、会话缓存、代号
│   ├── commands.rs      # 统一 Tauri 命令层（ADR-008）
│   └── core/            # 纯逻辑，可独立测试
│       ├── config.rs         # config.json 兼容读写
│       ├── paths.rs          # %APPDATA%/Nexus 路径解析
│       ├── dax_functions.rs  # DAX 函数库检索
│       ├── time_intelligence.rs # SQLBI 时间智能模板引擎
│       ├── tool_display.rs   # 工具结果渲染（Mermaid/Markdown）
│       ├── tool_registry.rs  # 工具权限分组
│       ├── history.rs        # record.json 会话读写与损坏抢救
│       └── backup.rs         # nexus-backup v1 封套（PBKDF2+AES-GCM）
├── frontend/            # 简洁风格重写 UI（无 Bootstrap/React 等外部框架）
│                        # i18n.js = 原生中英文语言系统（zh-CN/en，localStorage 持久化）
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── assets/              # 从 Python 版复制的静态数据（DAX 函数、时间智能模板、市场库）
├── icons/               # 应用图标
└── *.md                 # 决策、地图、术语、交接、规则
```

## 原版到新版的映射

| 原版文件 | 新版位置 / 状态 |
| --- | --- |
| `src/dax_cli/main.py`（appBridge 入口、加密 GUI 服务） | `src/main.rs` + `src/lib.rs`；许可门已移除，不再需要 gui.enc 中间服务 |
| `src/dax_cli/config.py` | `src/core/config.rs`，键名与默认值逐一兼容 |
| `src/dax_cli/api.py`（单体桥接，约 130 方法） | `src/commands.rs` 按领域拆分为 `config_*` / `dax_*` / `ti_*` / `tool_*` / `conv_*` / `chat_*` / `backup_*` / `util_*` |
| `src/dax_cli/agent.py`、`chat_core/*` | `chat_stream`（reqwest SSE）+ `core/agent_tools.rs`（OpenAI function-calling 子集）+ `core/history.rs`（record.json） |
| `src/dax_cli/time_intelligence.py` | `core/time_intelligence.rs`（完整移植） |
| `src/dax_cli/dax_functions.py` + `assets/dax_functions.json` | `core/dax_functions.rs` + `assets/` |
| `src/dax_cli/tool_display.py` | `core/tool_display.rs` |
| `src/dax_cli/sync_backup.py` | `core/backup.rs`（封套格式兼容）+ `core/sync.rs`（folder/WebDAV/GitHub 三方合并同步） |
| `src/dax_cli/license_manager.py` | 已移除（ADR-003：授权体系彻底删除，无替代模块） |
| `src/dax_cli/gui/*`（Bootstrap + React + 混淆 JS） | `frontend/*` 完全重写为 简洁风格 |
| `src/dax_cli/pbip.py`（只读子集） | `src/core/pbip.rs`（`pbip_*` 命令 + 前端 PBIP 页面）：扫描、TMDL 解析/读写、页面/视觉对象 |
| `src/dax_cli/local_lib.py`、`skills.py` | `src/core/local_lib.rs`、`src/core/skills.rs`（`lib_*` / `skill_*` 命令 + 前端函数库/技能包页面） |
| `src/dax_cli/web_search.py`、`agnes_client.py` | `src/core/web_search.rs`、`src/core/agnes.rs`（`web_*` / `agnes_*` 命令 + 前端联网与 Agnes 页面） |
| `src/dax_cli/repository.py` 远程资讯 | `src/core/remote.rs`（网络优先 + 本地缓存回退） |
| `src/dax_cli/html_charts_css.py` 主题子集 | `src/core/html_charts.rs`（5 套主题、CSS 预览、DAX 主题度量值） |
| `src/dax_cli/tom_handler.py` XMLA 子集 | `src/core/xmla.rs`（目录发现、DAX 查询、列值枚举；需 XMLA HTTP 端点） |
| `src/dax_cli/tom_handler.py` .NET TOM、`html_charts.py` 完整图表模板 | 尚未移植，详见 HANDOFF.md |

## 数据兼容

- 配置：`%APPDATA%\Nexus\config.json`，未知键原样保留。
- 会话：`%APPDATA%\Nexus\conversations\<id>\record.json`，支持原版损坏抢救逻辑。
- 备份：`nexus-backup` v1 封套，PBKDF2-HMAC-SHA256 200000 轮 → zlib → AES-256-GCM（AAD `nexus-backup-v1`）+ sha256 校验和，可互相读写。
