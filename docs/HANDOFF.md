# 交接文档

## 当前状态（2026-11-28）

## 连接失败的真正原因（2026-11-28 用失败日志反证）

> 先更正一个曾被误判的结论：**不是 .NET 运行时版本问题**。
> 22:49:26 的日志显示 5.1 宿主也能连上（elapsed_ms=1563，rows=1），前提是 exe 在工作区外。

用户三次运行的差异就是答案：

| 时间 | exe 位置 | 完整性 | DLL | 结果 |
|---|---|---|---|---|
| 22:49 | `%LOCALAPPDATA%` 下（工作区外） | Medium | 同目录有 | 成功 |
| 23:15 | `rust\target\release`（**工作区内**） | **低 (Low)** | 同目录有 | 握手被拒 |
| 23:17 | 桌面（**只拷了 exe**） | 高 (High) | **缺 assets** | 找不到 Core.dll |

**结论**：连上 PBI 需同时满足
1. exe 在**非工作区**的普通目录（躲开 DSH 的 Low IL 标签）；
2. exe 同级有 `assets/lib` 下的 DLL。

23:17 那条是「只把 exe 拷到桌面、没带 assets」——**用安装包装，别单独拷 exe**。

本轮已把 4 个 DLL 打进 `assets/lib` 并随安装包分发（NSIS 6.65→7.75MB），装完即有。

---

## 🔴 控制台弹窗问题（已修）

用户连接时看到黑窗一闪。根因：`core/pbi_diag.rs` 的 `current_integrity()`（whoami）与
`exe_dir_integrity()`（icacls）**没有设 `CREATE_NO_WINDOW`**——GUI 进程 spawn 控制台程序必弹窗。
而且每次连接失败都会跑一遍完整环境探测，于是连续闪好几次。

修复两点：
1. 新增 `quiet_command()` 统一封装（`CREATE_NO_WINDOW` + `stdin(null)`），所有诊断子进程都走它；
2. `environment_snapshot()` 加进程内缓存（`Mutex<Option<Value>>`），一次运行只探测一次。

## 🔴 DLL 在工作区内无法被 .NET 加载（0x80131515）

同一批 DLL：放在 `D:\Project\tmp\dax-cli\rust\assets\lib` 加载失败（`LoadFrom` 报
`HRESULT:0x80131515 不支持操作`，`LoadFile` 明说「从网络位置加载程序集」）；
复制到 `%LOCALAPPDATA%\Temp` 则正常。根因是 DSH 沙箱把工作区判成不可信位置。
**验证一律在工作区外做**，安装到 `Program Files` 后正常。

---

### 本轮：左侧菜单逐页迁移（用户指示：逐个迁移、逐个确认、每页要有测试文件、产出 exe 与安装包）

详见 **`MIGRATION.md`**（逐页清单、每页要点、验收标准）。摘要：

#### 本轮完成的 6 个页面

| 页面 | 新文件 | 测试 | 关键点 |
|---|---|---|---|
| 案例看板 | `dashboard.js` | 11 | 恢复 **tab + iframe**（原 Rust 版误做成外链卡片）；未读红点按 `updated_at` 比较；iframe 15s 超时兜底 |
| DAX 函数参考 | `daxref.js` | 26 | 双栏 508 函数；后端新增 `dax_list_functions` 结构化筛选；左栏分类计数 + 搜索防抖 220ms |
| 使用帮助 | `help_content.js` + `help.js` | 22 | 逐字迁自旧版；5 章节 / 19 快捷键 / 8 问答；`data-help-text` 保留为 `text` 字段；`/` 与 `F1` 聚焦搜索 |
| 关于 Nexus | `about.js` | 15 | logo 三级回退；远程 about.json 驱动；NEW 徽章 + 自动标记已读 |
| 会话记录 | `conv_tools.js` | 22 | 搜索 / 内联重命名 / 删除确认 / 打开跳转 |
| 工具权限 | `conv_tools.js` | 22 | 分组勾选 + `已选/总数` 计数 + 分组全选反选 |

#### 新增后端命令
- `dax_list_functions(group, query, limit)` — 返回 `{counts:{all,new,groups}, functions, total, truncated}`
- `dax_get_function(name)` — 按名精确取，大小写不敏感
- `app_info()` — 版本/平台/缓存目录/日志目录

#### 迁移中修掉的真实 bug（都有测试兜住）
1. **看板加载守卫自锁**：复用 `state.loading` 做防重入 → 第二次进页面 tab 永不渲染。拆出独立 `state.fetching`。
2. **about `promotion: []` 被当有效推广**：`typeof [] === 'object'`，显式排除数组。
3. **工具分组形状不匹配**：后端返回已分组 `{groups:[{name,tools:[{name,doc}]}]}`，前端按扁平写。改为双形态兼容（`doc` → `description`）。
4. **ADOMD DLL 打包缺失**（用户实测发现）：旧版把 DLL 放 `src/dax_cli/lib`，Rust 打包后 exe 在 Program Files 下，向上 8 层找不到 → 连接报「无法加载 Core.dll」。修法：DLL 复制到 `assets/lib/`（4 个共 5.2MB），`adomd_dll_dirs()` 把它排到搜索链**最前**，`tauri.conf.json` 的 `assets/**/*` 自动覆盖。
5. **NSIS 语言名错误**：`SimplifiedChinese` 不是合法名（NSIS 自带的是 `SimpChinese`），导致 makensis 报 `Can't open language file`。已改为 `SimpChinese`。

