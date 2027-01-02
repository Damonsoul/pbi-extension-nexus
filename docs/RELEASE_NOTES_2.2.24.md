# Nexus v2.2.24

Release date: 2027-01-02

This release completes English localization of the Model health check and the Nexus Insight DAX card, separates `get_model_schema` into model-facing and human-facing outputs, and keeps the bilingual translation gate at zero missing translations.

## Highlights

### New

- **Structured `get_model_schema` for the card**: the command now returns both `schema` (the compact model-facing text) and `human` (a language-neutral structured payload of tables, columns, measures, data types, hidden flags and measure descriptions). The card renders the structured payload with compact, scroll-capped layout.

### Improvements

- **Full English coverage for Model health and Nexus Insight DAX cards**: rules, severities, fix prompts, table headers, truncation notes and tool messages now follow the interface language through the shared bilingual dictionary.
- **`get_model_schema` card follows the interface language**: headers, column/measure labels, hidden and truncation notes are rendered from `frontend/lang/*.json` in English or Chinese. The model-facing `schema` text is byte-for-byte identical to the previous release, so the LLM input contract is unchanged.
- **Bilingual dictionary gate**: 313 entries on both sides, with zero missing translations, zero placeholder mismatches and no increase to the raw-string baseline.

### Fixes

- **Chinese skeleton labels in the English `get_model_schema` card**: the card no longer displays Chinese text in the English UI; only the model's own table, column and measure names are shown as-is.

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

Automated checks only: `node --test tests/*.test.js` (480 passed / 0 failed), `cargo fmt --check` (clean), `cargo check --all-targets --offline` (0 errors; 1 build-script warning about the generated dev placeholder for `installer/dotnet-runtime-8-installer.exe`, which the Release workflow replaces with the official installer), `cargo test --lib --offline` (511 passed / 0 failed / 3 ignored), `git diff --check` (clean), `node frontend/test/i18n-check.mjs` (PASS; `missing-translation=0`, raw-string baseline unchanged at 2644). Model-facing `get_model_schema` text was compared byte-for-byte against a golden fixture set captured before the change. No manual visual check in a real Tauri window was performed; installer packages are built by the Release workflow.

---

# Nexus v2.2.24（中文）

发布日期：2027-01-02

本次完成模型体检与灵枢 DAX 卡片文案的英文覆盖，将 `get_model_schema` 拆分为模型侧文本与人读结构化输出，并保持双语门禁零缺翻译。

## 本次更新

### 新增

- **`get_model_schema` 人读结构化数据**：命令同时返回 `schema`（给模型的紧凑文本）与 `human`（语言无关的结构化数据，含表、列、度量值、数据类型、隐藏标记与度量值描述）。工具卡片改用结构化数据渲染，保持限高滚动的紧凑布局。

### 改进

- **模型体检与灵枢 DAX 卡片完整覆盖英文**：规则与严重级别、修复确认、表头、截断提示及工具提示均跟随界面语言，从统一中英词典取词。
- **`get_model_schema` 卡片跟随界面语言**：表头、列头、度量值、隐藏与截断标签按英文或中文从 `frontend/lang/*.json` 渲染；回传模型的 `schema` 文本与改动前逐字节一致，模型输入口径不变。
- **双语遗漏门禁**：中英词典各 313 条，零缺翻译、零占位符不一致，raw-string baseline 未上调。

### 修复

- **英文界面 `get_model_schema` 卡片出现中文骨架标签**：卡片不再显示中文界面文案，表名、列名与度量值名称按模型数据原样展示。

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

仅自动化检查：`node --test tests/*.test.js`（480 通过 / 0 失败）、`cargo fmt --check`（无差异）、`cargo check --all-targets --offline`（0 错误；1 条构建脚本关于开发占位文件 `installer/dotnet-runtime-8-installer.exe` 的警告，发布构建由 Release 工作流下载官方运行时替换）、`cargo test --lib --offline`（511 通过 / 0 失败 / 3 忽略）、`git diff --check`（无问题）、`node frontend/test/i18n-check.mjs`（通过；`missing-translation=0`，raw-string baseline 保持 2644 未上调）。改动前抓取 golden 样本并对模型侧 `get_model_schema` 文本做了逐字节比对。本次没有在真实 Tauri 窗口中做视觉手测，安装包由 Release 工作流构建。
