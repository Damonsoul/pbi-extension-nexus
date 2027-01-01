# Nexus v2.2.19

Release date: 2027-01-01

This release completes the download section of the documentation site (fixed-name installers served directly from GitHub Pages, GitHub Release backup links, SHA-256 verification) and makes local Power BI Desktop detection and connection much faster. It also includes the v2.2.18 fix for tool-result display, the approval dialog that could hang on close, and the tool-permission panel echo, which shipped without separate notes.

## Highlights

- **Site downloads**: the homepage download buttons point to fixed-name installers served by GitHub Pages; a backup row offers GitHub Release links, copy-link buttons, SHA-256 verification and mirror information. The Pages workflow publishes `SHA256SUMS.txt` as a release asset.
- **No silent mirrors**: downloads are never silently redirected to a mirror — a backup mirror appears only when the owner configures a verified HTTPS endpoint (`docs-site/download-config.js`, empty by default). The in-app updater only reads official GitHub Release assets.
- **Faster local Power BI detection**: WMI is queried only when the running instance list from the file system is incomplete, so a scan usually finishes in 16–92 ms (`wmi=false`) instead of waiting 1–10 s for PowerShell.
- **Faster local connection**: local MSOLAP ports skip the HTTP XMLA catalog probe that always fails (3 s); catalogs are cached per port; TOM warm-up runs in the background; the frontend queries the .NET status and scans ports in parallel and drops the fixed 100 ms delay. Measured median local connection about 813 ms (previously about 1411 ms).
- **Sponsorship QR codes**: unified at 480×480 so the README and the site display them at the same size.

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

Automated checks only: `node --test tests/*.test.js` (391 passed / 0 failed), `cargo fmt --all -- --check` (clean), `cargo check --all-targets` (ok, 0 errors; 5 pre-existing warnings), `cargo test --lib` (419 passed / 0 failed / 3 ignored), `git diff --check` (clean). The scan and connection timings above were measured on the developer machine against a local Power BI Desktop instance, where model add/edit/delete queries and AI chat tool calls were also exercised. The download links, SHA256SUMS asset and Pages deployment were not exercised manually for this release; installer packages are built by the Release workflow. Interactive Power BI Desktop manual testing beyond the above is not claimed here.

---

# Nexus v2.2.19（中文）

发布日期：2027-01-01

本次补齐文档站点的下载区（GitHub Pages 直出固定名安装包、GitHub Release 备用链接、SHA-256 校验），并大幅加快本地 Power BI Desktop 的检测与连接。同时包含 v2.2.18 已发布但未单独写说明的修复：工具结果展示、审批弹窗关闭卡死与工具权限面板回显。

## 本次更新

- **本站下载**：首页下载按钮改指 GitHub Pages 直出的固定名安装包；备用行提供 GitHub Release 链接、一键复制、SHA-256 校验与镜像说明。Pages 工作流会把 `SHA256SUMS.txt` 作为 Release 资产发布。
- **不静默切换镜像**：下载不会静默跳转到镜像——只有项目所有者配置了已验证的 HTTPS 端点（`docs-site/download-config.js`，默认为空）才显示备用镜像；应用内更新器只读取官方 GitHub Release 资产。
- **本地 Power BI 检测提速**：只有在文件系统拿到的运行实例信息不完整时才查询 WMI，常规扫描 16–92 ms（`wmi=false`）即完成，不再等待 1–10 s 的 PowerShell。
- **本地连接提速**：本地 MSOLAP 端口跳过必然失败的 3 s HTTP XMLA catalog 探测；catalog 按端口缓存；TOM 预热转到后台；前端同时查询 .NET 状态与扫描端口，并去掉固定的 100 ms 空等。开发机实测本地连接中位约 813 ms（原来约 1411 ms）。
- **赞助二维码**：统一为 480×480，README 与站点显示尺寸一致。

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

仅自动化检查：`node --test tests/*.test.js`（391 通过 / 0 失败）、`cargo fmt --all -- --check`（无差异）、`cargo check --all-targets`（通过，0 错误；5 处既有 warning）、`cargo test --lib`（419 通过 / 0 失败 / 3 忽略）、`git diff --check`（无问题）。上述扫描与连接耗时为开发机对本地 Power BI Desktop 实例的实测，并在该实例上实测了模型的增删改查与 AI 对话中的工具调用。本次未手动验证下载链接、SHA256SUMS 资产与 Pages 部署；安装包由 Release 工作流构建。此处不声称做过上述之外的 Power BI Desktop 交互手测。