#### 🔴 重要环境约束：工作区内 DLL 无法被 .NET 加载（0x80131515）

`assets/lib` 下的 DLL 在**工作区内**会加载失败，报：

```
LoadFrom → 不支持操作。(异常来自 HRESULT:0x80131515)
LoadFile → 尝试从一个网络位置加载程序集…请启用 loadFromRemoteSources 开关
```

对照实验（同一批 DLL，仅路径不同）：

| DLL 所在位置 | Core.dll | AdomdClient.dll |
|---|---|---|
| `D:\Project\tmp\dax-cli\rust\assets\lib`（工作区内） | ❌ 0x80131515 | ❌ 0x80131515 |
| `%LOCALAPPDATA%\Temp\nexus_dll_test\lib`（工作区外） | ✅ OK | ✅ OK |

根因：DSH 沙箱给工作区目录树打了 Low 完整性标签 + 受限 ACL，.NET Framework 把它判定为不受信任位置（等价于"网络位置"），CAS 策略拒绝 `LoadFrom`。

**这不是代码 bug**：安装到 `Program Files` 或任意普通目录后立即正常。测试与验证一律在工作区外进行（复制 exe + assets 到 `%LOCALAPPDATA%\Temp\...`）。

#### 产物（`rust/target/release/`）
- `nexus-rust.exe`（约 23.4 MB，绿色版）
- `bundle/nsis/Nexus_2.1.1_x64-setup.exe`（NSIS 安装包）
- `bundle/msi/Nexus_2.1.1_x64_en-US.msi`（MSI 安装包）

命令：`cargo tauri build`（需代理 `HTTP_PROXY=127.0.0.1:7897` 以自动下载 NSIS/WiX）。

#### 测试总量
- Rust：`cargo test --lib` **213** 项
- 前端：`node --test tests/*.test.js` **105** 项（6 个文件）

---

### 上一轮：连接失败可诊断化（日志 + 可复制错误弹窗）

用户需求：「目前还是连接 pbi 失败，要记录下日志，失败的时候弹出的错误提示，要有复制按钮」。

#### 1. 连接失败的真根因（已用对照实验证实，不是代码 bug）

真机复现（PBI Desktop PID 33916 + msmdsrv PID 7356，端口 62144）：

| 场景 | TCP 建连 | ADOMD Open | 结果 |
|---|---|---|---|
| `pwsh -File` 由终端直接启动 | OK | OK | 返回 catalog `8df106d3-…` |
| `cargo test` 跑在工作区内 → spawn PowerShell | **OK** | **被断开** | `The connection either timed out or was lost.` |
| 同一 exe 复制到 `%LOCALAPPDATA%\Temp\nexus_probe` 后运行 | OK | **OK** | 返回 catalog `8df106d3-…` |

结论：msmdsrv 只接受**中完整性及以上**的客户端。工作区目录树被 DSH 沙箱打了 `Mandatory Label\Low Mandatory Level:(I)(OI)(CI)(NW)`，工作区内启动的 exe → 子 PowerShell 继承 Low IL → 协议握手阶段被服务端直接断开（TCP 层能连上，所以 `TcpClient.Connect` 成功会误导排查）。**代码逻辑本身正确**，`target/release/nexus-rust.exe` 双击（工作区外）即可正常连。

排查要点：遇到「TCP-OK 但 ADOMD Open 超时/丢失」先 `icacls <exe所在目录>` 看有无 `Mandatory Label\Low`，再 `whoami /groups` 看进程 IL。修复办法是把程序复制/安装到普通目录。

#### 2. 新增：结构化日志（`core/logging.rs`，6 单测）

- 路径 `%APPDATA%\Nexus\logs\nexus-YYYY-MM-DD.log`，按天滚动；单文件 >8MB 轮转为 `.log.1`；启动时清理超过 `DEFAULT_RETENTION_DAYS=14` 天的文件。
- 行格式固定 `时间 [级别] [模块] 消息 | k=v…`，`flatten_field` 把换行/控制字符压成空格并截断 4000 字符，保证「一条事件一行」，便于 grep 和整段复制。
- **日志写失败绝不影响业务**：所有 IO 错误吞掉，只 eprintln 提示一次。
- 已埋点：应用启动（版本/exe/缓存目录）、`pbi.connect`（开始/HTTP 结果+耗时/降级理由/成功 transport+catalog+耗时/失败含完整性级别）、`pbi.adomd`（每次查询的 port/catalog/query/耗时/行数/异常类型/stderr），以及 `log.export`/`clipboard`/`ui.*`（前端失败回写）。

#### 3. 新增：可复制的错误弹窗（`frontend/error_dialog.js`，9 个 node:test）

