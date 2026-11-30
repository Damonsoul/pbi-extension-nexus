# 左侧菜单迁移清单

对照源：`src/dax_cli/gui/index.html`（Python 版）+ `src/dax_cli/gui/js/*.js`
目标：`rust/frontend/index.html` + `rust/frontend/*.js`

## 约定

- **一次只迁一页**，迁完立刻跑该页的测试文件与 `cargo test --lib`，确认后再动下一页。
- 每页必须有对应测试：`rust/tests/<page>.test.js`（前端纯逻辑，`node --test`）。
- 交互改为 Tauri 命令（`invoke(...)`），不再用 `appBridge.api.*`。
- 样式沿用现有 CSS 变量（`--surface/--border/--text/--muted/--blue/--green/--radius/--shadow`），不引 Bootstrap。
- i18n 走 `frontend/i18n.js` 的 zh-CN / en 双字典，键加在 `data-i18n`。

## 页面清单与状态

| # | 菜单项 | data-page | Python 源 | Python 规模 | Rust 当前实现 | 状态 |
|---|---|---|---|---|---|---|
| 1 | 模型视图 | `model` | 858 行 + `model_tree.js`/`model_funcs.js` | 大 | 316 行 + `model_tree.js` + `model_tabs.js` | ✅ 已迁 |
| 2 | 案例看板 | `dashboard` | 18 行 + `dashboard.js` | tab + iframe | `dashboard.js`（tab + iframe） | ✅ **本轮完成** |
| 3 | 函数市场 | `lib` | 82 行 + `store.js`(55KB) | 表格+详情+批量安装 | 37 行：本地库编辑/市场/元数据校验 | ✅ 功能齐（表格视图待增） |
| 4 | DAX 函数 | `daxref` | 24 行 + `daxref.js` | 分类+搜索+卡片 | `daxref.js`（双栏 508 函数） | ✅ **本轮完成** |
| 5 | 智能对话 | `chat` | 109 行 + `chat.js` | 完整对话流 | 26 行 + `chat_render.js` + `chat_extras.js` | ✅ 已迁 |
| 6 | 精选文章 | `remote` | 39 行 | 列表+二维码 | `remote` 页（文章/看板/关于） | ✅ 已迁 |
| 7 | 使用帮助 | `help` | 274 行 + `help.js` + `help.css` | 5 章节 + 搜索 + 19 快捷键 | `help_content.js` + `help.js` | ✅ **本轮完成** |
| 8 | 关于 Nexus | `about` | 41 行 + `about.js` | logo+推广+二维码 | `about.js` | ✅ **本轮完成** |
| 9 | PBIP 项目 | `pbip` | — | Rust 独有 | 81 行 + 血缘/字段参数 | ✅ 已迁 |
| 10 | 技能包 | `skills` | — | Rust 独有 | 10 行 + `skills.rs` | ✅ 已迁 |
| 11 | 时间智能 | `time` | — | Rust 独有 | 13 行 + `time_intelligence.rs` | ✅ 已迁 |
| 12 | 会话记录 | `conversations` | 设置页内 | 列表+操作 | `conv_tools.js`（搜索/重命名/删除） | ✅ **本轮完成** |
| 13 | 工具权限 | `tools` | 设置页内 | 分组勾选+计数 | `conv_tools.js`（分组+计数+全选） | ✅ **本轮完成** |
| 14 | 联网与 Agnes | `web` | 设置页内 | 搜索+测试 | 43 行 | ✅ 已迁 |
| 15 | HTML 图表 | `html` | — | Rust 独有 | 40 行 + `html_charts_full.rs` | ✅ 已迁 |
| 16 | 系统设置 | `settings` | 1000 行 | 6 tab | 87 行（模型/搜索/Agnes/通用/主题/同步） | ✅ 已迁 |

## 本轮完成明细（2026-11-27 晚）

### 新增文件
| 文件 | 行数 | 职责 | 测试 |
|---|---|---|---|
| `frontend/dashboard.js` | 250 | 案例看板 tab + iframe | `tests/dashboard.test.js`（11） |
| `frontend/daxref.js` | 290 | DAX 函数双栏速查 | `tests/daxref.test.js`（26） |
| `frontend/help_content.js` | 330 | 帮助页内容数据（逐字迁自旧版） | `tests/help.test.js`（共用） |
| `frontend/help.js` | 330 | 帮助页渲染与搜索 | `tests/help.test.js`（22） |
| `frontend/about.js` | 270 | 关于页渲染 | `tests/about.test.js`（15） |
| `frontend/conv_tools.js` | 400 | 会话记录 + 工具权限 | `tests/conv_tools.test.js`（22） |

