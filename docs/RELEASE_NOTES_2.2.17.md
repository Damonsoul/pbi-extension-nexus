# Nexus v2.2.17

Release date: 2026-12-31

This release makes the GitHub Pages documentation site usable on phones: the table of contents becomes a collapsible drawer on narrow screens, and mobile navigation, touch targets and heading sizes are fixed.

## Highlights

- **Collapsible contents drawer**: below 1000px the docs table of contents switches from a horizontal chip bar to a "Contents" toggle plus an expandable panel; scroll highlighting is kept, and clicking a link, tapping the scrim or pressing Escape closes it. The desktop side rail is unchanged.
- **Mobile navigation fix**: the brand no longer gets squeezed, links keep a usable underline/active state, and the language button gets a larger touch target.
- **Touch-friendly targets**: download links, release actions and the language button get at least 40px tall tap areas on phones and tablets.
- **Readable headings**: section titles scale down on narrow screens; anchor landings offset 118px so the sticky header never covers a heading.
- **Bilingual labels**: the contents open/close control has Chinese and English labels that follow the site language toggle.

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

Automated checks only: `node --test tests/*.test.js` (381 passed / 0 failed), `cargo fmt --all -- --check` (clean), `cargo check --all-targets` (ok), `cargo test --lib` (410 passed / 0 failed / 3 ignored), `git diff --check` (clean). Installer packages are built by the Release workflow. Interactive Power BI Desktop manual testing is not claimed here.

---

# Nexus v2.2.17（中文）

发布日期：2026-12-31

本次让 GitHub Pages 文档站点在手机上真正可用：窄屏下目录改为可折叠抽屉，并修复移动端导航、触控尺寸与标题字号。

## 本次更新

- **目录折叠抽屉**：小于 1000px 时，文档目录由横向 chip 条改为「目录」按钮 + 可展开面板；保留滚动高亮，点击链接、点击遮罩或按 Esc 收起，桌面侧栏不变。
- **移动端导航修复**：品牌名不再被挤压，导航链接下划线/选中状态正常，语言切换按钮触控区域加大。
- **触控尺寸优化**：下载链接、发布说明操作链接与语言按钮在手机和平板上至少 40px 高，更容易点按。
- **标题字号与锚点**：窄屏标题字号缩小；锚点定位偏移 118px，粘性导航不再遮住标题。
- **中英文标签**：目录打开/关闭按钮提供中英文标签，跟随站点语言切换。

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

仅自动化检查：`node --test tests/*.test.js`（381 通过 / 0 失败）、`cargo fmt --all -- --check`（无差异）、`cargo check --all-targets`（通过）、`cargo test --lib`（410 通过 / 0 失败 / 3 忽略）、`git diff --check`（无问题）。安装包由 Release 工作流构建。此处不声称做过 Power BI Desktop 交互手测。