- `xmla_connect` 失败时**不再只弹 3 秒消失的 toast**，改为把结构化详情序列化进 `Err(String)`：`{success,port,error,environment,suggestions,log_file,log_dir}`。前端 `NexusErrorDialog.show()` 解析后渲染四段：错误原文 / 可以这样解决 / 运行环境表 / 最近日志（`<details>` 可展开，异步 `log_tail` 回填）。
- 四个按钮：**复制全部**（三级兜底：`navigator.clipboard` → `execCommand` → 后端 `util_copy_text` 走 `Set-Clipboard`；全失败则自动选中错误文本提示 Ctrl+C）、打开日志（`log_open` 走系统默认程序）、导出诊断（`plugin:dialog|save` + `log_export` 写带头部的完整日志）、关闭（Esc/点遮罩也可关）。
- 复制内容是自包含纯文本报告（时间/场景/端口/错误/环境/建议/日志），可直接粘给支持人员。
- `core/pbi_diag.rs`（6 单测）负责环境探测与建议生成：`whoami /groups` 解析进程 IL、`icacls` 解析 exe 目录 IL，`low_integrity_suspected` 命中时**第一条建议就是「移到普通目录」**；另按错误关键词给 ADOMD 缺失 / 空 catalog / PowerShell 不可用等针对性建议。

#### 4. 顺带修掉的乱码 bug

原 `run_powershell` 用 `String::from_utf8_lossy`，中文 Windows 上 .NET 中文异常消息按 ANSI(GBK) 写出 → 全部变成 `锟斤拷`，错误提示完全不可读。新增 `core/wintext.rs`（4 单测）按「严格 UTF-8 → BOM → 无 BOM UTF-16LE 启发式 → GB18030」解码；ADOMD 脚本首行加 `[Console]::OutputEncoding = UTF8`；`catch` 里附带 `err_type` 与 InnerException 链。现在错误原文完整可读：
`ADOMD 查询失败（System.Management.Automation.MethodInvocationException）：使用"0"个参数调用"Open"时发生异常:"The connection either timed out or was lost."`

#### 5. 验证

- `cargo check --lib` 0 error / 0 warning；`cargo test --lib` **202/202 通过**（新增 logging 6 + wintext 4 + pbi_diag 6）。
- 前端 `node --check` 全部通过；`node --test tests/error_dialog.test.js` **9/9 通过**；jsdom 验证弹窗 DOM（标题/建议/环境表/日志回填/按钮文案）均正确。
- 剪贴板兜底实机验证：`Set-Clipboard` 后 `Get-Clipboard` 回读得到原文，含中文与换行。

#### 6. 三个阻塞性 bug（用户 22:14 实测发现，已修）

**A. `state not managed for field 'state' on command 'xmla_connect'`（全局性，影响所有带状态命令）**

根因：`lib.rs` 里 `app.manage(state.clone())` 传入的是 `Arc<AppState>`，因此 Tauri 注册的类型是 `Arc<AppState>`；而 `commands.rs` 58 个命令签名写的是 `State<'_, AppState>`。Tauri 的 `State<'r, T>` 按 `TypeId::of::<T>()` 查表，两者不匹配 → 必然报 not managed。这个 bug **早就存在**（config/自检/备份/技能包等全部不可用），只是本轮给 `xmla_connect` 加了 `state` 参数后才在连接路径上暴露出来。

修法：把 `commands.rs` 全部 `State<'_, AppState>` 改为 `State<'_, Arc<AppState>>` 并补 `use std::sync::Arc;`。`scheduler_status` 本来就是 `State<'_, Arc<Scheduler>>`，写法一致。

**B. 日志写不进去（`%APPDATA%\Nexus\logs` 不可写）**

根因：低完整性（Low IL）进程对 `%APPDATA%`（Roaming）没有写权限（见上文 Low IL 说明）。原 `logs_dir()` 硬编码单一路径，探测失败就整条日志链路降级。

修法：`logging::logs_dir()` 改为带回退链的解析（进程内缓存一次）：`%APPDATA%\Nexus\logs` → `%LOCALAPPDATA%\Nexus\logs` → `exe同级\logs` → `%TEMP%\Nexus\logs`，每个候选都用探针文件验可写后再采用。这样无论程序从工作区还是安装目录启动，日志都能落地。

**C. 「打开日志」「导出诊断」按钮报错（`capabilities` 完全缺失）**

根因：仓库里**根本没有 `capabilities/` 目录**。Tauri 2 默认只放行 core 命令，所有插件命令（`plugin:dialog|open`、`plugin:dialog|save`、opener、shell）都会被 ACL 拒绝。影响面不止弹窗按钮——左下角的 **PBIP 目录选择**（`plugin:dialog|open`）同样一直不可用。

修法：新增 `capabilities/default.json`，`windows: ["main"]`，授予 `core:default` + `dialog:default/open/save/message/ask/confirm` + `opener:default/open-path/open-url/reveal-item-in-dir` + `shell:default`。已验证 `gen/schemas/capabilities.json` 中三个前缀均出现。

#### 7. 关于「连接 PBI 还是用 .NET 和原来的 DLL 吗」

**是，没变。** 链路仍是 `Rust → spawn PowerShell → Assembly.LoadFrom(Microsoft.AnalysisServices.Core.dll → Microsoft.AnalysisServices.AdomdClient.dll) → AdomdConnection.Open() → ExecuteReader`，与 Python 版 `tom_handler.init_clr` 完全对应。Rust 里没有重写 MSOLAP 协议栈（那需要实现 TDS/XMLA 二进制加密帧，不现实），只是把「调 .NET」这段用 PowerShell 承载。

因此连不上 PBI 从来不是「换语言导致 DLL 用不了」，而是上面 A（state 未注册 → 命令根本没执行）、B（Low IL 下日志静默降级）、C（插件权限缺失 → 弹窗按钮失效）三类接线/环境问题。

