/* Nexus documentation site i18n — zh-CN / en
 * pair(key, en, zh) registers a key in both languages.
 * syncShots() swaps screenshot src/alt and window-bar labels on language toggle.
 * RICH holds the bilingual release history consumed by release.html.
 */
(function () {
  const DICT = { en: {}, zh: {} };
  function pair(key, en, zh) { DICT.en[key] = en; DICT.zh[key] = zh; }

  // Navigation & shared
  pair('nav.home', 'Home', '首页');
  pair('nav.docs', 'Documentation', '文档');
  pair('nav.release', 'Release Notes', '发布说明');
  pair('nav.download', 'Download', '下载');
  pair('footer.built', 'Made with ♥ for the Power BI community', '用 ♥ 为 Power BI 社区构建');
  pair('footer.license', 'Free for personal, education and other noncommercial use — source on GitHub.', '个人、教育及其他非商业用途免费，源码在 GitHub 公开。');
  pair('footer.contact', 'Contact the author', '联系作者');

  // Meta
  pair('meta.index.title', 'Nexus — Power BI Semantic Model Workbench', 'Nexus — Power BI 语义模型工作台');
  pair('meta.docs.title', 'Documentation — Nexus', '功能文档 — Nexus');
  pair('meta.release.title', 'Release Notes — Nexus', '发布说明 — Nexus');

  // Hero
  pair('hero.badge', 'v2.2.24', 'v2.2.24');
  pair('hero.badge.os', 'Windows 10/11 x64', 'Windows 10/11 x64');
  pair('hero.title1', 'The complete workbench', 'Power BI 语义模型的');
  pair('hero.title2', 'for Power BI semantic models', '全能工作台');
  pair('hero.sub', 'DAX editing, model lineage, PBIP/TMDL offline editing, field parameters, function marketplace, MCP server and AI chat — all in one Windows desktop app.', 'DAX 编辑、模型血缘、PBIP/TMDL 离线编辑、字段参数、函数市场、MCP 服务器与 AI 对话 —— 一个 Windows 桌面应用全装下。');
  pair('hero.cta1', 'Download for Windows', '下载 Windows 安装包');
  pair('hero.cta2', 'View Documentation', '查看功能文档');
  pair('hero.shot.cap', 'Model view: model tree on the left, measure properties, DAX definition and dependencies on the right, with lineage, batch actions, DAX query and HTML editor tabs above.', '模型视图：左侧模型树，右侧度量值属性、DAX 定义与依赖关系，上方切换血缘、批量操作、DAX 查询与 HTML 编辑器。');

  // Features
  pair('sec.feat.t', 'Eight core modules covering the entire modeling workflow', '八个核心模块，覆盖建模全流程');
  pair('sec.feat.d', 'From browsing table structures to writing DAX, from AI-assisted modeling to team collaboration, every module is built for Power BI semantic models.', '从浏览表结构到写 DAX，从 AI 改模型到团队协作，每个模块都为 Power BI 语义模型而生。');
  pair('feat.model.t', 'Model View & Lineage', '模型视图与血缘关系');
  pair('feat.model.d', 'Browse tables, columns, measures in a model tree. View DAX, format strings, display folders. Visualize measure dependencies in a lineage graph.', '模型树浏览表、列、度量值；属性面板查看 DAX、格式字符串、显示文件夹；血缘图可视化度量值之间的依赖关系。');
  pair('feat.dax.t', 'DAX Editor', 'DAX 编辑器');
  pair('feat.dax.d', 'CodeMirror editor with autocomplete, signature hints, doc popups. Drag measures from the model tree to insert [Measure] references. Formatting, find/replace included.', 'CodeMirror 编辑器，函数补全、签名提示、文档浮窗；从模型树拖拽度量值自动插入 [Measure] 引用；格式化、查找替换一应俱全。');
  pair('feat.query.t', 'DAX Query Builder', 'DAX 查询构建器');
  pair('feat.query.d', 'Visual query builder: select columns, measures, filters, TOPN, custom expressions. Ctrl+Enter to run, preview results, save measures after validation.', '可视化拼 DAX 查询：选列、选度量值、筛选、TOPN、自定义表达式，Ctrl+Enter 执行，结果表格预览，验证后一键保存度量值。');
  pair('feat.ai.t', 'AI Assistant', 'AI 智能对话');
  pair('feat.ai.d', 'Describe changes in natural language. @ to reference tables/measures/functions. Preview requirements, approve each tool call. Context usage indicator and auto-compaction. Multi-session parallel.', '自然语言描述修改需求，@ 引用表/度量值/函数，需求预览、逐项工具审批；上下文用量指示与自动压缩，多会话并行。');
  pair('feat.lib.t', 'DAX Library & Marketplace', 'DAX 函数库与市场');
  pair('feat.lib.d', '508 DAX functions in 16 categories. Save model measures as template functions with {{Table}} placeholders. Install community packages from the marketplace.', '508 个 DAX 函数按 16 个分类整理；把模型度量值保存为模板函数（支持 {{Table}} 占位符）；函数市场一键安装社区函数包。');
  pair('feat.pbip.t', 'PBIP / TMDL Offline Editing', 'PBIP / TMDL 离线编辑');
  pair('feat.pbip.d', 'Open .pbip projects without Power BI Desktop. TMDL syntax highlighting, save back to folder. Also supports live connection to Power BI Desktop local models (port 59910).', '直接打开 .pbip 项目，无需 Power BI Desktop；TMDL 语言高亮、保存写回文件夹；也支持连接 Power BI Desktop 本地模型（端口 59910）。');
  pair('feat.tools.t', 'Modeling Tools', '建模工具');
  pair('feat.tools.d', 'Field parameter tables, date tables (lunar calendar), time-intelligence measures (YoY / QoQ / MTD / YTD), holiday tables — one click generation.', '字段参数表、日期表（农历）、时间智能度量值（YoY / QoQ / MTD / YTD）、节假日表，一键生成，省去重复劳动。');
  pair('feat.mcp.t', 'MCP Server', 'MCP 服务器');
  pair('feat.mcp.d', 'Built-in stdio MCP server. Claude Desktop / Code connects via MCP protocol to inspect and modify your semantic models. Cross-tool collaboration.', '内置 stdio MCP 服务器，Claude Desktop / Code 通过 MCP 协议查看并修改你连接的语义模型，跨工具协作无障碍。');

  // Editor highlight
  pair('sec.editor.t', 'Write DAX without memorizing', '写 DAX，不再靠记忆');
  pair('sec.editor.d', '508 functions with autocomplete, signature hints and doc popups. Drag measures from the model tree to insert references, then run queries to validate.', '508 个函数补全 + 签名提示 + 文档浮窗。从模型树拖拽度量值自动插入引用，写完直接运行查询验证，一步到位。');
  pair('editor.li1', 'Autocomplete for functions, tables, columns and measures', '函数名、表名、列名、度量值名全能补全');
  pair('editor.li2', 'Signature, parameters and documentation for every function', '每个函数的签名、参数、说明文档随手查');
  pair('editor.li3', "Drag from the model tree to insert [Measure] or 'Table'[Column]", "拖拽模型树节点自动生成 [Measure] 或 'Table'[Column]");
  pair('editor.li4', 'DAX query builder: columns → filters → TOPN → run', 'DAX 查询构建器：选列 → 筛选 → TOPN → 运行');
  pair('editor.shot.cap', 'Typing a function name pops up the autocomplete list, with the signature and documentation beside it.', '输入函数名即弹出补全列表，右侧显示该函数的参数签名与文档说明。');

  // AI highlight
  pair('sec.ai.t', 'Let AI edit the model — you approve', '让 AI 改模型，你审批');
  pair('sec.ai.d', 'Describe what you want in natural language. AI plans the changes and lists every write operation for your approval. Nothing executes without your confirmation.', '用自然语言描述你要做什么。AI 规划修改步骤，逐项列出要写回模型的操作，你确认每一步后才会执行。每一步都可控。');
  pair('ai.li1', '@ to reference tables / measures / library functions precisely', '@ 引用表 / 度量值 / 库函数，精准定位');
  pair('ai.li2', 'Requirement preview → per-tool approval → write back to model', '需求预览 → 工具逐项审批 → 写回模型');
  pair('ai.li3', 'Context usage indicator + auto-compaction for long conversations', '上下文用量指示 + 自动压缩，长对话不断片');
  pair('ai.li4', 'Multi-session tabs with independent history', '多会话并行，标签页切换不丢记录');
  pair('ai.shot.cap', 'AI chat entry: model picker, permission settings, web search toggle and example prompts. Write operations are approved per tool call inside the conversation.', 'AI 对话入口：模型下拉选择、权限设置、联网搜索开关，欢迎页列出常用示例提问。');

  // Sync highlight
  pair('sec.sync.t', 'Back up and carry your configuration, sessions and projects', '配置、会话与项目，都能备份带走');
  pair('sec.sync.d', 'Local backups with optional password encryption, sensitive data excluded by default. Import and export configuration, conversations and project copies through supported sync channels — no starting over after reinstalling or switching machines.', '本地备份可选口令加密，敏感信息默认排除；通过支持的同步通道导入导出配置、会话和项目副本，重装系统或换电脑都不用从头再来。');
  pair('sync.li1', 'Local backups: optional password encryption, you decide whether sensitive data is included', '本地备份：可选口令加密，排除或包含敏感数据由你决定');
  pair('sync.li2', 'Automatic backups contain no keys and are not encrypted, for everyday recovery', '自动备份不含密钥，也不加密，用于日常恢复');
  pair('sync.li3', 'Sync configuration, conversations and project copies across devices', '同步配置、会话与项目副本，跨设备迁移');
  pair('sync.shot.cap', 'Sync and backup options. The settings navigation at the top of this screenshot is from an earlier layout; newer versions reorganized the settings categories, and the backup options shown match the current version.', '同步与备份选项。截图顶部的设置导航为较早版本布局，新版本已重组设置分类，所示备份选项与当前版本一致。');

  // Privacy
  pair('sec.priv.t', 'Your data and permissions, under your control', '数据与权限，由你掌控');
  pair('pr1.t', 'Local storage', '本地存储');
  pair('pr1.d', 'Connection info, conversations and function libraries are stored in your local user directory; the app and history open offline.', '连接信息、会话与函数库保存在本机用户目录，可离线打开应用与查看历史内容。');
  pair('pr2.t', 'Tool approval', '工具审批');
  pair('pr2.d', 'Every AI tool call that writes to the model requires your explicit approval. No auto-execution.', 'AI 写模型的每一个工具调用都需你逐项审批，不自动执行。');
  pair('pr3.t', 'When it goes online', '联网时机');
  pair('pr3.d', 'AI chat only talks to your configured OpenAI-compatible API; the marketplace, update checks and cloud reports go online when you use them.', 'AI 对话只连接你自己配置的 OpenAI 兼容接口；函数市场、更新检查与云端报表在你主动使用时联网。');
  pair('pr4.t', 'Your own models, multiple profiles', '自配模型，多套切换');
  pair('pr4.d', 'Multiple OpenAI-compatible model profiles: endpoint, API key, model name and extra request parameters. Save and switch anytime.', '支持多套 OpenAI 兼容模型配置：服务地址、密钥、模型名与自定义请求参数，保存后随时切换。');

  // Workflow
  pair('sec.flow.t', 'Get started in four steps', '四步开始');
  pair('st1.t', 'Connect a model', '连接模型');
  pair('st1.d', 'Open Power BI Desktop or a .pbip project. Nexus detects and connects to the semantic model automatically.', '打开 Power BI Desktop 或 .pbip 项目，Nexus 自动识别并连接语义模型。');
  pair('st2.t', 'Browse & edit', '浏览与编辑');
  pair('st2.d', 'Explore tables, columns, measures in the model tree. Edit with the DAX editor or AI chat.', '在模型树中查看表、列、度量值；用 DAX 编辑器或 AI 对话修改模型。');
  pair('st3.t', 'Query & validate', '查询验证');
  pair('st3.d', 'Run queries in the DAX query builder. Preview results instantly to confirm your logic.', '用 DAX 查询构建器运行查询，结果即时预览，确认逻辑正确。');
  pair('st4.t', 'Save & reuse', '保存与复用');
  pair('st4.d', 'Save measures to the model. Store common DAX as function templates or publish to the marketplace.', '保存度量值到模型；把常用 DAX 存为函数模板，或发布到函数市场。');

  // Download
  pair('sec.dl.t', 'Download Nexus', '下载 Nexus');
  pair('sec.dl.d', 'Windows 10/11 x64 · WebView2 Runtime required · Power BI Desktop needed for live model features (PBIP/TMDL editing works offline).', 'Windows 10/11 x64 · 需要 WebView2 运行时 · 实时模型功能需要 Power BI Desktop（PBIP/TMDL 编辑可离线使用）。');
  pair('dl.full.t', 'Full installer', '完整版安装包');
  pair('dl.full.d', 'nexus-installer-latest.exe · about 73 MB · bundles the .NET 8 runtime, installs offline', 'nexus-installer-latest.exe · 约 73 MB · 内置 .NET 8 运行时，可离线安装');
  pair('dl.full.btn', 'Download full', '下载完整版');
  pair('dl.lite.t', 'Lite installer', '轻量版安装包');
  pair('dl.lite.d', 'nexus-installer-lite-latest.exe · about 14 MB · downloads the .NET 8 runtime during installation', 'nexus-installer-lite-latest.exe · 约 14 MB · 安装时联网下载 .NET 8 运行时');
  pair('dl.lite.btn', 'Download lite', '下载轻量版');
  pair('dl.gh', 'GitHub Releases (all versions & MCP binary)', 'GitHub Releases（全部版本与 MCP 程序）');
  pair('dl.sum', 'SHA256SUMS.txt checksums', 'SHA256SUMS.txt 校验文件');
  pair('dl.hash.t', 'Verify SHA-256 before installing', '安装前校验 SHA-256');
  pair('dl.hash.d', 'After downloading, open PowerShell in the installer folder and run the command below. The output should match the corresponding line in SHA256SUMS.txt:', '下载后，在安装包所在目录打开 PowerShell 执行以下命令，输出应与 SHA256SUMS.txt 中对应行一致：');
  pair('dl.note', 'The installer is not code-signed, so Windows SmartScreen may show a warning — choose "More info" → "Run anyway". Nexus is licensed under PolyForm Noncommercial 1.0.0: free for personal, education and other noncommercial use, source on GitHub; commercial use requires prior written permission from the author.', '安装包未做代码签名，Windows SmartScreen 可能弹出警告，请选择「更多信息」→「仍要运行」。Nexus 采用 PolyForm Noncommercial 1.0.0 许可：个人、教育及其他非商业用途免费，源码在 GitHub 公开；商业用途需事先获得作者书面许可。');

  // Download sources (mainland China access & checksum verification)
  pair('dl.source.pages', 'The buttons above use this-site fixed-name direct links (served by GitHub Pages). Try these first.', '上方按钮使用本站固定名直链（由 GitHub Pages 提供），建议优先尝试。');
  pair('dl.source.github', 'Explicit GitHub backup', 'GitHub 备用链接');
  pair('dl.source.checksum', 'SHA256SUMS.txt checksums (GitHub Release)', 'SHA256SUMS.txt 校验文件（GitHub Release）');
  pair('dl.source.stable.checksum', 'Stable installer checksum', '稳定安装包校验文件');
  pair('dl.source.mirror', 'Verified backup mirror (owner-configured)', '已验证的备用镜像');
  pair('dl.copy', 'Copy link', '复制链接');
  pair('dl.copy.ok', 'Copied', '已复制');
  pair('dl.copy.fail', 'Copy failed — right-click the link to copy it', '复制失败——请右键链接手动复制');
  pair('dl.cn.note', 'Users in mainland China: GitHub, GitHub Pages or the .NET download used by the lite installer may be affected by network conditions. Try the this-site link first, then the explicit GitHub backup, and verify SHA-256. No verified mainland mirror is currently provided.', '中国大陆用户：GitHub、GitHub Pages 或轻量版安装时的 .NET 下载可能受网络影响；请优先使用本站直链，失败时手动尝试 GitHub 备用链接，并核对 SHA-256。仓库目前没有已验证的国内镜像。');

  // Support
  pair('sec.sup.t', 'Support development', '支持开发');
  pair('sec.sup.d', 'Nexus is free for personal, education and other noncommercial use, with source on GitHub. If it saved you time, buy the author a coffee ☕', 'Nexus 对个人、教育及其他非商业用途免费，源码公开在 GitHub。如果它为你节省了时间，欢迎请作者喝杯咖啡 ☕');
  pair('sup.qr1', 'Support via WeChat', '微信扫码赞助');
  pair('sup.qr2', 'Support via Alipay', '支付宝扫码赞助');

  // Docs page
  pair('doc.toc.t', 'Contents', '目录');
  pair('doc.toc.open', 'Open contents', '打开目录');
  pair('doc.toc.close', 'Close contents', '关闭目录');
  pair('doc.head.t', 'Documentation', '功能文档');
  pair('doc.head.d', 'Detailed guides and real screenshots for every Nexus module.', 'Nexus 全部功能模块的详细说明与真实界面截图。');
  pair('doc.shots.note', 'All screenshots are real captures of the app, taken separately for the Chinese and English interfaces. The settings navigation at the top of some screenshots is from an earlier layout; the features and options shown are still present in the current version.', '所有截图均来自真实应用界面，中英文界面分别截取。部分截图顶部的设置导航为较早版本布局，所示功能与选项在当前版本仍然保留。');
  pair('doc.latest.t', 'v2.2.12–2.2.15: search, sync, cloud and stability', 'v2.2.12–2.2.15：搜索、同步、云端与稳定性');
  pair('doc.latest.d', 'Recent releases focus on settings efficiency, backup and migration, cloud reports, and AI chat stability.', '最近几个版本聚焦设置效率、备份迁移、云端报表和 AI 对话稳定性。');
  pair('doc.lt1.t', 'Settings search & unified selectors', '设置搜索与统一下拉');
  pair('doc.lt1.d', 'Search model, sync, backup, integration and about options. Settings and modeling tools now share searchable dropdowns.', '在设置页搜索模型配置、同步、备份、集成和关于选项；设置器与建模工具中的选择器统一为支持搜索的下拉。');
  pair('doc.lt2.t', 'Sync & backup', '同步与备份');
  pair('doc.lt2.d', 'Create local backups with optional password encryption, and import or export configuration, conversations and project copies. Automatic backups exclude keys by default.', '创建可选口令加密的本地备份，导入导出配置、会话和项目副本；自动备份默认不含密钥。');
  pair('doc.lt3.t', 'Cloud reports & Nexus Insight', '云端报表与灵枢 AI');
  pair('doc.lt3.d', 'Browse Power BI cloud workspaces and reports, then ask the Nexus Insight panel beside the report about the current report.', '浏览 Power BI 云端工作区和报表，打开报表后使用右侧「灵枢」面板提问。');
  pair('doc.lt4.t', 'PBIP editing & save-time validation', 'PBIP 项目编辑与保存校验');
  pair('doc.lt4.d', 'Open and edit PBIP project files directly, and validate TMDL / DAX before saving. Experimental gate is off by default and can be enabled explicitly in settings.', '直接打开和编辑 PBIP 项目文件，保存前校验 TMDL / DAX；实验功能默认关闭，可在设置中开启。');
  pair('doc.lt5.t', 'HTML visualization workspace', 'HTML 可视化工作区');
  pair('doc.lt5.d', 'Edit, preview and test HTML measures in an isolated workspace. Treat HTML as untrusted content and avoid loading secrets or unsafe external resources.', '编辑、预览和测试 HTML 度量值；预览环境隔离，检查可视化效果时避免加载不安全的外部资源。');
  pair('doc.lt6.t', 'AI chat fixes (v2.2.15)', 'AI 对话修复（v2.2.15）');
  pair('doc.lt6.d', 'Fixes garbled Chinese in streaming output, first-turn persistence for the default session, and session list ordering by update time.', '修复流式输出中文乱码、默认会话首轮消息落盘，以及会话列表按更新时间排序的问题。');

  pair('doc.start.t', 'Getting started', '快速上手');
  pair('doc.start.d', 'Open Power BI Desktop or a .pbip project, pick the connection in Nexus, and start browsing the model, writing DAX or chatting with AI.', '打开 Power BI Deskto{{PERSON_2mncpcsn}}一个 .pbip 项目，在 Nexus 中选择连接，即可开始浏览模型、写 DAX 或与 AI 对话。');
  pair('doc.shot.getting_started', 'Choose "Connect Power BI Desktop" or "Open PBIP Project" to start browsing the model, writing DAX or chatting with AI.', '选择「连接 Power BI Desktop」或「打开 PBIP 项目」，即可开始浏览模型、写 DAX 或与 AI 对话。');

  pair('doc.model.t', 'Model View & Lineage', '模型视图与血缘关系');
  pair('doc.model.d', 'Browse tables, columns and measures grouped by table. Click any measure to see its DAX, format string and display folder. Switch to the lineage graph to visualize dependencies.', '左侧模型树按表分组显示列和度量值。点击任意度量值，属性面板即时显示 DAX 定义、格式字符串、显示文件夹。顶部切换到血缘图，可视化该度量值依赖哪些其他度量值和列。');
  pair('doc.shot.model', 'Model view: model tree on the left, properties on the right, lineage / batch actions / model tools / DAX query / HTML editor tabs above.', '模型视图：左侧模型树，右侧属性面板，顶部切换血缘 / 批量操作 / 模型工具 / DAX 查询 / HTML 编辑器。');

  pair('doc.editor.t', 'DAX Editor', 'DAX 编辑器');
  pair('doc.editor.d', 'CodeMirror-based DAX editor with autocomplete, signature hints, doc popups, formatting, find/replace. Drag from the model tree to insert references, or use the visual query builder.', '基于 CodeMirror 的专业 DAX 编辑环境。函数补全、签名提示、文档浮窗、格式化、查找替换。支持从模型树拖拽节点插入引用，以及 DAX 查询构建器可视化拼查询。');
  pair('doc.editor.li1', 'Autocomplete: type a function name to see candidates with parameter signatures', '函数补全：输入函数名即弹出候选列表，含参数签名');
  pair('doc.editor.li2', 'Doc popup: select a function to see full documentation, parameters and examples', '文档浮窗：选中函数显示完整说明、参数列表和示例');
  pair('doc.editor.li3', "Drag to reference: drag measures/columns from the model tree to insert [Measure] or 'Table'[Column]", "拖拽引用：从模型树拖拽度量值/列到编辑器，自动生成 [Measure] 或 'Table'[Column]");
  pair('doc.editor.li4', 'Query builder: columns → filters → TOPN → Ctrl+Enter to run', 'DAX 查询构建器：选列 → 加筛选 → 设 TOPN → Ctrl+Enter 执行');
  pair('doc.shot.autocomplete', 'Autocomplete: type SUM, CALCULATE etc. to see signature hints and doc popups.', '函数补全：输入 SUM、CALCULATE 等函数名，自动弹出签名提示和文档浮窗。');
  pair('doc.shot.daxquery', 'DAX query builder: compose queries visually, Ctrl+Enter to run, preview results, save measures in one click.', 'DAX 查询构建器：可视化拼查询，Ctrl+Enter 执行，结果表格预览，一键保存度量值。');

  pair('doc.ai.t', 'AI Assistant', 'AI 智能对话');
  pair('doc.ai.d', 'Describe changes in natural language. AI plans the steps and lists every write operation for your approval. Supports @ references, / command palette, context usage indicator and auto-compaction.', '用自然语言描述你要做什么，AI 规划修改步骤并逐项列出要写回模型的操作。每一步都需要你审批，不自动执行。支持 @ 引用模型对象、/ 命令面板、上下文用量指示与自动压缩。');
  pair('doc.ai.li1', '@ references: type @ to pick tables / measures / library functions', '@ 引用：输入 @ 弹出表 / 度量值 / 库函数列表，精准定位模型对象');
  pair('doc.ai.li2', 'Requirement preview: AI lists the plan, you approve each tool call', '需求预览：AI 列出修改计划，你确认后逐项审批工具调用');
  pair('doc.ai.li3', 'Context compaction: long conversations auto-compact, usage bar shows remaining space', '上下文压缩：长对话自动压缩历史，用量条实时显示剩余空间');
  pair('doc.ai.li4', 'Multi-session: independent sessions in tabs', '多会话并行：标签页切换，每个会话独立保存');
  pair('doc.shot.ai_chat', 'AI chat entry: model picker, permission settings, web search toggle and example prompts. Write operations are approved per tool call inside the conversation.', 'AI 对话入口：模型选择、权限设置、联网搜索开关与示例提问。写模型操作在对话中逐项审批。');

  pair('doc.ref.t', 'DAX Library & Marketplace', 'DAX 函数库与市场');
  pair('doc.ref.d', '508 DAX functions in 16 categories with search, favorites and one-click insert. The marketplace offers community packages, and you can save model measures as template functions with {{Table}} placeholders.', '508 个 DAX 函数按 16 个分类整理，支持搜索、收藏、一键插入编辑器。函数市场提供社区函数包，也可以把模型度量值保存为带 {{Table}} 占位符的模板函数。');
  pair('doc.shot.ref', 'DAX function reference: 508 functions in 16 categories, search, favorite, one-click insert.', 'DAX 函数参考：508 个函数按 16 个分类整理，搜索、收藏、一键插入。');
  pair('doc.shot.lib', 'Function marketplace: install community packages, manage local .daxlib files.', '函数市场：一键安装社区函数包，管理本地 .daxlib 文件。');

  pair('doc.tools.t', 'Modeling Tools', '建模工具');
  pair('doc.tools.d', 'One-click generation of field parameter tables, date tables (lunar calendar), time-intelligence measures (YoY / QoQ / MTD / YTD) and holiday tables.', '一键生成字段参数表、日期表（含农历）、时间智能度量值（YoY / QoQ / MTD / YTD）、节假日表。省去重复劳动，专注业务逻辑。');
  pair('doc.shot.tools', 'Modeling tools: field parameters, date tables, time intelligence, holiday tables — one click generation.', '建模工具：字段参数、日期表、时间智能、节假日表，一键生成。');

  pair('doc.html.t', 'HTML visualization workspace', 'HTML 可视化工作区');
  pair('doc.html.d', 'Edit, preview and test HTML measures in a dedicated workspace. The isolated preview helps inspect rendering, but HTML remains untrusted content — do not load secrets or unsafe external resources.', '在工作区编辑、预览和测试 HTML 度量值，让模型里的 HTML 可视化开发更直观。预览在隔离环境中运行，HTML 内容应按不可信内容处理，不要加载密钥或不安全的外部资源。');
  pair('doc.html.li1', 'Edit and preview side by side: check rendering right after changing HTML', '编辑与预览并排：修改 HTML 后立即检查渲染效果');
  pair('doc.html.li2', 'Isolated preview: inspect layout and styles, not a substitute for security review', '隔离预览：帮助检查布局与样式，不代替安全审查');
  pair('doc.html.li3', 'Debug HTML measures together with DAX queries and AI chat', '结合 DAX 查询与 AI 对话调试 HTML 度量值');
  pair('doc.shot.html', 'Real HTML editor UI (light mode; no Power BI connected on this machine, so it shows the empty state — an English legend is included at the bottom of the image). ① HTML Editor tab ② editor actions: Refresh and Apply & save (writes the edited HTML back to the measure) ③ workspace toolbar: Template, Desktop, bold, Copy source, Download ④ live HTML preview canvas, whose yellow banner warns that the preview may differ from actual Power BI rendering ⑤ HTML source · live preview panel, with Diff / Source / Expand / Hide source / diff along the bottom. Back up important measures before saving; no measure snapshot is created automatically.', 'HTML 编辑器真实界面（浅色日间模式；本机未连接 Power BI，故为空状态，图内底部附中文图例）。① 「HTML 编辑器」标签页 ② 编辑器操作：刷新、应用并保存（把编辑后的 HTML 写回度量值） ③ 工作区工具栏：模板、桌面、加粗、复制源码、下载 ④ 实时 HTML 预览画布，顶部黄色提示条说明预览可能与实际 Power BI 渲染有差异 ⑤ HTML 源码 · 实时预览面板，底部可切换差异 / 源码 / 展开未改动 / 隐藏源码 · 差异。保存前请先备份重要度量值，系统不会自动创建度量值快照。');

  pair('doc.pbip.t', 'PBIP / TMDL Offline Editing', 'PBIP / TMDL 离线编辑');
  pair('doc.pbip.d', 'Open a .pbip project folder and browse or edit TMDL files without starting Power BI Desktop, with TMDL / DAX validation on save. This feature is behind an experimental gate and is off by default; enable it explicitly in settings and back up your project first.', '直接打开 .pbip 项目文件夹，无需启动 Power BI Desktop 即可浏览和编辑 TMDL 文件，保存时校验 TMDL / DAX。该功能为实验开关，默认关闭；请先在设置中显式开启，并在开启前备份项目。');

  pair('doc.sync.t', 'Sync & backup', '同步与备份');
  pair('doc.sync.d', 'Create local backups in Settings → Sync & Backup, with optional password encryption. Import and export configuration, conversations and project copies through supported sync channels for reinstalls and device migration.', '在设置的「同步与备份」中创建本地备份，可选口令加密；通过支持的同步通道导入导出配置、会话和项目副本，方便重装与换机迁移。');
  pair('doc.sync.li1', 'Local backups: optional password encryption, sensitive data (API keys) excluded by default', '本地备份：可选口令加密，敏感数据（API 密钥）默认排除');
  pair('doc.sync.li2', 'Automatic backups: no keys, not encrypted, for everyday recovery', '自动备份：不含密钥且不加密，用于日常恢复');
  pair('doc.sync.li3', 'Import/export: configuration, conversations and project copies travel with the backup', '导入导出：配置、会话与项目副本随备份迁移');
  pair('doc.shot.sync', 'Sync & backup: local backup, password encryption, sensitive data and conversation options. The settings navigation at the top is from an earlier layout; the options shown match the current version.', '同步与备份：本地备份、口令加密、敏感数据与会话选项。截图顶部设置导航为较早版本布局，所示选项与当前版本一致。');

  pair('doc.cloud.t', 'Cloud reports & Nexus Insight', '云端报表与灵枢 AI');
  pair('doc.cloud.d', 'Sign in to Power BI cloud environments, browse workspaces and reports, and open reports right inside the app. The Nexus Insight (灵枢) panel beside the report is your report data assistant: it reads the real context of the current report (pages, visuals, slicer states) and answers strictly from that information — no invented visual names or numbers.', '登录 Power BI 云端环境，浏览工作区和报表，直接在应用内打开报表。报表右侧的「灵枢」（Nexus Insight）面板是你的报表数据助手：它读取当前报表的真实上下文（页面、图表清单、切片器状态），回答必须依据这些真实信息，不编造图表名或数值。');
  pair('doc.cloud.li1', 'Understand the current report: list pages and visuals, read visual summary data (up to 200 rows) and filter states', '读懂当前报表：列出页面与图表，读取图表汇总数据（最多 200 行）与筛选状态');
  pair('doc.cloud.li2', 'Operate the report view: navigate pages, set filters and slicers, apply bookmarks, sort visuals by field', '操控报表视图：跳转页面、设置筛选器与切片器、应用书签、按字段排序图表');
  pair('doc.cloud.li3', 'Report view only: navigation, filtering and sorting run on the embedded report — it does not directly modify the cloud semantic model', '只作用于报表视图：翻页、筛选、排序等操作在当前嵌入式报表上执行，不直接修改云端语义模型');
  pair('doc.cloud.li4', 'Answers in your language, citing visuals by title and unique Name for easy cross-checking', '多语言回答：用你提问的语言回答，引用图表时给出标题与唯一 Name 方便对照');
  pair('doc.shot.cloud', 'Real cloud reports UI (light mode, signed in to a Power BI cloud environment; the account, workspace names and report names — including the type subtitles — are irreversibly redacted with solid blocks). ① workspace search box (Search workspaces...) ② the currently selected row in the workspace list: the whole row is redacted, so the selection is marked by the circle rather than a visible highlight, with only a thin blue edge left on the right ③ reports in the selected workspace, with the report count at the far right ④ Sign out (Refresh sits to its left and reloads workspaces and reports). Cloud features depend on your sign-in, tenant permissions and network availability.', '云端报表真实界面（浅色日间模式，已登录 Power BI 云端环境；账号、工作区名与报表名（含类型副标题）均已用实心色块不可逆打码）。① 工作区搜索框（搜索工作区...） ② 工作区列表中的当前选中行：整行已打码，选中状态由圈选标示，行右侧仅剩一条蓝色边 ③ 所选工作区下的报表列表，右上角数字为报表数量 ④ 退出登录（其左侧为刷新，可重新拉取工作区与报表）。云端能力取决于登录状态、租户权限与网络可用性。');
  pair('doc.shot.cloudlogin', 'Cloud sign-in page — light-mode interface illustration with demo data, not a real screenshot. ① cloud environment switch: 21Vianet (China) / Global ② Account (Email) and Password ③ Tenant ID and Client ID (21Vianet requires an app registration in your own tenant; the link beside the label opens the portal) ④ Advanced settings and Remember account, password and tenant ID ⑤ Sign in. The workspaces and reports you can browse after signing in depend on your tenant permissions.', '云端登录页浅色界面示意（演示数据，非真实截图）。① 云环境切换：世纪互联 / 国际版 ② 账号（邮箱）与密码 ③ 租户 ID 与客户端 ID（世纪互联需在自有租户注册应用，点标签旁链接打开门户） ④ 高级设置与记住账号、密码和租户 ID ⑤ 登录。登录后可浏览的工作区与报表取决于租户权限。');
  pair('doc.shot.cloudreport', 'Report view + Nexus Insight sidebar — light-mode interface illustration with demo data, not a real report screenshot. ① Insight toggle in the top bar: show/hide the panel ② current-page context (page name · visual count · cloud environment) and model picker ③ the assistant answer: a get_visuals_data tool card shows Arguments and a Result table, and the conclusion cites demo figures with the source visual title and Name ④ question input and send. Insight only reads the current report context for self-service analysis and does not directly modify the cloud semantic model; answers depend on the availability of your configured model.', '报表视图 + 灵枢（Nexus Insight）侧栏浅色界面示意（演示数据，非真实报表截图）。① 顶栏灵枢开关：展开/收起侧栏 ② 当前页面上下文（页名 · 图表数 · 云环境）与模型选择 ③ 助手回答：get_visuals_data 工具卡展示参数与结果表，结论引用演示数值并给出来源图表标题与 Name ④ 提问输入框与发送。灵枢只读取当前报表上下文做自助分析，不直接修改云端语义模型；回答取决于所配置模型的可用性。');

  pair('doc.mcp.t', 'MCP Server', 'MCP 服务器');
  pair('doc.mcp.d', 'Built-in stdio MCP server lets Claude Desktop / Code and other MCP clients inspect and modify your connected semantic model. Read model structure, run DAX queries, create and edit measures via the MCP protocol.', 'Nexus 内置 stdio MCP 服务器，让 Claude Desktop / Code 等 MCP 客户端查看并修改你连接的语义模型。通过 MCP 协议，AI 工具可以读取模型结构、执行 DAX 查询、创建和修改度量值。');
  pair('doc.shot.mcp', 'MCP settings: start the built-in MCP server, copy the config to Claude Desktop.', 'MCP 设置：启动内置 MCP 服务器，复制配置到 Claude Desktop。');

  pair('doc.settings.t', 'Settings & model profiles', '设置与模型配置');
  pair('doc.settings.d', 'Settings are grouped into AI Models, General, Sync & Backup, Integrations and About, with keyword search to find options quickly.', '设置页按 AI Models、General、Sync & Backup、Integrations、About 分组，支持关键词搜索快速定位选项。');
  pair('doc.settings.li1', 'Model profiles: multiple OpenAI-compatible profiles with endpoint, API key, model name and extra request parameters; test the connection and switch anytime', '模型配置：多套 OpenAI 兼容配置，自定义服务地址、密钥、模型名与额外请求参数，支持测试连接与随时切换');
  pair('doc.settings.li2', 'Optional features: web search toggle, Agnes image understanding and more, enabled as needed', '可选功能：联网搜索开关、Agnes 图片理解等，按需要开启');
  pair('doc.settings.li3', 'Sync & backup: local backups, password encryption and import/export', '同步与备份：本地备份、口令加密与导入导出');
  pair('doc.settings.li4', 'Integrations: local connection port, access token, MCP and more in one place', '集成：本地连接端口、访问令牌、MCP 等选项集中管理');
  pair('doc.shot.settings', 'Model profiles: endpoint, API key, model name and extra request parameters. The settings navigation at the top is from an earlier layout; newer versions reorganized the categories and added search.', '模型配置：自定义服务地址、密钥、模型名与额外请求参数。截图顶部设置导航为较早版本布局，新版本已按功能重组并支持搜索。');

  pair('doc.more.t', 'Shortcuts & More', '快捷键与更多');
  pair('doc.more.li1.t', 'Shortcuts', '快捷键');
  pair('doc.more.li1', 'Ctrl+Enter run query · Ctrl+S save measure · Ctrl+F find/replace · Ctrl+/ command palette', 'Ctrl+Enter 执行查询 · Ctrl+S 保存度量值 · Ctrl+F 查找替换 · Ctrl+/ 命令面板');
  pair('doc.more.li2.t', 'System requirements', '系统要求');
  pair('doc.more.li2', 'Windows 10/11 x64 · WebView2 Runtime · Power BI Desktop (live model features)', 'Windows 10/11 x64 · WebView2 运行时 · Power BI Desktop（实时模型功能）');
  pair('doc.more.li3.t', 'Command line', '命令行');
  pair('doc.more.li3', 'nexus-rust.exe mcp-serve to start the MCP server · --pbip <path> to open a PBIP project', 'nexus-rust.exe mcp-serve 启动 MCP 服务器 · --pbip <path> 打开 PBIP 项目');
  pair('doc.more.li4.t', 'Build from source', '构建');
  pair('doc.more.li4', 'git clone → cargo tauri build, output in target/release/', 'git clone → cargo tauri build，产物在 target/release/');
  pair('doc.shot.shortcuts', 'Keyboard shortcuts reference. Press F1 in the app to view.', '快捷键速查表，应用内按 F1 查看。');

  // Release page
  pair('rel.head.t', 'Release notes', '发布说明');
  pair('rel.head.d', 'Changes for each release, in Chinese and English.', '每个版本的变更记录，中文与英文对照。');
  pair('rel.dl.link', 'Download installers & SHA-256 verification', '下载安装包与 SHA-256 校验');
  pair('rel.gh.link', 'All releases on GitHub', 'GitHub 全部 Release');

  // ---- Rich release notes (bilingual, rendered by release.html) ----
  const RICH = {
    "2224": {
      en: { tag: "v2.2.24", title: "Full English UI coverage and localized get_model_schema card", date: "2027-01-02", lead: "Current main line. This release completes English localization of the Model health check and the Nexus Insight DAX card, separates the get_model_schema card from the model-facing text, and keeps the bilingual translation gate at zero missing translations.", bullets: [
        "Full English coverage for the Model health check (Best Practice Analyzer) and Nexus Insight DAX query cards: rules, severities, fix prompts, table headers, truncation notes and tool messages all follow the interface language from the shared dictionary.",
        "get_model_schema now returns two outputs: a compact model_facing text for the LLM (byte-for-byte identical to the previous model input) and a language-neutral structured human payload for the card. Headers, column/measure labels, hidden and truncation notes are rendered in English or Chinese from the dictionary, while the card stays compact with a scroll-capped body.",
        "Translation gate: 313 bilingual dictionary entries with zero missing translations, zero placeholder mismatches and no increase to the raw-string baseline."
      ], link: { href: "docs.html#cloud", label: "Cloud reports & Nexus Insight" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.2.24", title: "英文界面完整覆盖与 get_model_schema 卡片本地化", date: "2027-01-02", lead: "当前 main 主线版本。本次完成模型体检与灵枢 DAX 卡片文案的英文覆盖，将 get_model_schema 的卡片渲染与模型侧输入拆开，并保持双语门禁零缺翻译。", bullets: [
        "模型体检（Best Practice Analyzer）与灵枢 DAX 查询卡片文案完整覆盖英文：规则与严重级别、修复确认、表头、截断提示及工具提示均按界面语言取自统一中英词典。",
        "get_model_schema 拆分为两份输出：给模型的 model_facing 紧凑文本（与改动前逐字节一致，口径不变）与语言无关的人读结构化数据；卡片的表头、列头、度量值、隐藏与截断标签按界面语言从词典渲染，并保留限高滚动的紧凑布局。",
        "双语门禁：中英词典共 313 条，零缺翻译、零占位符不一致，raw-string baseline 未上调。"
      ], link: { href: "docs.html#cloud", label: "云端报表与灵枢 AI" }, download: { label: "下载最新安装包" } }
    },
    "2223": {
      en: { tag: "v2.2.23", title: "Model health check, DAX queries for Nexus Insight and localized errors", date: "2027-01-02", lead: "Previous main line. This release adds a Model health check (Best Practice Analyzer), a read-only DAX query channel for Nexus Insight, error messages that follow the interface language, and multi-version release notes in the update dialog.", bullets: [
        "Model health tab: scans the connected model or a PBIP project against 13 best-practice rules (bidirectional and many-to-many relationships, relationship column type mismatch, missing format string or description, date table and date key column not marked, orphan tables, inconsistent measure naming, division with / instead of DIVIDE(), duplicate measures, calculated columns referencing other tables without RELATED); filter by severity and fix single or all fixable items after confirmation, with an automatic rescan.",
        "Nexus Insight can run read-only DAX queries (query_model_dax) against the report's semantic model via Power BI REST executeQueries and read a compact model schema (get_model_schema); results appear as a table card with up to 200 rows and truncation markers.",
        "Error messages follow the interface language: backend errors carry stable error codes rendered from a bilingual dictionary (181 entries), so the English UI shows English error text while the Chinese UI keeps the original.",
        "The update dialog lists the release notes of every version between the installed version and the latest one, grouped by version.",
        "Fixed: hidden tools are kept when allowed_tools is non-empty; field parameter table names are sanitized against path traversal, reserved names and invalid characters; 5 compiler warnings cleaned up and the unused thiserror dependency removed.",
        "The Release workflow now builds the release body from docs/RELEASE_NOTES_<version>.md and fails early when it is missing; CI checks the bilingual dictionary on every push."
      ], link: { href: "docs.html#cloud", label: "Cloud reports & Nexus Insight" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.2.23", title: "模型体检、灵枢 DAX 查询通道与错误提示本地化", date: "2027-01-02", lead: "上一版 main 主线版本。本次新增模型体检（Best Practice Analyzer）、灵枢只读 DAX 查询通道、跟随界面语言的错误提示，以及更新弹窗的跨版本更新内容。", bullets: [
        "模型页新增 Model health 标签页：对当前连接的模型或 PBIP 项目按 13 条最佳实践规则体检（双向/多对多关系、关系两端列类型不一致、度量值缺格式字符串或描述、列缺描述、日期表与日期键列未标记、孤立表、度量值命名风格不一致、用 / 直接相除、重复度量值、计算列跨表引用缺少 RELATED），可按严重级别筛选，确认后单条或一键修复并自动重新扫描。",
        "灵枢新增只读 DAX 查询通道：query_model_dax 通过 Power BI REST executeQueries 对语义模型执行只读 DAX 查询，get_model_schema 读取表、列、数据类型与度量值结构；结果以表格卡片展示（最多 200 行，超出标注 rowCount / truncated）。",
        "错误提示跟随界面语言：后端错误携带稳定错误码，按 181 条中英词典渲染，英文界面显示英文错误文案，中文界面保持中文原文。",
        "更新弹窗按版本分段展示已安装版本到最新版本之间每个版本的更新内容。",
        "修复：allowed_tools 非空时不再丢失隐藏工具；字段参数表名净化路径穿越、保留名与非法字符；清理 5 条编译警告并移除未使用的 thiserror 依赖。",
        "Release 工作流改为读取 docs/RELEASE_NOTES_<版本>.md 作为 Release 正文，缺失时在构建前直接失败；CI 每次推送检查中英词典。"
      ], link: { href: "docs.html#cloud", label: "云端报表与灵枢 AI" }, download: { label: "下载最新安装包" } }
    },
    "2222": {
      en: { tag: "v2.2.22", title: "Function marketplace install and .daxlib import fixes", date: "2027-01-02", lead: "Previous main line. This release fixes defects when installing functions from the function marketplace and importing .daxlib packages.", bullets: [
        "Installing from the marketplace without an explicit version now resolves the latest published version, so batch installs no longer fail with an invalid-version error.",
        "First-letter package directories are matched case-insensitively, and packages are copied to a temporary directory before replacing the existing one, so a failed install no longer loses the installed package.",
        "Importing .daxlib only strips the directory prefix of the manifest, so packages exported with the manifest at the archive root no longer import lib/functions.tmdl into the wrong place.",
        "Ids such as . or .. are rejected to prevent wiping the library; importing an existing package name returns conflict and the app asks you to confirm overwriting it; the result reports how many functions were imported.",
        "Deleting a function that does not exist now returns a failure instead of reporting success."
      ], link: { href: "docs.html", label: "Documentation" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.2.22", title: "函数市场安装与 .daxlib 导入缺陷修复", date: "2027-01-02", lead: "上一版 main 主线版本。本次修复函数市场安装与 .daxlib 导入的缺陷。", bullets: [
        "从函数市场安装未指定版本时按市场最新版解析，批量安装不再报无效版本。",
        "首字母包目录按小写匹配；安装时先复制到临时目录再替换，失败时不再丢失已安装的旧包。",
        "导入 .daxlib 只剥离 manifest 所在目录前缀，export 产物（manifest 位于压缩包根目录）导入后 lib/functions.tmdl 不再错位。",
        "拒绝 .、.. 等非法 id，防止误删函数库；已存在同名包时返回 conflict，由界面确认是否覆盖；导入结果返回导入的函数数量。",
        "删除不存在的函数时返回失败，不再报成功。"
      ], link: { href: "docs.html", label: "功能文档" }, download: { label: "下载最新安装包" } }
    },
    "2221": {
      en: { tag: "v2.2.21", title: "Answer-level A/B/C provenance tags for Nexus Insight", date: "2027-01-01", lead: "Previous main line. Every Nexus Insight answer now ends with an A/B/C provenance badge — Verified, Cited or Unverified — derived by the app from the turn's tool-call trace rather than the model's own self-assessment.", bullets: [
        "Verified (A): the turn successfully read live report data (current Power BI context, report pages, visual data, filter state, bookmarks), completed a report action (navigate, filter, slicer, bookmark, sort) or sent a message — the answer is backed by live data or a platform receipt.",
        "Cited (B): the answer links to external material while the turn obtained no live report data.",
        "Unverified (C): every tool call in the turn failed, or the answer contains figures although no tool was called (answered from model knowledge).",
        "Greetings, concept explanations and other short answers with no tool call, no link and no figures get no badge; messages still streaming or errored are not tagged either.",
        "Hover or focus a badge to see why it was assigned (successful reads, actions and sends, links cited, failed tool calls); the tag is saved with the message, and older messages are computed from their tool trace.",
        "Scope: the Nexus Insight chat in cloud reports only — the local-model AI chat is unchanged."
      ], link: { href: "docs.html#cloud", label: "Cloud reports & Nexus Insight" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.2.21", title: "灵枢回答级 A/B/C 溯源标签", date: "2027-01-01", lead: "上一版 main 主线版本。灵枢（云端报表 AI 副驾驶）的每条回答末尾新增 A/B/C 溯源标签——A 已核实、B 有引用、C 未核实；标签由应用按本轮工具调用轨迹确定性派生，不依赖 AI 自评。", bullets: [
        "A 已核实：本轮成功读取实时报表数据（当前 Power BI 上下文、报表页、图表数据、筛选状态、书签），或成功执行报表操作（翻页、筛选、切片器、应用书签、排序），或成功发送消息——回答有实时数据或平台回执背书。",
        "B 有引用：回答引用了外部链接，但本轮没有拿到实时报表数据。",
        "C 未核实：本轮工具调用全部失败，或没有调用任何工具却给出了含数值的回答（纯模型知识作答）。",
        "纯寒暄、概念解释等无工具、无链接、无数值的回答不打标；生成中或出错的消息也不打标。",
        "悬停或聚焦徽章可查看判定原因（成功读取、操作、发送的次数，引用链接数，失败次数）；标签随消息记录保存，旧消息按工具轨迹现算。",
        "适用范围：仅云端报表的灵枢对话，本地模型 AI 对话不在本次改动内。"
      ], link: { href: "docs.html#cloud", label: "云端报表与灵枢 AI" }, download: { label: "下载最新安装包" } }
    },
    "2220": {
      en: { tag: "v2.2.20", title: "Message platforms, Chinese settings text and a cleaner homepage", date: "2027-01-01", lead: "Previous main line. This release adds message platform integrations so Nexus Insight can send findings to Telegram, Discord, Feishu, Lark, WeCom and DingTalk, fixes English text left in the Chinese settings UI, and moves the recent-updates block off the site homepage into the release notes page.", bullets: [
        "Settings → Integrations → Message Platforms lets you configure Telegram, Discord, Feishu, Lark, WeCom and DingTalk: add several platforms, give each one a name, and enable or disable them individually.",
        "In the Nexus Insight panel the AI can call a send_message tool to post insights from the conversation to a configured platform, matched by its name, platform type or id; disabled platforms are marked as off-limits to the model.",
        "Typing @ in the chat input references a visual of the current report; when the question is sent, the live data behind the referenced visuals is attached to the message for the AI.",
        "English text left over in the Chinese settings UI is now translated, with regression tests for the settings dictionary.",
        "The GitHub Pages homepage no longer shows a recent-updates block; all release history lives on the release notes page (release.html)."
      ], link: { href: "docs.html#cloud", label: "Cloud reports & Nexus Insight" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.2.20", title: "消息平台集成、设置页中文化与首页精简", date: "2027-01-01", lead: "上一版 main 主线版本。本次新增消息平台集成：灵枢可以把对话里的见解发送到 Telegram、Discord、飞书、Lark、企业微信与钉钉；同时修复中文设置界面下残留的英文文案，并把站点首页的「近期更新」区块移到发布说明页。", bullets: [
        "设置 → 集成 → Message Platforms 支持配置 Telegram、Discord、飞书、Lark、企业微信与钉钉：可添加多个平台、每个单独命名，并单独启用或停用。",
        "灵枢对话中，AI 可调用 send_message 工具把对话里的见解发送到已配置的平台，按平台名称、类型或 id 匹配；已停用的平台会明确告知模型不要发送。",
        "在对话输入框输入 @ 可引用当前报表的可视化元素；发送时会把被引用图表的实时数据附在问题里一起交给 AI。",
        "中文界面设置页里残留的英文文案已中文化，并补充了设置词典的回归测试。",
        "GitHub Pages 首页不再显示「近期更新」区块，最近更新统一在发布说明页（release.html）查看。"
      ], link: { href: "docs.html#cloud", label: "云端报表与灵枢 AI" }, download: { label: "下载最新安装包" } }
    },
    "2219": {
      en: { tag: "v2.2.19", title: "Site downloads with SHA-256, faster local Power BI connection", date: "2027-01-01", lead: "Previous main line. This release brings the download section of the documentation site up to date with fixed-name installers served directly from GitHub Pages, explicit GitHub Release backup links and checksums, and makes local Power BI Desktop detection and connection noticeably faster.", bullets: [
        "The homepage download buttons point to fixed-name installers served by GitHub Pages, with a backup row for GitHub Release links, copy-link buttons and SHA-256 verification; the Pages workflow publishes SHA256SUMS.txt as a release asset.",
        "Downloads are never silently redirected to a mirror: a backup mirror appears only when the owner configures a verified HTTPS endpoint, and the in-app updater only reads official GitHub Release assets.",
        "Local Power BI Desktop scanning now queries WMI only when the running instance list is incomplete, so a scan usually finishes in 16–92 ms instead of waiting 1–10 s for PowerShell.",
        "Local MSOLAP ports skip the HTTP XMLA catalog probe that always fails, catalogs are cached per port, TOM warm-up runs in the background, and the frontend checks the .NET status and scans ports in parallel without a fixed 100 ms delay.",
        "Measured on the developer machine: median local connection about 0.8 s (previously about 1.4 s); model add/edit/delete queries and AI chat tool calls were exercised against a local Desktop instance.",
        "Sponsorship QR codes are unified at 480×480 so the README and the site display them at the same size."
      ], link: { href: "index.html#download", label: "Go to the download section" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.2.19", title: "本站下载与 SHA-256 校验、本地 Power BI 连接提速", date: "2027-01-01", lead: "上一版 main 主线版本。本次将文档站点下载区补齐：固定名安装包由 GitHub Pages 直出，附 GitHub Release 备用链接与校验值；同时显著加快本地 Power BI Desktop 的检测与连接。", bullets: [
        "首页下载按钮改指 GitHub Pages 直出的固定名安装包，并新增备用行：GitHub Release 链接、一键复制、SHA-256 校验与镜像说明；Pages 工作流会把 SHA256SUMS.txt 作为 Release 资产发布。",
        "下载不会静默切换到镜像：只有项目所有者配置了已验证的 HTTPS 端点时才显示备用镜像；应用内更新器只读取官方 GitHub Release 资产。",
        "本地 Power BI Desktop 扫描改为仅在运行实例信息不完整时才查询 WMI，常规扫描 16–92 ms 即完成，不再等待 1–10 s 的 PowerShell。",
        "本地 MSOLAP 端口跳过必然失败的 HTTP XMLA catalog 探测，catalog 按端口缓存，TOM 预热转到后台；前端同时查询 .NET 状态与扫描端口，并去掉固定的 100 ms 空等。",
        "开发机实测：本地连接中位约 0.8 s（原来约 1.4 s）；对本地 Desktop 实例实测了模型的增删改查与 AI 对话中的工具调用。",
        "赞助二维码统一为 480×480，README 与站点显示尺寸一致。"
      ], link: { href: "index.html#download", label: "前往下载区" }, download: { label: "下载最新安装包" } }
    },
    "2217": {
      en: { tag: "v2.2.17", title: "Mobile-friendly docs pages", date: "2026-12-31", lead: "Previous main line. On narrow screens the documentation table of contents becomes a collapsible drawer, and navigation, touch target sizes and heading sizes are adjusted for mobile.", bullets: [
        "The docs table of contents is now a collapsible drawer on mobile, with open/close labels available in both languages.",
        "Mobile navigation and touch target sizes are adjusted so links and controls are easy to tap on narrow screens.",
        "Heading sizes are tuned for small screens so long titles no longer dominate the page."
      ], link: { href: "docs.html", label: "Read the documentation" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.2.17", title: "文档页移动端适配", date: "2026-12-31", lead: "上一版 main 主线版本。窄屏下文档页目录改为可折叠抽屉，并调整移动端导航、触控尺寸与标题字号。", bullets: [
        "文档页目录在移动端改为可折叠抽屉，打开/关闭按钮提供中英文标签。",
        "移动端导航与触控尺寸调整，窄屏下链接和控件更容易点按。",
        "标题字号针对小屏优化，长标题不再占据过多版面。"
      ], link: { href: "docs.html", label: "查看功能文档" }, download: { label: "下载最新安装包" } }
    },
    "2216": {
      en: { tag: "v2.2.16", title: "Warm light-theme site refresh and connection filter fix", date: "2026-12-31", lead: "Previous main line. This release redesigns the GitHub Pages site in a warm light theme, replaces visible email addresses with a \"Contact the author\" mailto link, and fixes the Power BI connection filter width in the sidebar.", bullets: [
        "GitHub Pages site fully redesigned in a warm light theme; the README is updated to match.",
        "Visible email addresses in the app, README and site become a \"Contact the author\" mailto link.",
        "New annotated screenshots for the HTML editor and cloud workflows; the login page and report + Nexus Insight interface mockups are rendered with demo data.",
        "Homepage download buttons now point to the official GitHub Releases direct links (full/lite), fixing broken local installer links.",
        "The Power BI connection filter at the bottom of the sidebar keeps a usable width when no model is connected."
      ], link: { href: "docs.html#latest", label: "Read the updated documentation" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.2.16", title: "暖色浅色版站点改版与连接筛选框修复", date: "2026-12-31", lead: "上一版 main 主线版本。本次将 GitHub Pages 站点全面改版为暖色浅色主题，可见邮箱地址改为「联系作者」mailto 链接，并修复左下角 Power BI 连接筛选框的宽度问题。", bullets: [
        "GitHub Pages 站点全面改版为暖色浅色主题，README 同步更新。",
        "应用内、README 与站点的可见邮箱地址改为「联系作者」mailto 链接。",
        "新增 HTML 编辑器与云端流程的圈选截图；登录页与报表+灵枢 AI 侧栏界面示意图使用演示数据渲染。",
        "首页下载按钮改指 GitHub Releases 官方直链（full/lite），修复本地安装包坏链。",
        "左下角 Power BI 连接筛选框在未连接时保持可用宽度，不再过窄。"
      ], link: { href: "docs.html#latest", label: "查看更新后的文档" }, download: { label: "下载最新安装包" } }
    },
    "2215": {
      en: { tag: "v2.2.15", title: "AI chat streaming and session fixes", date: "2026-12-31", lead: "Previous main line. This patch fixes three AI chat issues: garbled Chinese characters in streaming replies, first-turn messages of the default session not being saved, and the conversation list not surfacing recently active sessions.", bullets: [
        "Streaming decoding now buffers incomplete UTF-8 sequences across chunks, so Chinese text no longer appears garbled mid-stream.",
        "The default session creates its conversation record before the first turn is written, so opening questions are persisted too.",
        "Saving a conversation refreshes its updated timestamp, and the session list sorts by that timestamp so active conversations stay on top."
      ], link: { href: "docs.html#ai", label: "AI chat documentation" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.2.15", title: "AI 对话流式输出与会话修复", date: "2026-12-31", lead: "上一版 main 主线版本。本次补丁修复了 AI 对话的三个问题：流式回复中文乱码、默认会话首轮消息未保存、会话列表不把最近活跃会话排在前面。", bullets: [
        "流式解码按完整 UTF-8 序列处理，跨数据块的多字节字符先缓冲，中文不再乱码。",
        "默认会话在首轮写入前补建会话记录，开场提问也能保存。",
        "保存会话时刷新更新时间，会话列表按更新时间倒序，活跃会话排在最前。"
      ], link: { href: "docs.html#ai", label: "查看 AI 对话文档" }, download: { label: "下载最新安装包" } }
    },
    "2214": {
      en: { tag: "v2.2.14", title: "Sponsorship, sync and backup, and HTML workspace refinements", date: "2026-12-30", lead: "Sponsorship is unified around Afdian, the sync and backup interface is refined, and the HTML editor gains security guidance.", bullets: [
        "Sponsorship is unified around Afdian (afdian.com/a/pbi-nexus); GitHub Sponsors is removed while WeChat and Alipay QR codes remain.",
        "The sync and backup page is refined: local backups, optional password encryption, and import/export of configuration, conversations and project copies.",
        "The HTML editor adds safe-preview guidance and fixes HTML rendering CSS."
      ], link: { href: "docs.html#sync", label: "Sync & backup documentation" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.2.14", title: "赞助入口、同步备份与 HTML 工作区完善", date: "2026-12-30", lead: "赞助渠道统一为爱发电，同步与备份界面完善，HTML 编辑器补充安全说明。", bullets: [
        "赞助渠道统一为爱发电（afdian.com/a/pbi-nexus），移除 GitHub Sponsors，保留微信/支付宝二维码。",
        "同步与备份页面完善：本地备份、可选口令加密、配置/会话/项目副本导入导出。",
        "HTML 编辑器增加安全预览说明与 HTML 渲染 CSS 修复。"
      ], link: { href: "docs.html#sync", label: "查看同步与备份文档" }, download: { label: "下载最新安装包" } }
    },
    "2213": {
      en: { tag: "v2.2.13", title: "Sync, cloud reports, PBIP editing, and safer HTML workflows", date: "", lead: "This release expands Nexus beyond local model editing. It improves backup and migration, adds cloud report workflows, and tightens PBIP editing and HTML preview behavior.", bullets: [
        "The settings area adds keyword search and consistent searchable selectors across settings and modeling workflows.",
        "Sync and backup tools support local backups, optional password encryption, and import/export of configuration, conversations, and project copies.",
        "Cloud reports let you sign in to supported Power BI cloud environments, browse workspaces, open reports, and use the Nexus Insight (灵枢) panel beside the report.",
        "PBIP project editing adds save-time validation and remains behind an experimental gate; HTML editing receives safer preview guidance and rendering fixes."
      ], link: { href: "docs.html#latest", label: "Read the updated documentation" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.2.13", title: "同步、云端报表、PBIP 编辑与更安全的 HTML 工作流", date: "", lead: "这个版本把 Nexus 从本地模型编辑扩展到备份迁移、云端报表和更完整的项目工作流，同时加强了 PBIP 保存校验与 HTML 预览边界。", bullets: [
        "设置区新增关键词搜索，并统一设置和建模流程中的可搜索选择器。",
        "同步与备份支持本地备份、可选口令加密，以及配置、会话和项目副本的导入导出。",
        "云端报表支持登录 Power BI 云端环境、浏览工作区、打开报表，并在报表旁使用灵枢 AI 面板。",
        "PBIP 项目编辑增加保存时校验并保留实验开关；HTML 编辑器补充安全预览说明并修复渲染问题。"
      ], link: { href: "docs.html#latest", label: "查看更新后的文档" }, download: { label: "下载最新安装包" } }
    },
    "2212": {
      en: { tag: "v2.2.12", title: "Chat stability and network reliability", date: "", lead: "This patch focuses on chat persistence, attachment handling, network diagnostics, and more predictable connection behavior for OpenAI-compatible providers.", bullets: [
        "Chat now saves the effective model and extra parameters with each turn, and attachment-only submissions no longer depend on extra text.",
        "Reasoning summaries and tool-call arguments are normalized more carefully, reducing malformed provider requests and broken streamed content.",
        "Network settings are grouped around direct access, system proxy, and custom proxy, with proxy diagnostics and system-proxy testing.",
        "Installer and release improvements add ten languages with a selector, a separate MCP executable, SHA-256 checksums, and one-click upgrade scripts."
      ], link: { href: "docs.html#settings", label: "Network and model settings" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.2.12", title: "对话稳定性与网络可靠性", date: "", lead: "本次补丁集中处理会话持久化、附件提交、网络诊断，以及 OpenAI 兼容服务商连接的可预期性。", bullets: [
        "每轮对话会保存实际使用的模型与附加参数，只有附件时也不再依赖额外文字才能提交。",
        "推理摘要和工具调用参数的整理更加严格，减少畸形服务商请求和损坏的流式内容。",
        "网络设置围绕直连、系统代理和自定义代理重新组织，并提供代理诊断和系统代理测试。",
        "安装与发布流程增加十种语言和语言选择器、独立 MCP 可执行文件、SHA-256 校验和以及一键升级脚本。"
      ], link: { href: "docs.html#settings", label: "查看网络与模型设置" }, download: { label: "下载最新安装包" } }
    },
    "2121": {
      en: { tag: "v2.1.2.1", title: "DAX editing, live connections, HTML editing, and visual workflows", date: "", lead: "This release connects DAX editing, model tools, live analysis, and visual workflows into one workspace, making measure maintenance and result validation more direct.", bullets: [
        "The measure properties panel adds a DAX editing workspace, and DAX autocomplete supports table and measure names so you can modify and test measure logic directly in the workbench.",
        "Live models can run DAX queries to retrieve table data and inspect analysis results in the results area; writing formulas no longer relies on guesswork.",
        "New features such as the HTML editor, function templates, field parameters, and modeling tools help build a complete workflow from measure maintenance to visual presentation."
      ], link: { href: "docs.html#editor", label: "DAX editor documentation" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.1.2.1", title: "DAX 编辑、实时连接、HTML 编辑与可视化工作流", date: "", lead: "这次更新把 DAX 编辑、模型工具、实时分析和可视化工作流连成一个工作区，让度量值维护和结果验证更直接。", bullets: [
        "度量值属性面板新增 DAX 编辑工作区，DAX 自动补全支持表名和度量值名，可直接在工作台中修改并测试度量值逻辑。",
        "实时模型可以运行 DAX 查询、拉取表数据，并在结果区查看分析结果，写公式不再只能靠猜。",
        "HTML 编辑器、函数模板、字段参数和建模工具等新功能，帮助形成从度量值维护到可视化呈现的完整链路。"
      ], link: { href: "docs.html#editor", label: "查看 DAX 编辑器文档" }, download: { label: "下载最新安装包" } }
    },
    "2113": {
      en: { tag: "v2.1.1.3", title: "Provider troubleshooting, proxy checks, and session diagnostics", date: "", lead: "This patch improves troubleshooting when a provider times out or a session cannot reconnect, while also refining the settings and model library experience.", bullets: [
        "Connection tests distinguish provider, {{PERSON_3hdyiwx1}} and API endpoint failures, with DNS, HTTP status, timeout, and proxy observations preserved in the last-check dialog.",
        "Network requests can use direct, system-proxy, or custom-proxy modes, and the request error includes proxy configuration to make failed calls easier to diagnose.",
        "Sessions store the effective provider/model snapshot and extra parameters separately from the editable default profile, with invalid saved states cleared before loading.",
        "The DAX library adds search, filtering, favorites, usage tracking, and model-aware column highlighting; the homepage language switcher now follows the page language."
      ], link: { href: "docs.html#settings", label: "Network diagnostics documentation" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.1.1.3", title: "服务商排障、代理检查与会话诊断", date: "", lead: "这次补丁重点改善服务商超时、会话无法重新连接时的排障体验，同时细化设置与模型库功能。", bullets: [
        "连接测试区分服务商、模型和 API 地址异常，并在最近检查窗口保留 DNS、HTTP 状态、超时和代理观测结果。",
        "网络请求支持直连、系统代理和自定义代理，错误信息包含代理配置，便于定位失败调用。",
        "会话单独保存实际生效的服务商/模型快照和额外参数，不随默认配置静默改变，加载前清理无效状态。",
        "DAX 函数库增加搜索、筛选、收藏、使用记录和模型列高亮；主页语言切换按钮跟随当前页面语言。"
      ], link: { href: "docs.html#settings", label: "查看网络诊断文档" }, download: { label: "下载最新安装包" } }
    },
    "2112": {
      en: { tag: "v2.1.1.2", title: "Conversation workspace, tool approval, and stable streaming output", date: "", lead: "This release makes long AI conversations easier to inspect and manage, while making tool calls, model parameters, and streaming replies more predictable.", bullets: [
        "Sessions have readable custom names, rename/save/new-session history actions, draft persistence, and separate default-chat vs temporary-chat settings.",
        "Thinking and analysis summaries are collapsed by default, and the trace panel exposes requests, tool calls, and approval records for review.",
        "Tool approval distinguishes read-only access from per-tool write authorization, with expandable input/output and clearer status labels.",
        "Streaming output keeps Unicode replacement characters instead of dropping them, while provider-specific reasoning and extra parameters are normalized before requests."
      ], link: { href: "docs.html#ai", label: "AI chat documentation" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.1.1.2", title: "会话工作区、工具审批与稳定流式输出", date: "", lead: "这次更新让长 AI 对话更容易查看和管理，同时让工具调用、模型参数和流式回复更可预测。", bullets: [
        "会话支持自定义名称、重命名、保存、新建和历史记录，草稿可保留，默认对话与临时对话设置分开处理。",
        "思考和分析摘要默认折叠，轨迹面板集中展示请求、工具调用和审批记录，方便回顾排查。",
        "工具审批区分只读权限和按工具授权的写入操作，输入输出可展开，状态文案更清楚。",
        "流式输出保留 Unicode 替代字符，避免中文截断静默丢失，并在请求前整理不同服务商的推理和额外参数。"
      ], link: { href: "docs.html#ai", label: "查看 AI 对话文档" }, download: { label: "下载最新安装包" } }
    },
    "2110": {
      en: { tag: "v2.1.1", title: "Global commands, Power BI model workflows, and HTML measures", date: "", lead: "Version 2.1.1 connects AI chat, model editing, reusable functions, HTML measures, and global search into a more complete workbench.", bullets: [
        "The command palette and global search support slash commands, page jumping, model actions, AI settings, function templates, and local/cloud connection commands.",
        "The DAX library supports reusable templates, placeholders, function bundles, search, favorites, usage history, and import/export for sharing common logic.",
        "Power BI model workflows cover measures, tables, relationships, field parameters, date tables, batch generation, and DAX query validation.",
        "HTML measures add draft saving, preview, incremental AI editing, version history, visual resources, and chart generation, with a separate editor workspace."
      ], link: { href: "docs.html#model", label: "Model workflow documentation" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.1.1", title: "全局命令、Power BI 模型工作流与 HTML 度量值", date: "", lead: "v2.1.1 将 AI 对话、模型编辑、函数复用、HTML 度量值和全局搜索串成更完整的工作台。", bullets: [
        "命令面板和全局搜索支持斜杠命令、页面跳转、模型操作、AI 设置、函数模板以及本地/云端连接命令。",
        "DAX 函数库支持可复用模板、占位符、函数包、搜索、收藏、使用记录和导入导出，便于共享常用逻辑。",
        "Power BI 模型工作流覆盖度量值、表、关系、字段参数、日期表、批量生成和 DAX 查询验证。",
        "HTML 度量值增加草稿保存、预览、AI 增量编辑、版本历史、可视化资源和图表生成，并提供独立编辑工作区。"
      ], link: { href: "docs.html#model", label: "查看模型工作流文档" }, download: { label: "下载最新安装包" } }
    },
    "211": {
      en: { tag: "v2.1.0", title: "Model overview, AI modeling, and product experience upgrades", date: "", lead: "Version 2.1 is a comprehensive update for Power BI model workflows, adding model overview, stronger AI modeling, visual creation, and broader settings.", bullets: [
        "Model pages support overview cards, metadata search, measure references, relationship exploration, and multiple entry points for model inspection.",
        "AI conversations add model context, reference parsing, conversation records, title generation, and export, making natural-language modeling easier to review.",
        "Visual creation, measure generation, DAX queries, and model editing are integrated into a continuous workflow for moving from analysis need to model change.",
        "Settings cover service providers, models, tokens, temperature, extra parameters, data sync, about, and usage details, with clearer validation and feedback."
      ], link: { href: "docs.html#editor", label: "Feature documentation" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.1.0", title: "模型总览、AI 建模与产品体验升级", date: "", lead: "v2.1 是面向 Power BI 模型工作流的综合更新，加入模型总览、更强的 AI 建模、可视化创建和更完整的设置能力。", bullets: [
        "模型页面支持总览卡片、元数据搜索、度量值引用、关系探索和多种模型查看入口。",
        "AI 对话加入模型上下文、引用解析、对话记录、标题生成和导出，让自然语言建模过程更容易回顾。",
        "可视化创建、度量值生成、DAX 查询和模型编辑串成连续流程，便于从分析需求推进到模型变更。",
        "设置覆盖服务商、模型、令牌、温度、额外参数、数据同步、关于和使用说明，校验与反馈更清楚。"
      ], link: { href: "docs.html#editor", label: "查看功能文档" }, download: { label: "下载最新安装包" } }
    },
    "210": {
      en: { tag: "v2.0.0", title: "Power BI extension and model assistant foundations", date: "", lead: "Version 2.0 establishes the foundation for the Power BI extension and semantic model assistant, covering project integration, model inspection, AI conversations, DAX, and user preferences.", bullets: [
        "Power BI extension project structure, build configuration, visual settings, style resources, and report integration entry points.",
        "Model library and search capabilities for browsing, filtering, and locating semantic models and model objects.",
        "AI conversations, DAX query entry points, model detail views, and settings for connecting analysis questions with model operations.",
        "Theme switching, responsive layout, and preferences for a more consistent experience across report sizes and usage habits."
      ], link: { href: "docs.html#start", label: "Product documentation" }, download: { label: "Download the latest build" } },
      zh: { tag: "v2.0.0", title: "Power BI 扩展与模型助手基础能力", date: "", lead: "v2.0 建立 Power BI 扩展和语义模型助手的基础能力，覆盖项目集成、模型查看、AI 对话、DAX 和用户偏好。", bullets: [
        "提供 Power BI 扩展项目结构、构建配置、视觉对象设置、样式资源和报表集成入口。",
        "模型库与搜索支持浏览、筛选和定位语义模型及模型对象。",
        "AI 对话、DAX 查询入口、模型详情和设置能力，连接分析提问与模型操作。",
        "主题切换、响应式布局和偏好设置，适配不同报表尺寸与使用习惯。"
      ], link: { href: "docs.html#start", label: "查看产品文档" }, download: { label: "下载最新安装包" } }
    },
    "200": {
      en: { tag: "Initial", title: "Initial public workbench", date: "", lead: "The initial Nexus release brings Power BI model viewing, editing, AI-assisted modeling, and reusable DAX assets into a single Windows desktop workspace.", bullets: [
        "Connect to supported Power BI semantic models and inspect tables, columns, measures, relationships, and model metadata.",
        "Use DAX editing, queries, function references, templates, modeling tools, and AI conversations to support day-to-day model maintenance.",
        "Configure OpenAI-compatible providers, connection preferences, data synchronization, and desktop preferences from the settings area."
      ], link: { href: "docs.html#start", label: "Browse the documentation" }, download: { label: "Download the latest build" } },
      zh: { tag: "初始版本", title: "Nexus 工作台首个公开版本", date: "", lead: "Nexus 初始版本将 Power BI 模型查看、编辑、AI 辅助建模和 DAX 资产复用整合到一个 Windows 桌面工作区。", bullets: [
        "连接支持的 Power BI 语义模型，查看表、列、度量值、关系和模型元数据。",
        "通过 DAX 编辑、查询、函数参考、模板、建模工具和 AI 对话支持日常模型维护。",
        "在设置中配置 OpenAI 兼容服务商、连接偏好、数据同步和桌面使用选项。"
      ], link: { href: "docs.html#start", label: "浏览产品文档" }, download: { label: "下载最新安装包" } }
    }
  };

  function t(key) { const lang = localStorage.getItem('nexus_pages_lang') || 'zh'; return (DICT[lang] && DICT[lang][key]) || key; }

  function syncShots(lang) {
    document.querySelectorAll('[data-shot] img[data-zh-src]').forEach(function (img) {
      const src = lang === 'en' ? img.dataset.enSrc : img.dataset.zhSrc;
      const alt = lang === 'en' ? img.dataset.enAlt : img.dataset.zhAlt;
      if (src) img.src = src;
      if (alt) img.alt = alt;
    });
    document.querySelectorAll('[data-zh-label]').forEach(function (el) {
      const label = lang === 'en' ? el.dataset.enLabel : el.dataset.zhLabel;
      if (label) el.textContent = label;
    });
  }

  function apply(lang) {
    localStorage.setItem('nexus_pages_lang', lang);
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    document.querySelectorAll('[data-i18n]').forEach(el => {
      const v = DICT[lang][el.dataset.i18n];
      if (v !== undefined) el.textContent = v;
    });
    syncShots(lang);
    const btn = document.getElementById('lang-btn');
    if (btn) btn.textContent = lang === 'en' ? '中文' : 'EN';
    document.dispatchEvent(new CustomEvent('nexus-langchange', { detail: { lang: lang } }));
  }

  function init(titleKey) {
    const lang = localStorage.getItem('nexus_pages_lang') || 'zh';
    apply(lang);
    if (titleKey) document.title = t(titleKey);
    const btn = document.getElementById('lang-btn');
    if (btn) btn.addEventListener('click', () => {
      const next = (localStorage.getItem('nexus_pages_lang') || 'zh') === 'en' ? 'zh' : 'en';
      apply(next);
      if (titleKey) document.title = t(titleKey);
    });
  }

  window.NexusPagesI18n = { t, apply, init, syncShots, RICH, currentLang: () => localStorage.getItem('nexus_pages_lang') || 'zh' };

  // Pages boot from an external script so the CSP meta (script-src 'self') stays intact.
  function autoInit() {
    const page = document.body && document.body.dataset.page;
    const titles = { index: 'meta.index.title', docs: 'meta.docs.title', release: 'meta.release.title' };
    if (page && titles[page]) init(titles[page]);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', autoInit);
  else autoInit();
})();
