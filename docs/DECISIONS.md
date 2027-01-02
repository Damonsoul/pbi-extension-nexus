# 决策记录（DECISIONS）

本文件记录 Rust 重写中的架构决策与理由。每轮结束前更新。

## ADR-001 · 技术形态：Tauri 2（Rust 后端 + WebView2 前端）

- **决策**：用 Tauri 2 作为桌面壳，Rust 承担全部业务逻辑，前端用**完全重新设计**的 HTML/CSS/JS。
- **理由**：
  - 原项目是 appBridge + JS Bridge（`Api` 类 ~130 个方法），Tauri 的 `#[tauri::command]` 与之一一对应，迁移路径最短。
  - 原 UI 依赖 shinychat(TipTap)、Mermaid、marked、React、DAX 高亮、HTML 图表沙箱等重型 Web 能力。若改用纯原生 GUI（egui/iced/slint）需从零重建这些能力，功能对齐成本极高，且用户要求「保留现有功能」。
  - 本机已验证：WebView2 Runtime `158.0.4370.45`、MSVC `14.42.34433`/`14.29.30133`、cargo/rustc `1.100.0`、crates.io 可访问（代理 `127.0.0.1:7897`）。
- **取舍**：前端仍是 Web 技术，但视觉/交互/代码全部重写；Rust 是唯一的应用逻辑所有者，前端只负责渲染与事件转发。
- **备选（未采用）**：纯原生 GUI——留待未来若用户明确要求「零 Web 依赖」再评估。

## ADR-002 · 磁盘兼容：config.json 按键名/类型/默认值逐字兼容

- **决策**：继续使用 `%APPDATA%\Nexus\config.json`；保留原有业务键名与默认值；加载时「默认值补全 + 兼容性回填」，写回时 `indent=4`。
- **理由**：升级必须不丢用户配置与历史数据；同步/备份的 `KEEP_OWN_KEYS` 依赖这些键名。
- **细则**：`agnes_image_understand` 的老用户回填逻辑（曾配 key 但无该字段→默认 true）必须保留。

## ADR-003 · 授权校验：彻底移除（2026-11-28 用户指示）

- **决策**：授权相关代码全部移除、不留痕迹：删除 `src/core/license.rs` 与 `rsa` 依赖；`config.json` 不再读写 `license_key`（旧文件里的该键加载时丢弃）；备份/同步密钥清单、前端授权卡片与渲染逻辑一并移除。项目按开源软件继续开发。
- **理由**：用户确认将切换为开源，授权体系无存在必要。
- **约束（仍然生效）**：任何产出文档/代码注释/日志不得出现用户姓名、邮箱、公司、专利信息。

## ADR-004 · 移植顺序：纯函数优先，平台耦合最后

1. `time_intelligence`（JSON 模板→TMDL 纯引擎）、`html_charts_css`、`tool_display`、`dax_functions`、`pbip_themes`
2. `config`/`gui_crypto`/`skills`/`chat_core`（JSON 文件存储）
3. `dax_formatter`/`agnes_client`/`web_search`（reqwest HTTP）、`sync_backup`（PBKDF2+AES-GCM）
4. `agent`（chatlas → reqwest SSE + 工具循环）
5. `api.py`（拆成 Tauri commands）→ `main.py` 最后（由 Tauri 替代）

## ADR-005 · Power BI 本地引擎：XMLA over HTTP 为主，.NET 桥为备

- **决策**：定义 `PbiBackend` trait；首选实现对 `localhost:<port>` 发 XMLA/SOAP（ADOMD 等价能力）；保留调用 .NET TOM DLL 的桥接钩子。
- **理由**：pythonnet/CLR 无法在 Rust 内直接复用；端口扫描逻辑（msmdsrv.exe + Win32 窗口标题）用 Rust 重写。

## ADR-006 · LLM 流式：reqwest SSE 替代 chatlas

- **决策**：OpenAI 兼容 `/chat/completions` 用 reqwest 的 SSE 流解析；保留 extra_body、多 profile、超时/重试、工具循环、自动压缩钩子。
- **理由**：去掉 Python/httpx/chatlas 运行时依赖，收益最大。

## ADR-007 · 数据资产：从原项目复制到 rust/app/assets（不修改原文件）

- **决策**：`assets/dax_functions.json`、`time_intelligence/*.json`、`market/*` 复制一份进 Rust 工程，运行时按 exe 相邻目录/内嵌资源查找。
- **理由**：Rust 工程独立可构建，同时不破坏原项目。