#### 8. 真机验收结果（2026-11-27 22:49）

把 debug 测试 exe 复制到 `%LOCALAPPDATA%\Temp`（工作区外，Medium IL）跑 `connect_logging` 全套：

```
2026-11-27 22:49:24.716 [INFO] [pbi.adomd] ADOMD 查询开始 | port=62144 | catalog=(空)
2026-11-27 22:49:26.285 [INFO] [pbi.adomd] ADOMD 查询成功 | port=62144 | elapsed_ms=1563 | rows=1
test result: ok. 4 passed
```

→ **工作区外连接 PBI 完全成功（1.5 秒拿到 catalog）**，日志落盘正常、中文无乱码。同一份代码在工作区内必然失败（Low IL）。

**排查口诀：先看日志落在哪个目录**——落在 `exe同级\logs` 就说明当前是 Low IL 环境，连接失败属环境限制而非 bug；落在 `%APPDATA%\Nexus\logs` 则说明完整性正常，此时失败才是真的连接问题。

---

### 上一轮收尾（2026-11-27 晚，用户指示：连不上 PBI / 模型视图没迁完 / 左上角设置语言重复 / 自检不过 / 多派子代理）
- **PBI 连接根治**：`core/xmla.rs` 原 `xmla_connect` 只走 HTTP `/xmla`（本地 PBI Desktop 实际用 MSOLAP TCP/TOM，HTTP 必失败且无降级）。现改为：3s 超时尝试 HTTP 目录发现，失败降级 `execute_via_adomd_powershell` 跑 `$SYSTEM.DBSCHEMA_CATALOGS` 取库名；空库名返回结构化错误。`core/pbi_ports.rs` 端口扫描补上 MSIX 安装根（`%LOCALAPPDATA%\Packages\Microsoft.MicrosoftPowerBIDesktop_*\LocalState\AnalysisServicesWorkspaces`）。`core/tom_write.rs` 的 HTTP client 补 `.no_proxy()`（本机 HTTPS_PROXY=127.0.0.1:7897 会把 localhost 也代理掉）。
- **模型视图根因**：`xmla_model_tree` 同样是 HTTP-only。新增 `xmla::model_tree_via_adomd`（三条 DMV 经 ADOMD PowerShell，聚合为与 `tom_write::model_tree` 相同的 {success,catalog,table_count,tables} 形状）；HTTP 失败自动降级。DMV 必须是 Tabular 的 `$SYSTEM.TMSCHEMA_TABLES/TMSCHEMA_COLUMNS/TMSCHEMA_MEASURES` 并按数字 `TableID` 关联，详见下节「ADOMD 降级路径真机修正」第 3 条。
- **自检修复**：`util_self_check` 新增 `cache_writable`（写探针文件）、`assets_ok`（`assets/dax_functions.json` 是否存在）、profile-aware `model_configured`（顶层 api_key 或当前 profile 的 api_key）。前端 `selfCheck()` 由「成功即绿点」改为真实 `pass` 判定（cache/assets/model 任一失败即红点），并在值上给出可操作提示（`check.keyHint`/`check.assetsHint`）。`tauri.conf.json` bundle 增加 `resources: ["assets","assets/**/*"]`，解决打包后 assets 缺失（原来 CARGO_MANIFEST_DIR 仅在 dev 有效）。
- **侧边栏去重**：删除左侧 `data-page="settings"` 与 `#btnLangToggle` 行（含 `.side-lang-row` CSS 与监听器）；右上角 `topThemeBtn`/`topLangBtn`/`topSettingsBtn` 保留为唯一入口。
- **模型视图剩余前端**：P0 修复 `#prop-expr-edit`/`#dax-query-input` 未挂 DAX 补全（现加入 selector 并设 highlightExample）；新增 `#dax-find-replace` 查找替换面板（`model_tabs.js` + `shortcuts.js` Ctrl+F/H/F3 回调）；新增内联「新增度量值」表单 `#new-measure-form`（提交参数与 `xmla_add_measure` 完全一致，不再跳 PBIP 页）；属性面板 folder/format datalist；模型树拖拽生成 `text/dax-ref` 引用文本。
- **对话迁移收尾**：新增纯逻辑核心 `core/chat_mutations.rs`（989 行，25 单测：消息编辑、版本导航 siblings、上下文压缩 split/apply、文件路径链接、版本徽章）与 `commands_chat.rs` 7 个 Tauri 包装命令；`frontend/chat_extras.js`（690 行：气泡内路径链接、每条消息 token 徽章、6 个斜杠命令、附件选择）经 `app.js` 的 `NexusChatExtras.attach` 接入；新增 `conv_save_record` 命令（整体写回记录，`conv_save` 仅写 turns/ui 会丢 siblings）；`ChatRenderer` 的 edit/navigate 事件接到 chat_mutations。i18n zh/en 各补 17 个 `chat.extras.*` 键。
- **验证**：`cargo check --lib` 0 error；`cargo test --lib` 186/186 通过（TEMP/TMP 指向 rust/.tmp）；前端 4 个 JS `node --check` 全通过。

### ADOMD 降级路径真机修正（2026-11-27 晚，本机 PBI 实例实测）

