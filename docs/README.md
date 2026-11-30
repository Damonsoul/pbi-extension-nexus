# Nexus · Rust 版

基于 Tauri 2 的桌面重写版本，UI 为简洁风格，配置/会话/备份格式与原版兼容。

## 快速开始

```powershell
$env:HTTP_PROXY="http://127.0.0.1:7897"; $env:HTTPS_PROXY="http://127.0.0.1:7897"
$env:TEMP="D:\Project\tmp\dax-cli\rust\.tmp"; $env:TMP="D:\Project\tmp\dax-cli\rust\.tmp"
$env:CARGO_PROFILE_DEV_DEBUG="0"; $env:CARGO_PROFILE_TEST_DEBUG="0"
cd D:\Project\tmp\dax-cli\rust
cargo run
```

发布版可直接双击运行：`D:\Project\tmp\dax-cli\rust\target\release\nexus-rust.exe`。

若启动时报「拒绝访问 (os error 5)」或窗口不出现，设置环境变量 `NEXUS_WEBVIEW_DATA_DIR` 指向一个可写目录后重试；程序默认会自动挑选可执行文件同目录 / 临时目录等可写位置作为 WebView2 数据目录（见 `DECISIONS.md` ADR-012）。

## 功能

- DAX 函数搜索与格式化
- 时间智能模板（7 套）→ TMDL 度量生成
- OpenAI 兼容模型流式对话（SSE）
- 会话管理（新建/重命名/删除/恢复损坏记录）
- 工具权限分组配置
- 配置编辑（与原版 config.json 完全兼容）
- 备份/恢复（nexus-backup v1 封套，可选口令加密）
- 原生中英文切换（侧栏底部「中 / EN」；界面文案与提示消息均本地化，偏好自动记忆）
- 资讯页：案例看板、最新文章、社区支持 JSON（网络优先，离线回退本地缓存）
- HTML 图表主题：5 套冷色主题，CSS 预览与 DAX 主题度量值，可写入 PBIP 模型
- 会话 token 用量：累计输入/输出、上下文占比，聊天页实时显示
- 自动备份：按 autobackup.json 定时生成并轮转备份，设置页显示状态
- 实时模型：XMLA-over-HTTP 目录发现与 DAX 查询（需实例启用 XMLA 端点）
- Agent 工具：在「工具」页勾选后，聊天自动走 OpenAI function-calling 多轮调度（联网搜索、DAX 函数、PBIP 扫描、Agnes、图表主题）
- 远端同步：设置页可配置文件夹 / WebDAV / GitHub 私有仓库通道，三方合并 + 条件写，保留 displaced 副本；可开启按分钟自动同步

## 说明

- 授权体系已彻底移除，软件按 Apache-2.0 开源分发，无许可门禁。
- PBIP 已支持扫描、TMDL 解析/读写与页面/视觉对象浏览；Power BI TOM 与 HTML 图表深度操作尚在移植中，详见 `HANDOFF.md`。
- 文档与规则见 `MAP.md`、`GLOSSARY.md`、`RULES.md`、`DECISIONS.md`。
