# Nexus v2.2.16

Release date: 2026-12-31

This release redesigns the GitHub Pages documentation site in a warm light theme, replaces visible email addresses with a "Contact the author" mailto link, and fixes the Power BI connection filter width in the sidebar.

## Highlights

- **GitHub Pages refresh**: the documentation site is fully redesigned in a warm light theme; the README is updated to match.
- **Contact the author**: visible email addresses in the app, README and site become a "Contact the author" mailto link.
- **New screenshots**: annotated screenshots for the HTML editor and cloud workflows; the login page and report + Nexus Insight interface mockups are rendered with demo data.
- **Official download links**: homepage download buttons now point to the official GitHub Releases direct links (full/lite), fixing broken local installer links.
- **Connection filter fix**: the Power BI connection filter at the bottom of the sidebar keeps a usable width when no model is connected.

## Which installer to choose

| Installer | .NET 8 runtime |
| --- | --- |
| `nexus-installer-latest.exe` (Full) | Bundled; works offline |
| `nexus-installer-lite-latest.exe` (Lite) | Downloaded online during installation |

Direct links: [Full](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-latest.exe) · [Lite](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-lite-latest.exe)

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

Automated checks only: `node --test tests/*.test.js` (374 passed / 0 failed), `cargo fmt --all -- --check` (clean), `cargo check --all-targets` (ok), `cargo test --lib` (410 passed / 0 failed / 3 ignored), `git diff --check` (clean). Installer packages are built by the Release workflow. Interactive Power BI Desktop manual testing is not claimed here.

---

# Nexus v2.2.16（中文）

发布日期：2026-12-31

本次将 GitHub Pages 文档站点全面改版为暖色浅色主题，可见邮箱地址改为「联系作者」mailto 链接，并修复左下角 Power BI 连接筛选框的宽度问题。

## 本次更新

- **GitHub Pages 改版**：文档站点全面改版为暖色浅色主题，README 同步更新。
- **联系作者**：应用内、README 与站点的可见邮箱地址改为「联系作者」mailto 链接。
- **新增截图**：HTML 编辑器与云端流程的圈选截图；登录页与报表+灵枢 AI 侧栏界面示意图使用演示数据渲染。
- **官方下载直链**：首页下载按钮改指 GitHub Releases 官方直链（full/lite），修复本地安装包坏链。
- **连接筛选框修复**：左下角 Power BI 连接筛选框在未连接时保持可用宽度，不再过窄。

## 安装包选择

| 安装包 | .NET 8 运行时 |
| --- | --- |
| `nexus-installer-latest.exe`（Full） | 内置，可离线安装 |
| `nexus-installer-lite-latest.exe`（Lite） | 安装时在线下载 |

直链：[Full](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-latest.exe) · [Lite](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-lite-latest.exe)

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

仅自动化检查：`node --test tests/*.test.js`（374 通过 / 0 失败）、`cargo fmt --all -- --check`（无差异）、`cargo check --all-targets`（通过）、`cargo test --lib`（410 通过 / 0 失败 / 3 忽略）、`git diff --check`（无问题）。安装包由 Release 工作流构建。此处不声称做过 Power BI Desktop 交互手测。