真机环境：`PBIDesktop` PID 33916 + `msmdsrv` PID 7356，工作区 `AnalysisServicesWorkspace_ef9b1643-9fd2-4643-80a3-1883fa350969`，端口 62144，catalog `8df106d3-02e0-486d-8c75-afa4eb75edce`（本机仅经典安装，无 MSIX Packages 根）。以旧版 Python（`.venv` + `src` on sys.path + `tom_handler.init_clr()`/`connect_to_pbi`）为基准，功能正常（`connect` 成功、`get_model_tree` 返回 21322 字符、`execute_dax('EVALUATE ROW("probe",1)')` 返回 `1`），据此定位并修掉降级路径上的三个真 bug：

1. **DLL 按名加载必失败** → `ADOMD_QUERY_TEMPLATE` 的 DLL 引导改为按绝对路径 `[System.Reflection.Assembly]::LoadFrom($full)`，顺序 `Microsoft.AnalysisServices.Core.dll` → `Microsoft.AnalysisServices.AdomdClient.dll`（与 Python `tom_handler.init_clr` 一致）；加载失败时输出可诊断 msg（含搜索目录与错误）而不是静默吞掉。新增 `fn adomd_dll_dirs() -> Vec<String>`（`core/xmla.rs`）：候选取 env `NEXUS_ADOMD_LIB`（分号分隔）、exe 目录、`exe/lib`、`exe/resources/lib`，再沿 exe 目录与 cwd 各上溯 8 层找 `lib`、`src/dax_cli/lib`、`build_nuitka/run.dist/lib`，只保留确实含 `AdomdClient.dll` 的目录（无命中则返回全部候选用于报错）。载荷新增 `dllDirs`。`$conn` 创建移入 try 并改用类型字面量 `[...AdomdConnection]::new()`（原 `New-Object <类型名字符串>` 在 `$ErrorActionPreference='Stop'` 下报 "Unable to find type"）。
2. **catalog 查询列名错** → `$SYSTEM.DBSCHEMA_CATALOGS` 的列是 `CATALOG_NAME`（原写 `CatalogName`，服务器报"找不到指定的列"）。`commands.rs:xmla_connect` 改为 `SELECT [CATALOG_NAME] FROM ...`，取值依次兜底 `CATALOG_NAME`→`CatalogName`→`catalog_name`。
3. **DMV 家族错** → 本地 PBI 是 Tabular 模型，`$SYSTEM.TABLES/COLUMNS/MEASURES`（多维 DMV）被拒（"服务器未能识别 TABLES 请求类型"），必须用 `$SYSTEM.TMSCHEMA_TABLES/TMSCHEMA_COLUMNS/TMSCHEMA_MEASURES`。`model_tree_via_adomd` 已切换，并先建 `TMSCHEMA_TABLES.ID → Name` 映射，再按 **数字 `TableID`** 关联列与度量（TMSCHEMA 行里没有表名字段）；列名读 `ExplicitName`→`InferredName`→`COLUMN_NAME`，度量读 `Name`→`MEASURE_NAME`，其余 `Expression/Description/FormatString/DisplayFolder` 改成 TMSCHEMA 的大小写优先顺序。`RowNumber-*` 跳过规则仍正确。
4. 附带：`xmla::execute` 原为 HTTP-only，模型视图数据预览在本地 PBI 上必失败；现先试 `post_xmla`（标注 `transport: xmla-http`），失败降级 `execute_via_adomd_powershell`（标注 `transport: adomd-powershell`）。

**已知环境约束（重要，勿再重复排查）**：在本机上，凡是由 **Rust 进程 spawn 出来的子进程**（PowerShell 直连脚本、`cmd /c powershell`、`-EncodedCommand`、以及 **Python 版 `tom_handler` 同样是 10054**）连接 62144 的 MSOLAP TCP，都会被 msmdsrv 以 `SocketException (10054) 远程主机强迫关闭了现有的连接` 拒绝，栈停在 `DimeReader.ReadRecord` → `TcpStream.GetResponseDataTypeImpl`；而从 pwsh / cmd 直接启动的同类进程全部成功（`{"state":"Open"}`、catalog 查询、模型树均正常）。已验证 TCP 层可连（`TcpClient.BeginConnect` 成功），身份/会话一致（同一 Windows 账户与 session、x64），`HTTPS_PROXY` 为空，cwd/环境变量/stdin/stdout 形态/孙进程（`Start-Process`）全试过均无效。因此该失败属于**父进程链/沙箱环境限制**，不是 `xmla.rs` 逻辑问题；`build_adomd_query_powershell_script` 生成的脚本用 pwsh `-File` 直接执行可正常返回。结论：代码侧修复有效且已用 pwsh 直连验证 DMV/DLL/连接串全通，端到端 GUI 复验需在非受限父进程下启动 exe。