## ADR-008 · 底层接口规范整合（2026-11-27 用户指示）

- **决策**：Rust 侧不照搬 Python `Api` 类 200+ 方法；按领域收敛为内聚命令集：`config_*` / `dax_*` / `model_*` / `pbip_*` / `library_*` / `chat_*` / `conv_*` / `sync_*` / `util_*`。
- **理由**：用户原话「底层的接口可能以前也存在不规范，或者需要整合的，可以这次一起处理了」。旧接口存在命名不一致（`format_dax_code`/`batch_format_dax` 等）、职责重叠（store/library/package 三套 CRUD）、同步/异步混用等问题。
- **细则**：
  - 所有命令返回统一 `Result<Value, String>`（Tauri 自动序列化 `{Ok, Err}` 由前端解包）；错误用中文可读信息，不暴露内部路径细节。
  - 写操作统一先写临时文件再原子替换；配置/会话/备份统一走 `write_json_atomic`。
  - 前端只调用这些命令，不直接触碰文件系统（Tauri 的 `fs` 权限不开放给前端）。
- **取舍**：与 Python 版 JS 调用不是 1:1；前端全部重写，故可接受。旧 `allowed_tools` 白名单语义保留在 `tool_registry`。

## ADR-009 · UI 设计语言：简洁风格（2026-11-27 用户指示）

- **决策**：UI 采用「简洁、克制」的 简洁风格，**移除 Bootstrap / Bootstrap Icons / React / Mermaid / marked 等前端库依赖**（需要时自研轻量实现或保留极少数必要库）。
- **理由**：用户原话「ui上我喜欢简洁风格（ai网关）那种简洁的风格」。原 UI 依赖 12+ 前端库、2848 行 HTML、多套 CSS 主题，视觉繁杂。
- **设计令牌**：
  - 紧凑左侧栏（约 200px），单页主内容区，充足留白，卡片弱描边、无重阴影。
  - 配色：浅色/深色双主题，强调色蓝 `#3B82F6`、绿 `#22C55E`、紫 `#8B5CF6`；**禁用黄/橙（含 `#E87B1B`）**。
  - 字体：系统 UI 字体栈，等宽字体用于 DAX 编辑；无外部字体请求。
  - 交互：线性过渡、清晰的 focus 环、键盘可达。
- **取舍**：图表（Mermaid 血缘图、HTML 图表预览）功能以自研 SVG/Canvas 或保留 Mermaid 本地文件的方式实现，视觉统一到主题令牌。

## ADR-010 · 数据安全性：文件存储与备份加密保持兼容

- **决策**：会话 `record.json`、备份 `nexus-backup v1` 的加密格式（PBKDF2-HMAC-SHA256 200,000 次 → zlib → AES-256-GCM，AAD `nexus-backup-v1`）逐字兼容，损坏抢救逻辑（`_salvage_json_object`）移植到 Rust。
- **理由**：用户升级后不应丢失历史对话与备份；备份/同步的本地私有键（含 `pbip_path`）永不离开本机。

## ADR-011 · 原生中英文语言系统（2026-11-27 用户指示）

- **决策**：前端内置零依赖语言系统 `frontend/i18n.js`，原生支持zh-CN/en切换；所有 UI 文案与提示消息（toast/confirm/prompt）经 `I18n.t(key, vars)` 取词，静态标记用 `data-i18n` / `data-i18n-ph` / `data-i18n-title`，动态结果在 `langchange` 事件后重绘。选择持久化到 `localStorage['nexus_lang']`，首次按 `navigator.language` 推断（zh*→zh-CN，其余→en）。侧栏底部提供「中 / EN」切换按钮。
- **理由**：用户原话「注意要有语言系统，原生支持中英文切换」；范围确认（2026-11-27）=界面 + 提示消息，后端错误消息暂保持中文。
- **取舍**：后端 `Result<Value, String>` 的中文错误文案暂不本地化（字典只覆盖前端）；词典未命中回退 zh-CN 并原样输出 key，便于发现缺项。

## ADR-012 · WebView2 数据目录回退（启动失败修复）

