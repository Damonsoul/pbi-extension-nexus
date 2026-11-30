# 术语表

| 术语 | 含义 |
| --- | --- |
| DAX | Data Analysis Expressions，Power BI / Analysis Services 的表达式语言。 |
| TMDL | Tabular Model Definition Language，语义模型的文本定义格式。 |
| TOM | Tabular Object Model，通过 .NET/CLR 操作语义模型的对象模型。 |
| XMLA | XML for Analysis，Analysis Services 的 HTTP/SOAP 协议；DAX 查询通过 `Execute` 方法提交。 |
| PBIP | Power BI Project，以文件形式（`.pbip` + `report.json` + TMDL）管理报表的格式。 |
| SQLBI 时间智能模板 | 一组预置 DAX 度量模板（YTD/QTD/MTD/PY/YOY 等），原版以 `TimeIntelligence-01..07.json` 打包。 |
| record.json | 原版会话记录的单一数据源，含 `meta` / `root.turns` / `root.ui`。 |
| nexus-backup v1 | 原版备份/同步封套格式：canonical JSON + sha256 校验 + 可选口令加密。 |
| AAD | Additional Authenticated Data，AES-GCM 的附加认证数据；备份固定为 `nexus-backup-v1`。 |
| SSE | Server-Sent Events，`data: {...}` 分块流式响应，用于 LLM 流式输出。 |
| OpenAI 兼容接口 | 以 `/chat/completions` 为端点、Bearer 鉴权的聊天模型 HTTP API。 |
| 简洁风格 | 指 yetone/简洁的 UI：紧凑侧栏、卡片分区、克制配色（蓝/绿/紫），无重型框架。 |
| Tauri 命令 | Rust 侧 `#[tauri::command]` 函数，前端通过 `window.__TAURI_INTERNALS__.invoke` 调用。 |
| I18n | 内置语言系统：`frontend/i18n.js` 提供 zh-CN/en 词典、`I18n.t(key, vars)` 取词、语言持久化与 `langchange` 重绘事件。 |