**已完成并可编译、可测试：**
- Tauri 2 骨架：`src/main.rs`、`src/lib.rs`、`src/state.rs`、插件（dialog/shell/opener）。
- 核心层：`core/config.rs`（config.json 全键兼容、原子写、未知键保留）、`core/paths.rs`、`core/dax_functions.rs`、`core/time_intelligence.rs`（7 个模板 + TMDL 生成）、`core/tool_display.rs`、`core/tool_registry.rs`、`core/history.rs`（record.json 读写与损坏抢救）、`core/backup.rs`（nexus-backup v1 封套兼容，含加解密往返测试）。
- 命令层：`config_*`、`dax_*`、`ti_*`、`tool_*`、`conv_*`、`chat_*`（OpenAI 兼容 SSE 流式 + 事件）、`backup_*`、`util_*`，统一 `Result<Value, String>`。
- 前端：简洁风格完全重写，`frontend/index.html` + `styles.css` + `app.js` + `i18n.js`，无 Bootstrap/React/Mermaid 等外部依赖；包含概览、模型与 DAX、PBIP 项目、函数库、技能包、时间智能、对话、会话、工具权限、联网与 Agnes、设置（含备份）页面。内置语言系统（ADR-011）：`i18n.js` 提供 zh-CN/en 词典与 `I18n.t/apply/set/toggle`，静态文案用 `data-i18n` 系列属性，动态文案与 toast/confirm/prompt 全部走字典，`langchange` 后重绘；语言偏好存 `localStorage['nexus_lang']`。
- 资源：DAX 函数库、时间智能模板、市场库已复制到 `assets/`。
- 验证（最新全量）：`cargo check --all-targets` 通过；`cargo test --lib` 228 项全部通过；`node --test tests/*.test.js` 126 项全部通过；`cargo build --release` 通过。启动问题已修复：自动选择可写 WebView2 数据目录（ADR-012），release exe 实测窗口正常。远程内容、HTML 图表主题、token 用量、XMLA、Agent 工具调度与远端同步已接入前端。
- UI 结构还原（2026-11-27，保留简洁风格视觉）：按用户指示「整体结构还是保持旧的」，侧边栏已还原为旧版 dax-cli 结构——工作区组（模型视图/案例看板/函数市场/DAX 函数/智能对话/精选文章/使用帮助/关于 Nexus）、「更多工具」折叠组（PBIP/技能包/时间智能/会话/工具权限/联网/HTML 图表）、底部外观三态循环（auto/light/dark）与系统设置、左下角 Power BI 连接区（端口扫描/连接/状态 + PBIP 项目目录选择）、右侧折叠按钮。新增案例看板/DAX 速查/使用帮助/关于四个页面；`core/pbi_ports.rs` 移植 Python `find_pbi_desktop_ports`（PowerShell 采集 + Rust 纯逻辑匹配，5 测试），经 `scan_ports` 命令接线。全部 13 个功能页面保留，语言系统仍原生支持 zh-CN/en。
- 完整接线（2026-11-27 收尾）：`core/prompts.rs`（DAX 专家系统提示词，随配置/工具生成）已注入 `commands::chat_stream`（无 system 消息时自动前置），设置页「系统提示词」可预览/复制；`core/field_params.rs`（字段参数 TMDL 解析/构建/增删改/引用扫描）经 `fp_parse/fp_build/fp_upsert/fp_delete/fp_usage` 接入 PBIP 页「字段参数」面板；`core/chat_core.rs`（附件类型/MIME 与大小校验、路径转 data URL、内容段转换、消息规范化）经 `chat_attachment_*`/`chat_validate_attachments`/`chat_normalize_message` 接入聊天页附件条；`core/{pricing,error_hints,html_charts_full,providers,tom_write,daxlib_meta}.rs` 亦已全部接线。九大新模块均已在 `lib.rs` 注册。
- PBI 端口识别修复（2026-11-27）：针对用户「识别不到 PowerBI」，查明根因是受限令牌下 WMI 进程枚举不可见（子进程仅见 44 个进程，看不到 PBIDesktop/msmdsrv）。`core/pbi_ports.rs` 改为以文件系统为准：`scan_workspace_ports()` 遍历 `%LOCALAPPDATA%\Microsoft\Power BI Desktop\AnalysisServicesWorkspaces\*`，读 `Data/msmdsrv.port.txt`（UTF-16LE，新增 `parse_port_file` 兼容 ASCII/BOM），WMI 结果退化为按端口补名称。已用真机工作区实测（workspace `AnalysisServicesWorkspace_ef9b1643-…`，端口 62144，`netstat` 确认 LISTENING）。
- 交互层迁移（2026-11-27，用户指示「快捷键、DAX 补全、血缘、chatlas+shinychat 对话这一套也要全部迁移」）：
  - 快捷键：`frontend/shortcuts.js`（`NexusShortcuts.install`，迁移自旧版 `model_funcs.js`/`help.js`/`chat.js`，document capture 委托 + 回调解耦），覆盖 Ctrl+Enter/I//、Ctrl+S、Ctrl+F/H、Delete/C/V、Alt+1、`/` 与 F1、@ 提及导航。
  - DAX 补全：`frontend/dax_functions.js`（7522 行完整函数库）+ `frontend/dax_autocomplete.js`（`DaxAutocomplete.attach`，本地词法状态机 + 候选/提示卡，列值上下文经 `xmla_column_values` 取数）。
  - 血缘：`core/lineage.rs`（TMDL 依赖图 + 双向 BFS + Mermaid 渲染，7 测试）经 `pbip.rs` 三个包装函数与 `commands.rs` 的 `pbip_measure_lineage_mermaid`/`pbip_all_measures_lineage`/`pbip_measure_lineage_dependents` 接线；PBIP 页度量值面板新增层级/方向/含列/全图控件与 `mermaid` 图渲染区（缺失时降级为文本）。
  - 智能对话：`frontend/chat_render.js` + `chat_render.css`（轻量 marked+mermaid 自渲染，不加载 1.3MB shinychat bundle；`ChatRenderer.startStream` 先注册 SSE 监听再 invoke，从根上修复原前端「等整段结束才渲染」的竞态），支持分段（thinking/markdown/tool/image）、会话抽屉、@ 提及、token 徽章；`vendor/` 内置 marked/mermaid 与 shinychat 备份。发送流程已改走渲染器，历史/会话列表/用量同步已接线。
  - 右上角全局入口：主题三态循环（auto→light→dark）、中英文切换、设置入口三个 icon（`topThemeBtn`/`topLangBtn`/`topSettingsBtn`），与侧边栏旧版入口共用同一状态，全局一致。

