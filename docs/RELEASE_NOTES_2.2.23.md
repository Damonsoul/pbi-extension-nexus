# Nexus v2.2.23

Release date: 2027-01-02

This release adds a Model health check (Best Practice Analyzer), a second data channel for Nexus Insight (read-only DAX queries against the semantic model), localized error messages for the English UI, and multi-version release notes in the update dialog.

## Highlights

### New

- **Model health check (Best Practice Analyzer)**: a new **Model health** tab on the model page scans the connected model or a PBIP project against 13 best-practice rules — bidirectional relationships, many-to-many relationships, relationship column type mismatch, measure missing format string, measure missing description, column missing description, date table not marked, date key column not marked, orphan tables, inconsistent measure naming, division with `/` instead of `DIVIDE()`, duplicate measures, and calculated columns that reference other tables without `RELATED` / `RELATEDTABLE`. Findings can be filtered by severity (Error / Warning / Suggestion / Info) and fixable items can be fixed one by one or all at once. Every fix asks for confirmation, re-reads the model before writing, and rescans automatically afterwards; measures can have their format string, description or `/` division fixed automatically, while findings that cannot be rewritten automatically are reported with guidance.
- **Nexus Insight: read-only DAX queries (executeQueries)**: Nexus Insight in cloud reports gains two tools — `query_model_dax` runs a read-only DAX query against the report's semantic model through the Power BI REST executeQueries API, and `get_model_schema` returns a compact list of tables, columns, data types and measures. Results are shown as a table card (up to 200 rows, with `rowCount` / `truncated` marked when the result is cut off). The embedded-report tools still cover what is on the user's screen; DAX queries cover aggregations and cross-visual totals over the whole model, and the assistant is instructed on which channel to use.

### Improvements

- **Error messages follow the interface language**: backend errors now carry stable error codes, and the frontend renders them from a single bilingual dictionary — the English UI shows English error messages instead of Chinese, while the Chinese UI keeps the original Chinese text. This covers command errors, chat errors, tool-approval prompts and updater/settings text, backed by a shared dictionary (`frontend/lang/zh.json` / `en.json`, 181 entries).
- **Update dialog lists every version in between**: the update dialog now shows the release notes of every version from the installed version up to the latest one, grouped by version, instead of only the newest release. Each version's notes come from the GitHub Release body, which is now generated from `docs/RELEASE_NOTES_<version>.md`; the Release workflow fails before building if that file is missing or too short.
- **Translation completeness gate**: CI now checks the bilingual dictionary on every push and pull request (missing translations, placeholder mismatches and newly added raw Chinese strings), and an optional pre-commit hook rejects staged changes that introduce untranslated text.

### Fixes

- **Hidden tools**: hidden tools are no longer dropped when `allowed_tools` is non-empty.
- **Field parameter table names**: table names are sanitized against path traversal, reserved names and invalid characters.
- **Build warnings**: 5 existing compiler warnings are cleaned up and the unused `thiserror` dependency is removed.

## Which installer to choose

| Installer | .NET 8 runtime |
| --- | --- |
| `nexus-installer-latest.exe` (Full) | Bundled; works offline |
| `nexus-installer-lite-latest.exe` (Lite) | Downloaded online during installation |

