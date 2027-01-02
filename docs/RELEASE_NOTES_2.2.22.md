# Nexus v2.2.22

Release date: 2027-01-02

This release fixes defects in installing functions from the function marketplace and importing `.daxlib` packages.

## Highlights

- **Install from the marketplace**: installing a function without an explicit version now resolves the latest published version from the marketplace, so batch installs no longer fail with an invalid-version error. First-letter package directories are matched case-insensitively, and packages are copied to a temporary directory before replacing the existing one, so a failed install no longer loses the installed package.
- **Import `.daxlib`**: only the directory prefix of the manifest is stripped, so packages exported with the manifest at the archive root no longer import `lib/functions.tmdl` into the wrong place. Ids such as `.` or `..` are rejected to prevent wiping the library; importing a package whose name already exists returns `conflict` and the app asks you to confirm overwriting it; the import result now reports how many functions were imported.
- **Delete function**: deleting a function that does not exist now returns a failure instead of reporting success.
- **Tests**: 7 new Rust regression tests (export-then-import round trip, prefixed package, invalid id, conflict overwrite, marketplace latest-version install, deleting a missing function) and 5 new frontend tests in `tests/store_import_conflict.test.js`.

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

Automated checks only: `node --test tests/*.test.js` (444 passed / 0 failed), `cargo fmt --all -- --check` (clean), `cargo check --all-targets` (ok, 0 errors; 5 pre-existing warnings), `cargo test --lib` (475 passed / 0 failed / 3 ignored), `git diff --check` (clean), plus a static check that the docs-site i18n keys stay aligned between English and Chinese and that `release.html` carries the v2.2.22 entry. No manual check in a real Tauri window was performed for this release; the library fixes are covered by Rust and frontend unit tests only. Installer packages are built by the Release workflow.

---

# Nexus v2.2.22（中文）

发布日期：2027-01-02

本次修复函数市场安装与 `.daxlib` 导入的缺陷。

## 本次更新

- **从函数市场安装**：未指定版本时按市场最新版解析（批量安装不再报无效版本）；首字母包目录按小写匹配；安装时先复制到临时目录再替换，失败时不再丢失已安装的旧包。
- **导入 `.daxlib`**：只剥离 manifest 所在目录前缀，export 产物（manifest 位于压缩包根目录）导入后 `lib/functions.tmdl` 不再错位；拒绝 `.`、`..` 等非法 id，防止误删函数库；已存在同名包时返回 `conflict`，由界面确认是否覆盖；导入结果返回导入的函数数量。
- **删除函数**：函数不存在时返回失败，不再报成功。
- **测试**：新增 7 个 Rust 回归测试（导出再导入往返、带前缀的包、非法 id、冲突覆盖、市场最新版安装、删除缺失函数），以及 `tests/store_import_conflict.test.js` 中 5 个前端测试。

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

仅自动化检查：`node --test tests/*.test.js`（444 通过 / 0 失败）、`cargo fmt --all -- --check`（无差异）、`cargo check --all-targets`（通过，0 错误；5 处既有 warning）、`cargo test --lib`（475 通过 / 0 失败 / 3 忽略）、`git diff --check`（无问题），另加一项静态检查确认 docs-site 的中英 i18n 键对齐、`release.html` 含 v2.2.22 条目。本次没有在真实 Tauri 窗口中做手动检查，函数库修复仅由 Rust 与前端单元测试覆盖；安装包由 Release 工作流构建。