- **决策**：`tauri.conf.json` 主窗口设 `create: false`，在 `src/lib.rs` 的 `setup` 中手动 `WebviewWindowBuilder::from_config(...).data_directory(webview_data_dir()).build()`。数据目录按以下顺序挑选第一个「可创建且可写」的路径：`NEXUS_WEBVIEW_DATA_DIR` 环境变量 → 可执行文件同目录 `.webview-data` → 系统临时目录 → `dirs::data_local_dir()` → `C:\ProgramData\Nexus\WebView2` → `C:\Temp\Nexus\WebView2` → `C:\Users\Public\Nexus\WebView2`。
- **理由**：本机 Tauri 默认数据目录在提升令牌环境下 `create_dir_all` 返回 `PermissionDenied (os error 5)`，导致双击 exe 无窗口（panic `Failed to setup app: 拒绝访问。`）。显式指定可写目录后窗口可正常创建（实测 `MainWindowTitle=Nexus`）。
- **取舍**：保留手动建窗而非在配置中写死绝对路径，便于绿色版、安装版和开发机各自选路；用户仍可用环境变量强制覆盖。

## ADR-013 · i18n 架构重构：单向字典与 data-i18n 源文本（2026-11-29 用户指示）

- **决策**：`frontend/nexus-i18n.js` 采用与 i18next/vue-i18n 一致的主流约定：HTML 源文本与动态 JS 字符串统一英文；`DICT.en[en] = zh` 单向词条；`DICT.zh` 由 `DICT.en` 反转 + 补充块生成；翻译一律从英文源出发（`__nxOriginal` 缓存或 `data-i18n` 属性值），不从当前显示文本反查；查表后加方向守卫（en 不输出中文、zh 不输出纯英文）。
- **理由**：旧实现从「当前显示文本」反查双向字典，一条反向缺失就卡死在错误语言；ADR-011 的旧架构（`i18n.js` / `I18n.t` / `nexus_lang`）已被取代。
- **关键陷阱（2026-11-30 实测）**：`data-i18n` 元素的源文本必须取**属性值**而非首次 `textContent` 缓存——页面以 localStorage=zh 启动时，DOM 在其他脚本作用下先被翻译成中文，缓存到中文后英文模式永远切不回（全页 22 处残留）。修复：`translateAttrs` 以 `getAttribute('data-i18n')` 为基准；`translateTextNode` 对有 `data-i18n` 父节点的文本节点直接按 key 翻译，不写 `__nxOriginal` 缓存。
- **取舍**：兼容历史字典中残留的 zh→en 键值约定（由方向守卫拦截错误方向）；技术名/快捷键（Rust、MCP、Ctrl 等）在 zh 模式保留英文；聊天消息内容不翻译。

## ADR-014 · 产品身份与文档一致性（2026-11-30 用户指示）

- **决策**：产品名只使用 `Nexus`；代码、注释、UI 文案和开发文档统一移除授权体系遗留说法（`license.rs` / 许可门 / `license_key` 保留等），并清掉个人姓名与以个人账号命名的远程内容默认 URL 和图片回退 URL。远端内容默认 URL 收敛到 `config::remote_content_url()` 一处，用户仍可在 `config.json` 覆盖。
- **理由**：项目按 Apache-2.0 开源分发，产品代码与交付文档不应携带维护者个人身份或旧的授权描述；HANDOFF/MAP 中的“暂缓授权”已与 ADR-003 冲突，误导后续维护。
- **细则**：`config.rs` 与 `remote.rs` 增加回归测试，断言默认 URL 非空且不含个人账号；前端 logo/QR 回退 URL 同步改为产品级 CDN 路径。
- **取舍**：`.github/FUNDING.yml` 属于 GitHub 捐赠入口配置，不是产品代码或运行期文案，保留原样（捐献榜单仅给策略、不改代码）。

**修订（2026-12-06，用户指示）**：内容源默认 URL 允许指向维护者维护的内容仓库。原文要求「默认 URL 不含个人账号」在本项目里不可行 —— 精选文章 / 仪表盘 / 关于页三份 JSON 必须由内容所有者自己更新，只能放在其自有仓库（现为 `Damonsoul/wechatpush_image`，仓库名是历史遗留，里面的内容就是这三份 JSON）。因此：

- 产品身份、「Nexus」命名、移除授权体系遗留说法等其余条款继续有效。
- 默认内容 URL 的约束改为：必须是非空、可解析的公开 HTTPS 地址，且集中在 `config::remote_content_url()` 一处；不再要求不含账号名。
- 回归测试相应放宽，只断言三份 JSON 的默认 URL 非空且同为 jsDelivr 来源。

## ADR-015 · 工具循环韧性：轮数上限与静默断流的显式化（2026-12-11）