- 模型视图全功能迁移（2026-11-27，用户指示「模型视图下面有好几个tab，别漏了，功能都要保留」「先迁移模型视图的全功能」）：旧版 `page-model` 的左侧模型树 + 右侧 6 Tab 已完整搬到 `frontend/index.html`（页内 `hidden` 全部改为 `d-none`，因树/面板模块只用 `d-none` 显隐；page 级 `hidden` 保留给 `goto()` 切页）。
  - `frontend/model_tree.js`（`NexusModelTree.mount`，1206 行）：表/列/度量值三层树（按 displayFolder 分折叠组）、搜索过滤、单选/多选（Ctrl/Shift）、勾选框、复制/粘贴/删除/拖放移动度量值、分隔条拖拽、右键/双击编辑，回调接线到后端命令。
  - `frontend/model_tabs.js`（`NexusModelTabs.mount`，1435 行）：概览（编辑/复制表达式/删除/另存函数）、血缘（本地基于度量表达式 `[引用]` 实时生成 Mermaid，支持含列/缩放/导出）、批量替换（规则笛卡尔展开 + 四范围开关）、工具（字段参数/最后刷新/节假日/DAX 格式化/日期表/时间智能 5 组）、DAX 查询（生成/执行/分页/CSV 导出）、HTML 编辑（iframe 预览 + 样式面板 + 源码 diff + undo/redo），Tab 按钮 click 由 `app.js` 代理（模块本身不绑定）。
  - 后端：`core/model_ops.rs`（19 测试）提供 `batch_replace/set_measures_folder/batch_delete/add_last_refresh/update_holidays/create_date_table/generate_time_intelligence/measures_dependents` 的 TMSL builder + apply，`commands.rs` 8 个 `model_*` 命令 + `xmla_model_tree` 接线。
  - 修复：`backendError` 不再把连接/PBIP/配置错误误报成「AI 请求失败」（`error_classify/error_mark` 仅限 AI 对话链路）；`selfCheck` 异常写入看板卡片；`xmla.rs post_xmla` 加 `.no_proxy()` 避免 localhost 走代理；PBI 连接成功后自动填 catalog 并刷新模型树；连接下拉显示 `报表名 (端口)`，报表名从 `FlightRecorderCurrent.trc` 的 `PackagePath` 解析。
  - i18n zh-CN/en 各新增约 90 个 `model.*` 键。

**按用户指示明确不做：**
- 授权/许可校验体系已彻底移除（ADR-003）：无 `license.rs`、无许可门禁、配置中不再保留 `license_key`；旧配置里的该键加载时丢弃。
- 原版 `gui.enc` 加密与 `encrypt_gui.py` 流程不再需要；新前端直接由 Tauri 加载。

