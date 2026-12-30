/* Nexus Pages 共享 i18n：dict 里 en 为源、zh 为译文，data-i18n 的值是 key。
 * 语言存 localStorage，三页同步；点击切换只替换 [data-i18n] 的文本。 */
(function () {
  'use strict';
  var KEY = 'nexus_pages_lang';

  var DICT = {
    'zh': {},
    'en': {}
  };

  // 注册词条：en 原文、zh 译文。调用 i18nPair('key','English','中文')。
  function pair(key, en, zh) {
    DICT.en[key] = en;
    DICT.zh[key] = zh;
  }

  // 页面标题（init 用 key 取）
  pair('_homeTitle', 'Nexus — Power BI semantic model workbench', 'Nexus — Power BI 语义模型工作台');
  pair('_relTitle', 'Release notes — Nexus', '发布说明 — Nexus');
  pair('_docTitle', 'Documentation — Nexus', '功能说明文档 — Nexus');

  // ---- 导航 / 通用 ----
  pair('nav.home', 'Home', '首页');
  pair('nav.features', 'Features', '功能');
  pair('nav.workflow', 'Get started', '上手');
  pair('nav.security', 'Privacy', '安全');
  pair('nav.release', 'Release notes', '发布说明');
  pair('nav.docs', 'Documentation', '功能文档');
  pair('nav.download', 'Download', '下载');
  pair('btn.get', 'Get it free', '免费获取');
  pair('lang.switch', 'EN', '中文');
  pair('lang.title', 'Switch language', '切换语言');
  pair('footer.made', 'Built with ♥ and Rust', '用 ♥ 和 Rust 构建');
  pair('footer.rights', 'Nexus · Power BI semantic model workbench', 'Nexus · Power BI 语义模型工作台');

  // ---- 首页 hero ----
  pair('hero.title1', 'The all-in-one workbench for', 'Power BI 语义模型的');
  pair('hero.title2', 'Power BI semantic models', '全能工作台');
  pair('hero.sub', 'DAX editing, model lineage, PBIP/TMDL offline editing, field parameters, function marketplace, MCP server and AI chat — one desktop app. Your data stays local.', 'DAX 编辑、模型血缘、PBIP/TMDL 离线编辑、字段参数、函数市场、MCP 服务器与 AI 对话 —— 一个桌面应用全装下，数据不出本机。');
  pair('hero.download', 'Download Windows installer', '下载 Windows 安装包');
  pair('hero.learn', 'Explore features', '了解全部功能');
  pair('hero.s1', 'Modules', '功能模块');
  pair('hero.s2', 'DAX functions', 'DAX 函数参考');
  pair('hero.s3', 'Runs locally', '本地运行');
  pair('hero.s4', 'UI languages', '语言界面');

  // ---- 首页 sections ----
  pair('sec.features.tag', 'Features', 'Features');
  pair('sec.features.title', 'One app for the whole modeling workflow', '一个应用，覆盖建模全流程');
  pair('sec.features.sub', 'From connecting a model and browsing its structure to writing DAX and letting AI edit it — every step has the right tool.', '从连接模型、浏览结构、写 DAX，到让 AI 直接改模型 —— 每一步都有顺手的工具。');
  pair('sec.work.tag', 'Workflow', 'Workflow');
  pair('sec.work.title', 'Get started in four steps', '四步开始');
  pair('sec.work.sub', 'First time here? Follow this order.', '第一次使用按这个顺序走一遍即可。');

  // 功能卡
  pair('f.model.t', 'Model view & lineage', '模型视图与血缘');
  pair('f.model.d', 'Browse tables, measures, relationships and lineage in one tree. Drag measures between display folders; right-click for quick actions.', '表 / 度量值树、关系血缘图、属性面板一站式浏览。拖拽移动度量值文件夹，右键即可增删改。');
  pair('f.dax.t', 'DAX editor', 'DAX 编辑器');
  pair('f.dax.d', 'Autocomplete, syntax highlighting, one-click formatting and find/replace. Drag a measure or column from the model tree to insert a reference.', '函数补全、语法高亮、一键格式化、查找替换。从模型树直接拖度量值或列进编辑器，引用自动生成。');
  pair('f.query.t', 'Query builder', 'DAX 查询构建器');
  pair('f.query.d', 'Build queries visually: pick tables, drag columns, set filters, then press Ctrl+Enter to see results before saving.', '可视化拼查询：选表、拖列、设筛选，Ctrl+Enter 直接执行看结果，验证度量值再落盘。');
  pair('f.lib.t', 'Function marketplace', '函数市场');
  pair('f.lib.d', 'Install community packages from the online library, or import/export .daxlib locally. Turn your measures into documented, reusable functions.', '在线库一键安装社区函数包，本地库导入导出 .daxlib。把常用度量值封装成带文档的函数，跨模型复用。');
  pair('f.ai.t', 'AI assistant', 'AI 智能对话');
  pair('f.ai.d', 'Edit models in natural language with @ references. Every write operation shows a preview and waits for your approval.', '自然语言改模型：@ 引用表、度量值或函数，AI 直接新增 / 修改 / 删除度量值。每次写操作先预览、经你审批才执行。');
  pair('f.pbip.t', 'PBIP / TMDL offline', 'PBIP / TMDL 离线编辑');
  pair('f.pbip.d', 'Edit TMDL files in a PBIP project without Power BI running, with built-in sync and backup.', '不连 Power BI 也能改模型：直接编辑 PBIP 目录里的 TMDL 文件，配合同步备份管理项目。');
  pair('f.params.t', 'Field parameters & dates', '字段参数与日期工具');
  pair('f.params.d', 'Generate field parameter tables, date tables, time-intelligence variants and holiday tables in one click.', '一键生成字段参数表、日期表、时间智能变体、节假日表 —— 常见建模体力活全部自动化。');
  pair('f.mcp.t', 'MCP server', 'MCP 服务器');
  pair('f.mcp.d', 'Built-in Model Context Protocol server lets external AI clients such as Claude query and modify your semantic model.', '内置 Model Context Protocol 服务器，让 Claude 等外部 AI 客户端直接查询与修改你的语义模型。');
  pair('t.tree', 'Tree view', '结构树');
  pair('t.lineage', 'Lineage', '血缘图');
  pair('t.drag', 'Drag & drop', '拖拽整理');
  pair('t.complete', 'Autocomplete', '智能补全');
  pair('t.format', 'Formatting', '格式化');
  pair('t.dragref', 'Drag to reference', '拖拽引用');
  pair('t.visual', 'Visual', '可视化');
  pair('t.instant', 'Instant run', '即时执行');
  pair('t.online', 'Online library', '在线库');
  pair('t.local', 'Local library', '本地库');
  pair('t.daxlib', '.daxlib', '.daxlib');
  pair('t.approve', 'Tool approval', '工具审批');
  pair('t.at', '@ references', '@ 引用');
  pair('t.multimodel', 'Multi-model', '多模型');
  pair('t.pbip', 'PBIP', 'PBIP');
  pair('t.tmdl', 'TMDL', 'TMDL');
  pair('t.offline', 'Offline', '离线');
  pair('t.params', 'Field params', '字段参数');
  pair('t.date', 'Date table', '日期表');
  pair('t.time', 'Time intelligence', '时间智能');
  pair('t.mcp', 'MCP', 'MCP');
  pair('t.extai', 'External AI', '外部 AI 接入');

  // 四步
  pair('w1.t', 'Connect a model', '连接模型');
  pair('w1.d', 'Open a pbix in Power BI Desktop — Nexus connects to the local model automatically. You can also open a PBIP folder for offline editing.', '打开 Power BI Desktop 并载入 pbix，Nexus 自动连上本地模型；也可直接打开 PBIP 目录离线编辑。');
  pair('w2.t', 'Find objects', '找到对象');
  pair('w2.d', 'Browse the model tree, search for tables and measures, right-click for actions. The property panel shows DAX, formatting and dependencies.', '在模型视图的树里浏览表和度量值，支持搜索与右键操作；属性面板显示 DAX、格式与依赖。');
  pair('w3.t', 'Write DAX or ask AI', '写 DAX 或让 AI 写');
  pair('w3.d', 'Use the DAX editor with autocomplete and formatting, or describe what you need in AI chat and let it edit the model.', 'DAX 编辑器带函数补全与格式化；或在智能对话里描述需求，让 AI 直接改模型。');
  pair('w4.t', 'Verify and save', '验证并保存');
  pair('w4.d', 'Run a query to confirm the result before saving. AI writes are previewed and applied only after you approve.', '执行查询确认结果，再保存；AI 的写操作也会先预览、经你确认后才落盘。');

  // 两块高亮
  pair('hl.editor.tag', 'Editor', 'Editor');
  pair('hl.editor.t', 'Write DAX like code', '写 DAX 像写代码一样顺');
  pair('hl.editor.d', 'Press Ctrl+Space for autocomplete across 508 documented functions, Ctrl+Shift+F to format. Drag measures or columns into the editor to insert references.', 'Ctrl+Space 唤出函数补全，508 个函数全部带中文文档与示例；Ctrl+Shift+F 一键格式化对齐。');
  pair('hl.editor.l1', 'Drag measures / columns from the model tree to insert references', '从模型树拖度量值 / 列进编辑器，引用自动生成');
  pair('hl.editor.l2', 'Autocomplete with signatures and parameter docs', '函数补全带签名与参数说明');
  pair('hl.editor.l3', 'Ctrl+F / Ctrl+H find and replace', 'Ctrl+F / Ctrl+H 查找替换');
  pair('hl.editor.l4', 'Dark mode throughout', '夜间模式全程护眼');
  pair('hl.ai.tag', 'AI Chat', 'AI Chat');
  pair('hl.ai.t', 'AI does the work, you decide', '让 AI 动手，你把关');
  pair('hl.ai.d', 'Describe what you need and use @ to reference objects. Each write shows a preview and only lands after you click Allow.', '对话里说明需求，用 @ 引用对象与函数库。AI 的每个写操作都先弹预览，你点允许才落盘 —— 安全感拉满。');
  pair('hl.ai.l1', '@ reference tables, measures and library functions', '@ 引用表 / 度量值 / 库函数');
  pair('hl.ai.l2', 'Tool calls require approval; remember your choice', '工具调用需审批，可记住选择');
  pair('hl.ai.l3', 'Automatic context compaction near the limit', '上下文接近上限自动压缩');
  pair('hl.ai.l4', 'Works with multiple OpenAI-compatible providers', '支持 OpenAI 兼容多家模型');
  pair('mock.you', 'You:', '你：');
  pair('mock.req', 'split @Total Sales into measures by region', '帮我把 @Total Sales 按区域拆成度量值');
  pair('mock.nx', 'Nexus: creating 4 measures:', 'Nexus：将创建 4 个度量值：');
  pair('mock.allow', '[ Preview DAX ]  [ ✓ Allow ]  [ ✗ Deny ]', '[ 预览 DAX ]  [ ✓ 允许 ]  [ ✗ 拒绝 ]');

  // 隐私
  pair('sec.priv.tag', 'Privacy', 'Privacy');
  pair('sec.priv.t', 'Local-first: your data stays on your machine', '本地优先，数据不出你的电脑');
  pair('sec.priv.d', 'Model data, config and chat history are stored locally. The network is used only when you send an AI message, browse the marketplace or check for updates.', '模型数据、配置、对话历史全部存本地；AI 只在你主动发消息时才联网。');
  pair('pr1.t', 'Local storage', '本地存储');
  pair('pr1.d', 'Connections, sessions and libraries live in your user profile — nothing is uploaded.', '连接信息、会话与函数库都在本机用户目录，不上传任何服务器。');
  pair('pr2.t', 'Tool approval', '工具审批');
  pair('pr2.d', 'Every AI write operation prompts for confirmation, with per-tool permissions.', 'AI 的写操作逐一弹窗确认，权限粒度到单个工具。');
  pair('pr3.t', 'Network only when needed', '仅在需要时联网');
  pair('pr3.d', 'Only AI chat, marketplace browsing and update checks touch the network.', '只有 AI 对话、函数市场浏览和更新检查访问网络。');
  pair('pr4.t', 'Self-contained runtime', '自包含运行时');
  pair('pr4.d', 'Native Rust + Tauri 2 app — install and run, no Python environment required.', 'Rust + Tauri 2 原生应用，安装即用，无需 Python 环境。');

  // 下载
  pair('dl.tag', 'Download', 'Download');
  pair('dl.t', 'Get started for free', '免费开始使用');
  pair('dl.d', 'PolyForm Noncommercial — free for personal, educational and other non-commercial use.', 'PolyForm Noncommercial 许可 —— 个人、教育与非商业用途免费。');
  pair('dl.btn', 'Windows installer', 'Windows 安装包');
  pair('dl.btn.full', 'Full version (includes .NET 8)', '完整版（内置 .NET 8）');
  pair('dl.btn.lite', 'Lite version (~13 MB)', '轻量版（约 13 MB）');
  pair('dl.repo', 'GitHub repository', 'GitHub 仓库');
  pair('dl.note', 'Registers as a Power BI Desktop external tool on install · Windows 10/11 x64', '安装后自动注册为 Power BI Desktop 外部工具 · 支持 Windows 10/11 x64');
  pair('dl.variant.note', 'The full version works offline. The lite version is smaller and fetches the .NET 8 runtime during installation.', '完整版离线可用；轻量版体积小，安装时联网自动获取 .NET 8 运行时。');

  pair('nav.latest', 'What’s new', '最新功能');
  pair('nav.support', 'Sponsor', '赞助支持');
  pair('hero.badge', 'Rust + Tauri 2 · Local-first · v2.2.12', 'Rust + Tauri 2 · 本地优先 · v2.2.12');
  pair('sec.latest.tag', 'What’s new', '最新功能');
  pair('sec.latest.title', 'More control for daily Power BI work', '让日常 Power BI 工作更顺手');
  pair('sec.latest.sub', 'The v2.2.12 main line adds focused tools for setup, recovery, cloud reports and safer editing.', 'v2.2.12 当前主线补齐设置、恢复、云端报表与更安全编辑所需的实用工具。');
  pair('f.settings.t', 'Settings search & unified UI', '设置搜索与统一 UI');
  pair('f.settings.d', 'Find settings by keyword and use consistent searchable dropdowns throughout the app.', '按关键词查找设置，应用内下拉选择器统一并支持搜索。');
  pair('f.sync.t', 'Sync and backup', '同步与备份');
  pair('f.sync.d', 'Create optional encrypted backups and sync configuration, conversations and project copies through supported channels.', '创建可选口令加密的备份，并通过支持的通道同步配置、会话与项目副本。');
  pair('f.cloud.t', 'Cloud reports', '云端报表');
  pair('f.cloud.d', 'Sign in to supported Power BI cloud environments, browse workspaces and reports, and open a report in the work area.', '登录支持的 Power BI 云端环境，浏览工作区与报表，并在工作区打开报表。');
  pair('f.insight.t', 'Nexus Insight / 灵枢', 'Nexus Insight / 灵枢');
  pair('f.insight.d', 'Ask questions about the current report in the side panel. Availability depends on the configured cloud and model connection.', '在报表旁的侧栏询问当前报表。实际可用性取决于已配置的云端环境与模型连接。');
  pair('f.pbipgate.t', 'PBIP experimental gate', 'PBIP 实验开关');
  pair('f.pbipgate.d', 'PBIP project operations require an explicit setting and remain off by default. Back up your project before enabling it.', 'PBIP 项目操作需要显式开启设置，默认关闭；开启前请先备份项目。');
  pair('f.htmleditor.t', 'HTML editor preview safety', 'HTML 编辑器预览安全');
  pair('f.htmleditor.d', 'Edit and preview HTML measures in the workspace, but treat previewed HTML as untrusted and avoid secrets or unsafe external resources.', '可在工作区编辑并预览 HTML 度量值，但要把预览内容当作不可信内容，避免放入密钥或不安全外链。');
  pair('t.search', 'Searchable', '可搜索');
  pair('t.backup', 'Recovery', '可恢复');
  pair('t.cloud', 'Power BI cloud', 'Power BI 云端');
  pair('t.ai', 'AI side panel', 'AI 侧栏');
  pair('t.experiment', 'Off by default', '默认关闭');
  pair('t.warning', 'Untrusted HTML', '不可信 HTML');
  pair('sec.support.tag', 'Support', '支持项目');
  pair('sec.support.title', 'Help keep Nexus moving', '支持 Nexus 持续更新');
  pair('sec.support.d', 'If Nexus helps your Power BI work, you can support development through the GitHub Sponsors account listed in the repository funding file.', '如果 Nexus 对你的 Power BI 工作有帮助，可以通过仓库资助文件中列出的 GitHub Sponsors 支持开发。');
  pair('sec.support.btn', 'GitHub Sponsors', 'GitHub Sponsors');
  pair('sec.support.note', 'No Buy Me a Coffee account is configured for this repository.', '本仓库未配置 Buy Me a Coffee 账户。');

  // 发布说明
  pair('rel.head.t', 'Release notes', '发布说明');
  pair('rel.current', 'current main', '当前 main');
  pair('rel.v2212.t', 'Current main: settings search, sync/backup, cloud reports and safer experimental editing', '当前 main：设置搜索、同步备份、云端报表与更安全的实验性编辑');
  pair('rel.v2212.1', '<b>Settings</b>: keyword search and consistent searchable dropdowns make larger settings pages easier to navigate.', '<b>设置</b>：关键词搜索与统一的可搜索下拉选择器，让设置项更多时也能快速定位。');
  pair('rel.v2212.2', '<b>Sync and backup</b>: keep encrypted local backups and synchronize supported configuration, conversation and project copies.', '<b>同步与备份</b>：保留可选加密的本地备份，并同步支持的配置、会话与项目副本。');
  pair('rel.v2212.3', '<b>Cloud reports</b>: browse supported workspaces and reports, then open the Nexus Insight side panel beside the report.', '<b>云端报表</b>：浏览支持的工作区与报表，并在报表旁打开灵枢侧栏。');
  pair('rel.v2212.4', '<b>PBIP safety gate</b>: project operations stay disabled until the experimental setting is explicitly enabled.', '<b>PBIP 安全开关</b>：在设置中显式开启实验功能前，项目操作保持禁用。');
  pair('rel.v2212.5', '<b>HTML editor</b>: source editing and live preview are available, with a reminder to treat previewed HTML as untrusted.', '<b>HTML 编辑器</b>：支持源码编辑与实时预览，并明确提醒将预览 HTML 视为不可信内容。');
  pair('rel.v2212.6', '<b>No fabricated screenshots</b>: the docs use text cards where current cloud or HTML-editor captures are not available.', '<b>文档说明</b>：云端与 HTML 编辑器暂无真实截图的位置使用文字卡片，不生成伪造图片。');

  // 功能文档
  pair('doc.latest.t', 'Latest features in v2.2.12', 'v2.2.12 最新功能');
  pair('doc.latest.d', 'These capabilities are documented as text cards because the repository does not currently contain screenshots for the cloud report and HTML editor flows.', '云端报表与 HTML 编辑器流程当前没有对应真实截图，因此这里使用文字卡片说明，不生成占位图片。');
  pair('doc.latest.settings.t', 'Settings search and unified selectors', '设置搜索与统一选择器');
  pair('doc.latest.settings.d', 'Use the settings search box to filter sections by keyword. The app also uses a consistent searchable dropdown for longer lists.', '用设置页搜索框按关键词筛选分区；较长的选项列表使用统一的可搜索下拉选择器。');
  pair('doc.latest.sync.t', 'Sync and backup', '同步与备份');
  pair('doc.latest.sync.d', 'Backups can protect configuration, conversations and project copies. Supported remote channels include a folder, WebDAV and a private GitHub repository; review the target and credentials before enabling automatic sync.', '备份可保护配置、会话与项目副本。支持文件夹、WebDAV 与 GitHub 私有仓库通道；开启自动同步前请确认目标位置和凭据。');
  pair('doc.latest.cloud.t', 'Cloud reports and Nexus Insight', '云端报表与灵枢');
  pair('doc.latest.cloud.d', 'The cloud page supports supported Power BI cloud environments, workspace/report browsing and a report view with the Nexus Insight (灵枢) side panel. Login, tenant and model availability affect what can be opened.', '云端页面支持相应 Power BI 云端环境、工作区/报表浏览，以及带 Nexus Insight（灵枢）侧栏的报表视图。登录、租户和模型可用性会影响实际可打开内容。');
  pair('doc.latest.pbip.t', 'PBIP experimental switch', 'PBIP 实验开关');
  pair('doc.latest.pbip.d', 'PBIP project operations are guarded by the `pbip_experimental` setting and are off by default. Enable only when you understand the risk and have a recent backup.', 'PBIP 项目操作受 `pbip_experimental` 设置保护，默认关闭。只有在理解风险且已有最新备份时才建议开启。');
  pair('doc.latest.html.t', 'HTML editor preview', 'HTML 编辑器预览');
  pair('doc.latest.html.d', 'The editor exposes source and live-preview areas for HTML measures. Preview HTML is untrusted content: do not paste API keys, tokens or sensitive data, and avoid unsafe external scripts/resources.', '编辑器为 HTML 度量值提供源码区与实时预览区。预览 HTML 属于不可信内容：不要粘贴 API Key、Token 或敏感数据，也不要加载不安全的外部脚本/资源。');
  pair('doc.latest.cloud.image', 'Suggested image: add a real cloud-report + Nexus Insight screenshot before publishing. No placeholder image is generated.', '配图位置：建议发布前补一张真实的云端报表 + 灵枢面板截图；当前仓库没有对应截图，因此不生成占位图。');
  pair('doc.latest.html.image', 'Suggested image: add a real HTML editor source/preview screenshot before publishing. No placeholder image is generated.', '配图位置：建议发布前补一张真实的 HTML 编辑器源码/预览截图；当前仓库没有对应截图，因此不生成占位图。');

  // 发布说明
  pair('rel.head.t', 'Release notes', '发布说明');
  pair('rel.head.d', 'What changed in each version — new features, fixes and improvements.', '每个版本改了什么 —— 新功能、修复与改进。');
  pair('rel.latest', 'LATEST', '最新');
  pair('rel.v2113.t', 'Fixed lite installer wrongly treating 32-bit .NET 8 as ready', '修复轻量版误判 .NET 8 已安装导致模型写入不可用');
  pair('rel.v2112.t', 'Fixed unresponsive buttons, added full and lite installers', '修复按钮点击无响应，新增完整版/轻量版双安装包');
  pair('rel.v2110.t', 'Fixed v2.1.9 startup crash and external tool icon white background', '修复 v2.1.9 启动崩溃与外部工具图标白底');
  pair('rel.v2110.1', '<b>Startup crash fixed</b>: v2.1.9 could fail to launch because the window icon was an ICO file while the build only supported PNG images. The window now uses the PNG icon.', '<b>启动崩溃修复</b>：v2.1.9 窗口图标使用 ICO，而构建未启用 ICO 解码，导致部分机器双击后无法启动。现已改用 PNG 图标。');
  pair('rel.v2110.2', '<b>External tool icon</b> is transparent again, so it no longer shows a white square in Power BI dark mode.', '<b>外部工具图标</b>改回透明底，Power BI 夜间模式下不再出现白色方块。');
  pair('rel.v211.t', 'Smoother drag & drop, reliable confirmations, smarter Agnes probe', '拖拽更顺、确认可靠、Agnes 探针更聪明');
  pair('rel.v211.1', '<b>Model tree drag & drop</b> now works — a Tauri native-drag conflict is resolved. Drag measures into folders or into the DAX editor and query builder.', '<b>模型树拖拽</b>修复：解决 Tauri 原生拖放冲突，现在可以把度量值拖进文件夹、DAX 编辑器与查询构建器。');
  pair('rel.v211.2', '<b>Move measures to folder</b> falls back to TOM/CLR when local XMLA is unavailable, preserving DAX expressions and formatting.', '<b>度量值移文件夹</b>在本地 XMLA 不可用时自动降级 TOM/CLR，不改动原有表达式与格式。');
  pair('rel.v211.3', '<b>Confirmation dialogs</b> fixed: cancel really cancels. The Tauri dialog plugin had turned <code>confirm()</code> async, making every guard pass.', '<b>二次确认</b>修复：取消真的取消了。Tauri dialog 插件曾把 <code>confirm()</code> 变成异步，导致所有守卫失效。');
  pair('rel.v211.4', '<b>Permissions panel</b> opens from the chat page — all overlays were un-nested from the hidden settings page.', '<b>权限面板</b>可从对话页弹出 —— 所有浮层已移出隐藏的设置页。');
  pair('rel.v211.5', '<b>Agnes connection test</b> no longer pins a model name: it checks <code>/v1/models</code> so model iteration cannot break it.', '<b>Agnes 测试连接</b>不再绑定具体模型：改查 <code>/v1/models</code>，模型迭代也不会误报失败。');
  pair('rel.v211.6', '<b>DAX Function Reference</b> in English mode now shows English examples, English groups and 508 English descriptions.', '<b>DAX 函数速查</b>英文模式下示例、分类与 508 条描述全部英文。');
  pair('rel.v211.7', '<b>External tool icon</b> now matches the desktop icon (PNG from <code>icons/128x128.png</code>).', '<b>外部工具图标</b>与桌面图标一致（使用 <code>icons/128x128.png</code> 的 PNG）。');
  pair('rel.v210.t', 'English UI, local library and package info stability', '英文界面、本地库与包信息稳定性');
  pair('rel.v210.1', '<b>Bilingual UI</b> rebuilt on a direction-guarded dictionary so English mode never translates English back to Chinese.', '<b>双语界面</b>重构为带方向守卫的词典，英文模式不会把英文再译回中文。');
  pair('rel.v210.2', '<b>Local library</b> parses internal functions and manifest metadata correctly; the Package info button no longer freezes.', '<b>本地库</b>正确解析内部函数与 manifest 元数据；「包信息」按钮不再卡死。');
  pair('rel.v210.3', '<b>Function marketplace</b> shows online package descriptions.', '<b>函数市场</b>正确展示在线包描述。');
  pair('rel.v210.4', '<b>Field parameters</b> page no longer throws <code>api is not defined</code>.', '<b>字段参数</b>页不再报 <code>api is not defined</code>。');
  pair('rel.v200.t', 'Pure Rust / Tauri 2 rewrite', '纯 Rust / Tauri 2 重写');
  pair('rel.v200.1', 'Migrated the full Python GUI to a native Rust + Tauri 2 desktop app; no Python runtime required.', '将完整 Python GUI 迁移为原生 Rust + Tauri 2 桌面应用，不再依赖 Python 运行时。');
  pair('rel.v200.2', 'Standalone NSIS installer installs the app and registers Nexus as a Power BI external tool.', '独立 NSIS 安装包一键安装应用并注册为 Power BI 外部工具。');
  pair('rel.v200.3', 'Local-first storage, sync/backup, MCP server and AI chat with tool approval.', '本地优先存储、同步备份、MCP 服务器与带工具审批的 AI 对话。');

  // 功能文档
  pair('doc.head.t', 'Documentation', '功能说明文档');
  pair('doc.head.d', 'A practical guide to every module in Nexus.', 'Nexus 各模块的实用说明。');
  pair('doc.toc', 'Contents', '目录');
  pair('doc.get.t', 'Getting started & connecting', '入门与连接');
  pair('doc.get.d', 'Install the Windows installer; Nexus registers itself as a Power BI Desktop external tool. Open a pbix in Desktop and Nexus connects to the local model automatically. Use the self-check in Settings if a connection fails — it shows a copyable diagnostic dialog.', '运行 Windows 安装包后，Nexus 会注册为 Power BI Desktop 外部工具。在 Desktop 打开 pbix 即自动连接本地模型。连接失败时用设置里的自检，它会给出可复制的诊断详情。');
  pair('doc.model.t', 'Model view', '模型视图');
  pair('doc.model.d', 'The tree shows tables and measures with search and context menus. The property panel shows DAX, display folder, format string and dependencies. Drag measures onto a folder header to move them; drag measures or columns into the DAX editor or query builder to insert references.', '树形结构展示表与度量值，支持搜索和右键菜单；属性面板显示 DAX、显示文件夹、格式字符串与依赖。把度量值拖到文件夹标题可移动；拖到 DAX 编辑器或查询构建器可插入引用。');
  pair('doc.dax.t', 'DAX editor & query builder', 'DAX 编辑器与查询构建器');
  pair('doc.dax.d', 'The editor supports autocomplete, syntax highlighting, formatting and find/replace. The query builder lets you compose DAX visually and run it with Ctrl+Enter to verify results before saving.', '编辑器支持补全、高亮、格式化与查找替换。查询构建器可可视化拼 DAX，用 Ctrl+Enter 执行验证后再保存。');
  pair('doc.ref.t', 'DAX function reference', 'DAX 函数速查');
  pair('doc.ref.d', '508 functions with descriptions and examples, filterable by category or name. Examples and descriptions follow the UI language — switch to English and everything renders in English. Copy an example straight into the editor.', '508 个函数带描述与示例，可按分类或名称筛选。示例与描述跟随界面语言 —— 切到英文后全部显示为英文。示例可一键复制到编辑器。');
  pair('doc.lib.t', 'Function marketplace', '函数市场');
  pair('doc.lib.d', 'Browse the online library to install community packages, or switch to the local library to manage your own. Import/export .daxlib files, edit package metadata, and wrap a model measure into a documented reusable function.', '在线库可浏览并安装社区包；本地库管理自己的函数。支持导入导出 .daxlib、编辑包元数据，以及把模型度量值封装为带文档的可复用函数。');
  pair('doc.shot.model', 'Model view: structure tree, property panel and modeling shortcuts', '模型视图：结构树、属性面板与建模入口');
  pair('doc.shot.ref', 'DAX function reference: categories, descriptions and copyable examples', 'DAX 函数速查：分类、说明与可复制示例');
  pair('doc.shot.lib', 'Function marketplace: online packages, metadata and batch install', '函数市场：在线包、元数据与批量安装');
  pair('doc.ai.t', 'AI assistant', 'AI 智能对话');
  pair('doc.ai.d', 'Describe changes in natural language. Type @ to reference tables, measures or library functions; / opens the command palette. Every write operation shows a preview and waits for approval — you can remember a tool choice. Context usage is shown in the header and compacts automatically near the limit.', '用自然语言描述修改需求。输入 @ 引用表、度量值或库函数；输入 / 打开命令面板。每次写操作都会预览并等待审批，可记住工具选择。顶部显示上下文占用，接近上限会自动压缩。');
  pair('doc.pbip.t', 'PBIP / TMDL offline editing', 'PBIP / TMDL 离线编辑');
  pair('doc.pbip.d', 'Point Nexus at a PBIP project folder to edit TMDL files without Power BI Desktop running. Sync and backup keep a copy of configuration, conversations and projects across machines.', '指定 PBIP 项目目录即可在不启动 Desktop 的情况下编辑 TMDL。同步备份可在多设备间保留配置、会话与项目副本。');
  pair('doc.tools.t', 'Modeling tools', '建模工具集');
  pair('doc.tools.d', 'Generate field parameter tables, date tables, time-intelligence measure variants and holiday tables from the model view. Batch formatting, rename rules and relationship lineage are also available.', '在模型视图一键生成字段参数表、日期表、时间智能度量值变体与节假日表。另提供批量格式化、重命名规则与关系血缘。');
  pair('doc.mcp.t', 'MCP server', 'MCP 服务器');
  pair('doc.mcp.d', 'Nexus exposes a Model Context Protocol server so external AI clients (e.g. Claude) can inspect and modify the connected semantic model through a defined tool set.', 'Nexus 内置 Model Context Protocol 服务器，外部 AI 客户端（如 Claude）可通过标准工具集查看和修改已连接的语义模型。');
  pair('doc.settings.t', 'Settings & privacy', '设置与隐私');
  pair('doc.settings.d', 'Settings cover appearance (auto/light/dark), network timeouts, model providers and keys, conversation context thresholds and self-check. Model data, config and conversations are stored locally; the network is only used for AI chat, marketplace and update checks. Licensed under PolyForm Noncommercial — free for non-commercial use.', '设置页包含外观（自动/白天/夜间）、网络超时、模型与密钥、对话上下文阈值和自检。模型数据、配置与会话全部本地存储；仅 AI 对话、函数市场与更新检查联网。采用 PolyForm Noncommercial 许可 —— 非商业用途免费。');
  pair('doc.keys.t', 'Keyboard shortcuts', '快捷键');
  pair('doc.keys.d', 'A quick reference of the most used shortcuts:', '常用快捷键速查：');
  pair('doc.short1', 'New measure (model view)', '新增度量值（模型视图）');
  pair('doc.short2', 'Save editing measure', '保存正在编辑的度量值');
  pair('doc.short3', 'DAX autocomplete', '触发 DAX 函数补全');
  pair('doc.short4', 'Format DAX', '格式化 DAX');
  pair('doc.short5', 'Run query', '执行查询');
  pair('doc.short6', 'Send chat message', '发送消息');
  pair('doc.short7', '@ reference / command palette', '@ 引用 / 命令面板');


  pair('doc.shot.get.zh', 'Getting started: connection status on the port row', '入门：端口下拉框上的连接状态提示');
  pair('doc.shot.get.en', 'Getting started: connection status on the port row (English UI)', '入门：端口下拉框上的连接状态提示（英文界面）');
  pair('doc.shot.dax.zh', 'DAX autocomplete: function signatures and parameter hints', 'DAX 补全：函数签名与参数提示');
  pair('doc.shot.dax.en', 'DAX autocomplete: function signatures and parameter hints (English UI)', 'DAX 补全：函数签名与参数提示（英文界面）');
  pair('doc.shot.overview', 'Screenshots follow the selected interface language. Use the language switch in the top-right corner.', '点击右上角语言按钮切换界面语言后，下方截图与说明会同步切换。');
    pair('doc.shot.getting_started', 'Getting started: connection status shown in the expanded sidebar', '入门：展开侧栏后的 Power BI 连接状态');
    pair('doc.shot.model_view', 'Model view: structure tree, property panel and modeling shortcuts', '模型视图：结构树、属性面板与建模入口');
    pair('doc.shot.dax_autocomplete', 'DAX editor: typed expression and function autocomplete dropdown', 'DAX 编辑器：已输入表达式与函数补全下拉');
    pair('doc.shot.dax_query', 'Query builder: filters, generated DAX and live results', '查询构建器：筛选、生成 DAX 与实时结果');
    pair('doc.shot.dax_reference', 'DAX function reference: categories, descriptions and copyable examples', 'DAX 函数速查：分类、说明与可复制示例');
    pair('doc.shot.function_market', 'Function marketplace: online packages, metadata and batch install', '函数市场：在线包、元数据与批量安装');
    pair('doc.shot.ai_chat', 'AI assistant: request, preview and tool approval', 'AI 智能对话：需求、预览与工具审批');
    pair('doc.shot.html_report', 'HTML report: saved locally with a clickable link in chat history', 'HTML 报告：本地保存与聊天链接');
    pair('doc.shot.modeling_tools', 'Modeling utilities: batch generation results', '建模工具：批量生成结果');
    pair('doc.shot.mcp', 'MCP server: client configuration and ready status', 'MCP 服务器：客户端配置与就绪状态');
    pair('doc.shot.settings', 'Settings: appearance, language, updates and self-check', '设置页：外观、语言、更新与自检');
    pair('doc.shot.shortcuts', 'Keyboard shortcuts for editing and chat', '编辑与对话的快捷键');
  pair('doc.shot.model', 'Model view: structure tree, property panel and modeling shortcuts', '模型视图：结构树、属性面板与建模入口');
  pair('doc.shot.dax', 'DAX autocomplete: function signatures and parameter hints', 'DAX 补全：函数签名与参数提示');
  pair('doc.shot.query', 'Query builder: visual filters, generated DAX and live results', '查询构建器：可视化筛选、生成的 DAX 与实时结果');
  pair('doc.shot.ref', 'DAX function reference: categories, descriptions and copyable examples', 'DAX 函数速查：分类、说明与可复制示例');
  pair('doc.shot.lib', 'Function marketplace: online packages, metadata and batch install', '函数市场：在线包、元数据与批量安装');
  pair('doc.shot.ai', 'AI assistant: natural-language request, preview and tool approval', 'AI 智能对话：自然语言需求、预览与工具审批');
  pair('doc.shot.report', 'HTML report: saved locally with a clickable link in chat history', 'HTML 报告：保存到本地，聊天记录中保留可点击链接');
  pair('doc.shot.pbip', 'PBIP / TMDL: offline project and measure editing', 'PBIP / TMDL：离线项目与度量值编辑');
  pair('doc.shot.tools', 'Modeling utilities: batch results for field parameters, date tables and time intelligence', '建模工具：字段参数、日期表与时间智能的批量结果');
  pair('doc.shot.mcp', 'MCP server: client configuration and ready status', 'MCP 服务器：客户端配置与就绪状态');
  pair('doc.shot.settings', 'Settings: appearance, language, updates, privacy and self-check', '设置页：外观、语言、更新、隐私与自检');
  pair('doc.shot.keys', 'Keyboard shortcuts for editing and chat', '编辑与对话的快捷键');
  pair('doc.report.t', 'HTML reports', 'HTML 报告');
  pair('doc.report.d', 'AI chat can generate HTML reports and save them locally. Chat history keeps a clickable link that opens the report in the system browser without reloading the app.', '智能对话可以生成 HTML 报告并保存到本地文件夹。聊天记录里保留可点击链接，点击后用系统默认浏览器打开，不会重载应用窗口。');
  /** 首次访问按浏览器语言/时区猜测语言；之后永远尊重用户的手动选择。 */
  function detectLang() {
    try {
      var langs = navigator.languages && navigator.languages.length
        ? navigator.languages
        : [navigator.language || ''];
      for (var i = 0; i < langs.length; i++) {
        var tag = String(langs[i] || '').toLowerCase();
        if (tag.indexOf('zh') === 0) return 'zh';
        // 第一个有效语言就定调，避免 en-US 之后误判
        if (tag) return 'en';
      }
    } catch (e) { /* 忽略 */ }
    try {
      // 浏览器语言缺失时，用中文区时区兜底（只认明确的中文时区，其余一律英文）。
      var tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
      if (/^Asia\/(Shanghai|Chongqing|Harbin|Urumqi|Taipei|Hong_Kong|Macau|Singapore)$/.test(tz)) return 'zh';
    } catch (e2) { /* 忽略 */ }
    return 'en';
  }

  function currentLang() {
    var saved = null;
    try { saved = localStorage.getItem(KEY); } catch (e) { /* 忽略 */ }
    if (saved === 'en' || saved === 'zh') return saved;
    // 首次访问：按浏览器语言自动判断，并记为用户的当前选择。
    var guessed = detectLang();
    try { localStorage.setItem(KEY, guessed); } catch (e2) { /* 忽略 */ }
    return guessed;
  }

  function apply(lang) {
    var dict = DICT[lang] || DICT.zh;
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    document.title = dict['_title'] || document.title;
    var nodes = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      var v = dict[el.getAttribute('data-i18n')];
      if (v !== undefined) el.textContent = v;
    }
    var phs = document.querySelectorAll('[data-i18n-ph]');
    for (var j = 0; j < phs.length; j++) {
      var v2 = dict[phs[j].getAttribute('data-i18n-ph')];
      if (v2 !== undefined) phs[j].setAttribute('placeholder', v2);
    }
    var btn = document.querySelector('.lang-btn');
    if (btn) {
      btn.textContent = lang === 'zh' ? 'EN' : '中文';
      btn.setAttribute('aria-label', dict['lang.title']);
    }
    try { localStorage.setItem(KEY, lang); } catch (e) {}
  }

  window.NexusPagesI18n = {
    init: function (titleKey) {
      DICT.en['_title'] = DICT.en[titleKey] || document.title;
      DICT.zh['_title'] = DICT.zh[titleKey] || document.title;
      apply(currentLang());
      var btn = document.querySelector('.lang-btn');
      if (btn) {
        btn.addEventListener('click', function () {
          apply(currentLang() === 'zh' ? 'en' : 'zh');
        });
      }
    },
    t: function (key) { return (DICT[currentLang()] || {})[key] || key; }
  };
})();