### 新增后端命令
| 命令 | 说明 | 单测 |
|---|---|---|
| `dax_list_functions(group, query, limit)` | 结构化筛选，返回 counts + functions | `dax_functions::tests`（11） |
| `dax_get_function(name)` | 按名精确取（大小写不敏感） | 同上 |
| `app_info()` | 版本/平台/缓存目录（关于页用） | — |

### 迁移中修掉的真实 bug
1. **`state not managed`（全局）** — `app.manage(Arc<AppState>)` 与命令签名 `State<'_, AppState>` 类型不匹配，58 个命令全废。改 `State<'_, Arc<AppState>>`。
2. **日志写不进 `%APPDATA%`** — 低完整性进程无 Roaming 写权限。`logs_dir()` 加四级回退。
3. **插件命令全被拒** — 缺 `capabilities/` 目录。补 `capabilities/default.json`（12 条权限），顺带修好 PBIP 目录选择。
4. **中文乱码** — `from_utf8_lossy` 把 GBK 中文变「锟斤拷」。新增 `core/wintext.rs` 按 UTF-8 → BOM → UTF-16LE → GB18030 解码。
5. **看板加载守卫自锁** — 复用 `state.loading` 做防重入导致第二次进页面 tab 永不渲染。拆出独立 `state.fetching`。
6. **about `promotion: []` 被当有效推广** — `typeof [] === 'object'`，显式排除数组。
7. **工具分组形状不匹配** — 后端返回已分组 `{groups:[{name,tools:[{name,doc}]}]}`，前端按扁平写的。改为双形态兼容。

### 测试总量
- Rust 单元测试：**213** 项（原 202 + dax_functions 11）
- 前端 `node --test`：**105** 项（dashboard 11 / daxref 26 / help 22 / about 15 / conv_tools 22 / error_dialog 9）

## 各页关键要点（调研所得，迁移时必须遵守）

### 案例看板 dashboard
- **不是卡片网格**，是「顶部 intro 提示条 + tab 条 + 单例 iframe」。
- `dashboard.json` 结构：`{ intro, dashboards: [{ id, name, url, updated_at }] }`。
- tab 由 `dashboards` 数组动态生成，DOM id 用**数组下标** `dash-tab-{i}`（不是 JSON 的 id，防重复）。
- 切 tab 只改 `iframe.src`；iframe `onload` 后隐藏 loader。
- 已读判定：`updated_at > status[id]`（字符串比较，ISO-8601）。新内容 tab 上加红点。
- 命令：`remote_dashboard` / `remote_dashboard_status` / `remote_dashboard_mark`。

### DAX 函数 daxref
- 左栏分类（`__all__` + 16 个中文分组）+ 右栏卡片列表。
- `#daxref-count` 显示**过滤后**条数。
- 搜索匹配 `name` 或 `description`，大小写不敏感；按 `name` 字母序排序。
- 卡片字段：`name` / `isNew`（"新"徽章）/ `group` / `params`（签名）/ `description` / `examples[]`（回退 `example`）。
- 「试一试」显示条件：`runnable !== false` 且（含 `EVALUATE` 或有 `tryit`）。
- **不展示 `docs`**。
- 命令：`dax_search_functions` / `dax_categories`。
- 注意：524 条一次性渲染，Rust 版需分批或虚拟滚动。

### 使用帮助 help
- **不是 Bootstrap accordion**：Hero 头 + 搜索 + 5 个 section + FAQ 手风琴。
- 搜索靠 `data-help-text` 属性（关键词堆），**必须保留**，否则过滤失效。
- 5 section：`help-start`（四步）/ `help-tasks`（6 卡片）/ `help-keys`（5 卡片 19 行）/ `help-map`（8 行）/ `help-faq`（8 问答）。
- `/` 与 `F1` 全局聚焦搜索框（document keydown，需排除输入态）。
- 块内全部隐藏时整块隐藏，避免只剩空标题。

### 关于 about
- logo（本地失败回退 CDN）+ `pageTitle` + `intro` + 可选推广卡 + 二维码卡片网格。
- 数据全来自远程 `about.json`：`{ version, pageTitle, intro, promotion{title,highlight,desc,btnText}, cards[{image,title,text}] }`。
- `version > about_last_version` → 侧栏 NEW 徽章；看完 `remote_about_mark(version)`。
- 命令：`remote_about` / `remote_about_status` / `remote_about_mark`。

## 验收标准（每页迁完都要过）

1. 页面在 1280×800 与 900px 窄屏下不溢出、不遮挡。
2. 所有交互按钮点击有反馈（成功 toast / 失败错误弹窗）。
3. `node --test rust/tests/<page>.test.js` 全绿。
4. `cargo test --lib` 全绿（不破坏既有 202 项）。
5. dark / light 两套主题下文字可读。