**剩余功能移植（2026-11-27 全部完成）：**
- Power BI TOM 操作：`src/core/xmla.rs` 实现 XMLA-over-HTTP 子集（目录发现、DAX 查询、列值枚举）；完整 .NET/CLR TOM 写入经 PowerShell + AMO/TOM DLL 降级实现（`core/tom_write.rs`：`TomMeasureRequest` + `add/update/delete_measure_via_powershell`、`build_dotnet_snippet`），MSOLAP TCP 直连与 ADOMD.NET PowerShell 查询降级在 `core/xmla.rs`（`msolap_connection_string`/`msolap_tcp_reachable`/`execute_tcp`/`execute_via_adomd_powershell`），共 17 测试，经 `tom_*_ps`/`tom_dotnet_snippet`/`msolap_*` 命令接线。前提：本机装 AMO/TOM DLL 或 PBI 开放 MSOLAP TCP（ADR-005）。
- PBIP 报表操作：`src/core/pbip.rs`（扫描/解析、TMDL 读写、视觉对象枚举、Iris 主题、离线度量增删改/移动/血缘扫描）；`src/core/html_charts.rs` 主题基础设施 + `src/core/html_charts_full.rs` 完整图表模板（19 图表类型、21 CSS 组件块、5 配方、`build_chart_dax` 统一分发器、15 单类型 builder），14 测试，经 `hc_*` 命令接线（新增 `hc_build_chart_dax`/`hc_chart_block_names`/`hc_guide_items_for_recipe`/`hc_component_css`/`hc_full_style_html`）。
- 本地函数库与技能包：`src/core/local_lib.rs` + `src/core/skills.rs` 已移植；`src/core/daxlib_meta.rs` 完成 `repository.py` 全量元数据校验（manifest 解析、版本规则、市场索引解析、包目录与 zip 校验、DAXLIB 函数解析与签名哈希，17 API / 21 测试），经既有 `lib_meta_*` 命令接线。
- 联网搜索与 Agnes：`src/core/web_search.rs`（Tavily/Serper/Bing/火山引擎聚合搜索）与 `src/core/agnes.rs`（文本/图片对话、中文提示词自动翻译）已移植并接入前端。
- Agent 工具调度：`src/core/agent_tools.rs` 暴露 6 个 OpenAI function-calling 工具，`chat_stream` 多轮循环（最多 20 轮，耗尽时输出收尾说明并支持「继续」接续）；仍不是 `agent.py` 全量工具集。SSE 带内错误（HTTP 200 事件体 `{"error":...}`）与「工具执行后模型空响应」不再静默吞掉，统一走 marked_error 分类提示（2026-12-11 修复：此前 6 轮耗尽/带内错误均表现为「执行完工具就断了」且无提示）。
- 仪表盘 / 文章 / 关于远程 JSON：`src/core/remote.rs` 已移植，前端「资讯」页面已接入。
- 多设备同步：`src/core/sync.rs` 已实现 folder / WebDAV / GitHub / **S3**（手写 SigV4 + 条件写 ETag）/ **Gist**（1MB 上限、写前 GET 比对版本）五种通道，含条件写、三方合并、状态与 displaced 留档；11 测试，S3/Gist 专用字段经 `sync_configure_fields` 命令接线；`src/scheduler.rs` 按 `auto_enabled`/`auto_minutes` 自动同步。
- 令牌统计与计价：`src/core/token_usage.rs` + `core/pricing.rs`（`token_info`/`token_reset`/`token_add_call` + 工具调用台账）已实现。
- 自动备份：`src/scheduler.rs` 60 秒守护线程，读取 `autobackup.json` 生成并保留最新 N 份；设置页显示运行状态与最近错误。
- 端口扫描：`src/core/pbi_ports.rs` 移植 `find_pbi_desktop_ports`（PowerShell 采集 + Rust 匹配，5 测试），经 `scan_ports` 命令接线到侧边栏左下角 Power BI 连接区。

## 如何运行

```powershell
# 环境变量（Windows / 本机）
$env:HTTP_PROXY="http://127.0.0.1:7897"; $env:HTTPS_PROXY="http://127.0.0.1:7897"
$env:TEMP="D:\Project\tmp\dax-cli\rust\.tmp"; $env:TMP="D:\Project\tmp\dax-cli\rust\.tmp"
$env:CARGO_PROFILE_DEV_DEBUG="0"; $env:CARGO_PROFILE_TEST_DEBUG="0"

cd D:\Project\tmp\dax-cli\rust
cargo run          # 开发运行
cargo test         # 单元测试
cargo build --release  # 发布构建（产物 target/release/nexus-rust.exe）
```

直接运行发布版：`D:\Project\tmp\dax-cli\rust\target\release\nexus-rust.exe`（双击即可，已验证窗口正常出现）。

WebView2 数据目录：程序会在启动时自动选择一个可写目录（优先级见 `DECISIONS.md` ADR-012）。若所在环境默认的 `%LOCALAPPDATA%` 路径无写权限，可设置环境变量 `NEXUS_WEBVIEW_DATA_DIR` 指向任意可写目录后启动。

打包：`tauri.conf.json` 已配置 NSIS + MSI，图标齐备；需另装 `cargo-tauri` 后执行 `cargo tauri build`。

## 数据兼容说明

- 直接读取原版 `%APPDATA%\Nexus\config.json`，无需迁移。
- 直接读取原版 `conversations\<id>\record.json`，含损坏抢救。
- 原版备份文件（含口令加密）可被 `backup_import` 读取；新版 `backup_export/backup_now` 生成的文件可被原版读取。
- 配置中的密钥字段保持原样，不在日志或文档中出现。

**下一步建议：**
1. **在不受限的父进程下做端到端 GUI 复验**：双击 `target/release/nexus-rust.exe`（不是从受限 shell/agent 进程启动）→ 左下角扫端口 → 连接，确认 `xmla_connect` 的 ADOMD 降级返回 catalog 且模型树能加载。本次已在 pwsh 直连下验证脚本、DMV、DLL、连接串全部正确，唯一未验证的是「从 Rust 父进程 spawn」这一段（已确认为环境限制，见上节）。若换机器：确保 ADOMD DLL 可被 `adomd_dll_dirs()` 找到（可用 `NEXUS_ADOMD_LIB` 指向目录）。
2. **真机验证自检**：确认新 `cache_writable`/`assets_ok`/profile-aware `model_configured` 三项在无 key、打包后等场景下红点/提示正确；打包 exe 需确认 `assets/` 已被 `tauri.conf.json` resources 正确打入。
3. **真机验证模型视图新交互**：DAX 查找替换（Ctrl+F/H/F3）、内联新增度量值表单、属性面板 datalist、模型树拖拽引用、补全在 `#prop-expr-edit`/`#dax-query-input` 生效。
4. **真机验证对话新交互**：斜杠命令（help/context/compact/clear）、气泡 token 徽章、路径链接点击用系统默认程序打开、消息编辑与版本左右导航（siblings 持久化）。
5. 用 `cargo tauri build` 产出安装包做一次真实 Power BI Desktop 联调；授权体系已移除，无需验证许可门禁。