- **决策**：`chat_stream_with_tools` 的工具循环上限从 6 提到 20（`MAX_TOOL_ROUNDS`）；达到上限不再静默退出，而是输出收尾说明（含已执行工具台账）并支持用户发「继续」接续。SSE 带内错误（HTTP 200 但事件体含 `{"error":...}`）与「工具执行完模型空响应」（轮次以 tool_result 戛然而止）改为显式报错 / 补收尾说明；SSE 分隔符兼容 CRLF；`finish_reason=length` 截断时附加提示。上游连接类错误统一过 `marked_error` 分类。
- **理由**：线上会话（2026-12-06/12-11）反复出现「聊着聊着执行完工具就断了且无任何提示」。排查确认三条静默路径：① 6 轮耗尽循环自然退出，照常落盘 + 发 chat-done，模型拿不到最后一次工具结果；② 网关把上游 5xx 包进 HTTP 200 事件流，代码只读 choices/usage，错误被丢弃当正常结束；③ 模型空响应（网关死亡返回空流）被当成功返回。全部静默，前端零提示。
- **取舍**：轮数不做成配置项——上限是防失控的护栏而非用户偏好，20 轮（每轮可批量多工具调用）已远超实测会话的最大 6 轮；「继续」由用户手动触发，不做自动续跑（避免上限被架空、也避免失控的自动循环烧 token）。

## ADR-016 · 双语遗漏门禁：单一来源字典 + i18n-check（2027-01-02）

- **决策**：用户可见文案按模块前缀扁平 key 存入 `frontend/lang/zh.json` 与 `frontend/lang/en.json`（`errors.*` / `chat.*` / `settings.*` / `updater.*`）；代码里只写 key，Rust 错误走错误码（`nx_err` / `nx_errp`）→ 前端按语言查表，Rust 里的中文原文只作 fallback。`frontend/test/i18n-check.mjs` 在 CI（与 `node --test` 同一个 job，单独一步 `node frontend/test/i18n-check.mjs`）检查：
  - `missing-translation`：一侧有另一侧没有或为空串 → 失败（不设 baseline）；
  - `placeholder-mismatch`：同一 key 的 `{param}` 占位符两侧不一致 → 失败；
  - `unused-key`：字典里有但源码未引用 → 只报告不失败；
  - `raw-string`：源码中的裸中文字符串字面量（排除注释、正则、console.* 参数、测试代码、Rust 带错误码的 fallback 原文、旧 DOM 词典 `frontend/nexus-i18n.js` 与自动生成数据 `frontend/js/dax_functions.js`）与 `frontend/lang/.i18n-baseline.json` 记录的允许数量 N 比对：M > N 失败并列出新增字符串；M ≤ N 通过；M < N 通过并提示下调 baseline（`node frontend/test/i18n-check.mjs --update-baseline`）。
- **新增文案流程**：
  1. 加 key：按模块前缀命名（`errors.*` / `chat.*` / `settings.*` / `updater.*`），扁平 key；
  2. 两份字典都填：`frontend/lang/zh.json` 与 `frontend/lang/en.json` 同时加同一条（`{param}` 占位符两侧一致）；
  3. 跑 `node frontend/test/i18n-check.mjs`（必须 PASS）；
  4. 提交：`git commit`（装了 pre-commit 钩子时 `frontend/test/i18n-staged.mjs` 会自动拒绝新增裸中文字符串或字典缺项）。
- **提交前检查安装**：`git config core.hooksPath .githooks`（仓库内 `.githooks/pre-commit` 调用 `node frontend/test/i18n-staged.mjs`，不改 `.git/hooks`）；也可在 commit 前手动执行 `node frontend/test/i18n-staged.mjs`。脚本只读 `git diff --cached` 与 `git show :path`，不使用 `git add -A`、`commit -a`、`reset --hard`、`checkout --`、`clean`。
- **理由**：面向英文用户推广后，文案经常只补一侧或直接写裸中文，需要硬门禁兜底；扁平 key 便于 zh/en 直接比对与 diff。
- **取舍**：历史遗留的裸中文（Rust 提示词/数据表、前端旧文案等）以 baseline 冻结，只拦新增；旧 DOM 词典 `frontend/nexus-i18n.js` 仍按英文源文本索引，新 keyed 字典通过 `window.nexusDict` 优先命中，二者并存。

## 待定 / 开放问题

- UI 是否需要「零 Web 依赖」的纯原生版本？（当前按 ADR-001 + ADR-009 执行：WebView2 + 自研轻量前端）
- 授权体系已彻底移除（ADR-003）。
- Power BI 本地引擎的 .NET TOM 桥接方式（纯 XMLA 是否覆盖全部写操作）需在联调阶段验证。