Direct links: [Full](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-latest.exe) · [Lite](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-lite-latest.exe) · [Documentation site download section](https://damonsoul.github.io/pbi-extension-nexus/index.html#download)

The installer is not code-signed, so Windows SmartScreen may display a warning. Choose **More info** → **Run anyway** to continue.

## Verify with SHA256SUMS

Download `SHA256SUMS.txt` from the release assets and verify in PowerShell (in the folder containing the installer):

```powershell
Get-FileHash .\nexus-installer-latest.exe -Algorithm SHA256
# Compare the hash with the line for nexus-installer-latest.exe in SHA256SUMS.txt
```

Both hashes must match exactly before running a downloaded installer.

## License

Nexus is released under the [PolyForm Noncommercial License 1.0.0](../LICENSE): free for personal, education and other noncommercial use, source on GitHub. Commercial use requires prior written permission from the author — [Contact the author](mailto:chenmaowei96@gmail.com).

## Verification scope

Automated checks only: `node --test tests/*.test.js` (476 passed / 0 failed), `cargo fmt --all -- --check` (clean), `cargo check --all-targets` (ok, 0 errors, 0 warnings), `cargo test --lib` (511 passed / 0 failed / 3 ignored), `git diff --check` (clean), `node frontend/test/i18n-check.mjs` (PASS; the raw-string baseline was raised to 2857 for the merged feature branches), plus a static check that the docs-site i18n keys stay aligned between English and Chinese and that `release.html` carries the v2.2.23 entry. No manual visual check in a real Tauri window was performed for this release; the model health tab, the DAX query card and the update dialog are covered by Rust and frontend unit tests only. Installer packages are built by the Release workflow.

---

# Nexus v2.2.23（中文）

发布日期：2027-01-02

本次新增模型体检（Best Practice Analyzer）、灵枢第二条取数通道（对语义模型的只读 DAX 查询）、英文界面的错误提示本地化，以及更新弹窗的跨版本更新内容。

## 本次更新

### 新增

- **模型体检（Best Practice Analyzer）**：模型页新增 **Model health** 标签页，对当前连接的模型或 PBIP 项目按 13 条最佳实践规则体检——双向关系、多对多关系、关系两端列类型不一致、度量值缺格式字符串、度量值缺描述、列缺描述、日期表未标记、日期键列未标记、孤立表、度量值命名风格不一致、使用 `/` 直接相除、重复度量值、计算列跨表引用缺少 `RELATED` / `RELATEDTABLE`。检查结果可按严重级别（错误 / 警告 / 建议 / 提示）筛选，可修复项支持单条修复与一键修复全部。修复前会弹出确认，写入前重新读取模型校验，写入后自动重新扫描；度量值的格式字符串、描述与 `/` 除法可自动改写，无法自动改写的项给出修复建议。
- **灵枢新增只读 DAX 查询通道（executeQueries）**：云端报表的灵枢（Nexus Insight）新增两个工具——`query_model_dax` 通过 Power BI REST executeQueries 对当前报表的语义模型执行只读 DAX 查询，`get_model_schema` 返回表、列、数据类型与度量值的紧凑结构。查询结果以表格卡片展示（最多 200 行，超出时标注 `rowCount` / `truncated`）。嵌入报表工具继续负责「用户眼前看到的数」，DAX 查询负责模型里的任意聚合与跨图汇总，系统提示词已说明两条通道的分工与约定。

### 改进

- **错误提示跟随界面语言**：后端错误改为携带稳定错误码，前端按统一的中英词典渲染——英文界面显示英文错误文案，中文界面保持中文原文。覆盖命令错误、对话错误、工具写操作审批提示以及设置页与更新器的动态文案，词典共 181 条（`frontend/lang/zh.json` / `en.json`）。
- **更新弹窗展示当前版本到最新版本之间的全部更新内容**：更新弹窗按版本分段列出从已安装版本到最新版本之间每个版本的更新说明，不再只显示最新一版。每个版本的说明取自 GitHub Release 正文，而 Release 正文由 `docs/RELEASE_NOTES_<版本>.md` 生成；该文件缺失或过短时 Release 工作流在构建前直接失败。
- **双语遗漏门禁**：CI 每次推送与合并请求都会检查中英词典（缺翻译、占位符不一致、新增裸中文字符串），另提供可选的提交前钩子，拒绝暂存区里新增的未翻译文案。

### 修复

- **隐藏工具**：`allowed_tools` 非空时不再丢失隐藏工具。
- **字段参数表名**：对表名做路径穿越、保留名与非法字符净化。
- **编译警告**：清理 5 条既有编译警告，并移除未使用的 `thiserror` 依赖。

## 安装包选择

| 安装包 | .NET 8 运行时 |
| --- | --- |
| `nexus-installer-latest.exe`（Full） | 内置，可离线安装 |
| `nexus-installer-lite-latest.exe`（Lite） | 安装时在线下载 |

直链：[Full](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-latest.exe) · [Lite](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-lite-latest.exe) · [文档站点下载区](https://damonsoul.github.io/pbi-extension-nexus/index.html#download)

安装包未做代码签名，Windows SmartScreen 可能提示风险，选择 **更多信息** → **仍要运行** 继续。

## SHA256SUMS 校验

从 Release 资产下载 `SHA256SUMS.txt`，在安装包所在目录用 PowerShell 校验：

```powershell
Get-FileHash .\nexus-installer-latest.exe -Algorithm SHA256
# 与 SHA256SUMS.txt 中 nexus-installer-latest.exe 一行比对
```

哈希完全一致后再运行下载的安装包。

## 许可

Nexus 采用 [PolyForm Noncommercial License 1.0.0](../LICENSE)：个人、教育及其他非商业用途免费，源码在 GitHub 公开；商业用途需事先获得作者书面许可 —— [联系作者](mailto:chenmaowei96@gmail.com)。

## 验证范围

仅自动化检查：`node --test tests/*.test.js`（476 通过 / 0 失败）、`cargo fmt --all -- --check`（无差异）、`cargo check --all-targets`（通过，0 错误，0 警告）、`cargo test --lib`（511 通过 / 0 失败 / 3 忽略）、`git diff --check`（无问题）、`node frontend/test/i18n-check.mjs`（通过；合并各特性分支后 raw-string baseline 上调至 2857），另加一项静态检查确认 docs-site 的中英 i18n 键对齐、`release.html` 含 v2.2.23 条目。本次没有在真实 Tauri 窗口中对模型体检页、DAX 查询卡片与更新弹窗做视觉手测，仅由 Rust 与前端单元测试覆盖；安装包由 Release 工作流构建。
