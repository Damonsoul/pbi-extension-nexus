# Nexus

[English](#english) · [中文](#中文)

Nexus is a Power BI semantic model workbench. The current `main` line is `v2.2.23`, bringing model browsing, DAX editing, AI-assisted modelling, PBIP/TMDL editing, a reusable DAX library, cloud reports and an MCP server into one Windows desktop app.

Documentation with screenshots for most features: [damonsoul.github.io/pbi-extension-nexus](https://damonsoul.github.io/pbi-extension-nexus/)

---

<a id="english"></a>
## English

### What you can do

- **Model view** — browse tables, columns and measures; inspect DAX, display folders, format strings and dependencies.
- **DAX editor** — autocomplete, syntax highlighting, formatting and find/replace; drag a measure or column from the model tree to insert a reference.
- **DAX query builder** — compose queries visually and run them with `Ctrl+Enter` before saving a measure.
- **AI assistant** — describe changes in plain language; use `@` to reference model objects and approve every write operation.
- **Function marketplace** — install community packages, manage local `.daxlib` files and wrap model measures into documented functions.
- **PBIP / TMDL editing** — work on a project folder without starting Power BI Desktop.
- **Modelling utilities** — field parameters, date tables, time-intelligence measure variants and holiday tables.
- **MCP server** — let Claude or another MCP client inspect and modify the connected semantic model.
- **Settings search & unified UI** — search settings by keyword and use consistent, searchable dropdowns across the app.
- **Sync and backup** — create encrypted local backups and sync configuration, conversations and project copies through the supported channels.
- **Cloud reports** — sign in to Power BI cloud environments, browse workspaces and reports, and open a report with the **Nexus Insight** (灵枢) panel beside it.
- **PBIP experimental gate** — PBIP project editing is available behind an explicit setting and is off by default; enable it only after backing up your project.
- **HTML measure editor** — edit and preview HTML measures in a sandboxed workspace. Treat previewed HTML as untrusted content and avoid loading secrets or unsafe external resources.

Most features are documented with screenshots on the [documentation site](https://damonsoul.github.io/pbi-extension-nexus/docs.html), with separate captures for the Chinese and English interfaces.

### Download

Get the latest Windows installer and MCP binary from [GitHub Releases](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest):

- [Full installer (nexus-installer-latest.exe)](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-latest.exe) — bundles the .NET 8 runtime (about 73 MB), works offline.
- [Lite installer (nexus-installer-lite-latest.exe)](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-lite-latest.exe) — about 14 MB, downloads the .NET 8 runtime online during installation.

The installer is not code-signed, so Windows SmartScreen may display a warning. Choose **More info** → **Run anyway** to continue.

For users in mainland China (or anyone hitting GitHub limits), the [documentation site's Download section](https://damonsoul.github.io/pbi-extension-nexus/index.html#download) serves the same fixed-name installers directly from GitHub Pages, with explicit GitHub Release backup links and copy-link buttons. Each release publishes `SHA256SUMS.txt` and `nexus-installer-latest.sha256.txt` (stable full-installer checksum), so you can verify a download with `Get-FileHash .\nexus-installer-latest.exe -Algorithm SHA256`. Downloads are never silently redirected to a mirror: a backup mirror appears only if the owner configures a verified HTTPS endpoint.

### Requirements

- Windows 10/11 x64
- WebView2 Runtime
- Power BI Desktop for live model features (PBIP/TMDL editing works offline)

### Build from source

```powershell
git clone https://github.com/Damonsoul/pbi-extension-nexus.git
cd pbi-extension-nexus
cargo tauri build
```

The app executable is `target/release/nexus-rust.exe`. Full installer output is written under `target/release/bundle`.

### Development

```powershell
cargo check --all-targets
cargo test --lib
node --test tests/*.test.js
cargo run --bin nexus-rust
```

### Use nexus-mcp from another agent

Build the stdio MCP server first:

```powershell
cargo build --release --bin nexus-mcp
target\release\nexus-mcp.exe --health
```

Claude Desktop — add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "nexus": {
      "command": "D:\\path\\to\\nexus-mcp.exe",
      "args": []
    }
  }
}
```

Claude Code:

```powershell
claude mcp add nexus -- D:\path\to\nexus-mcp.exe
claude mcp list
```

Other MCP clients: run `nexus-mcp.exe` with stdio transport. Full tool list: [docs/MCP.md](docs/MCP.md).

### Updates

Settings → About has a **Check for updates** button. It points to the official repository (`Damonsoul/pbi-extension-nexus`) by default, so GitHub Release checks and one-click installation work out of the box; set `updater_repo` to `owner/repo` in the app config to override it with your own fork. The updater only reads GitHub Release assets and the published SHA-256 manifest — it never silently switches to a mirror. If GitHub is unreachable, use the documentation site's download links manually and verify the SHA-256 checksum.

### License and support

Nexus is released under the [PolyForm Noncommercial License 1.0.0](LICENSE). Noncommercial use, modification and redistribution are permitted under that license; commercial use requires prior written permission from the author — [Contact the author](mailto:chenmaowei96@gmail.com).

Support the project through [Afdian](https://afdian.com/a/pbi-nexus), or the WeChat/Alipay QR codes in the app's About tab.

---

<a id="中文"></a>
## 中文

### 能做什么

- **模型视图** — 浏览表、列和度量值，查看 DAX、显示文件夹、格式字符串与依赖关系。
- **DAX 编辑器** — 函数补全、语法高亮、格式化与查找替换；可从模型树拖拽度量值或列，自动生成引用。
- **DAX 查询构建器** — 可视化拼查询，按 `Ctrl+Enter` 执行验证后再保存度量值。
- **AI 智能对话** — 用自然语言描述修改需求，输入 `@` 引用模型对象，所有写操作都需要审批。
- **函数市场** — 安装社区函数包、管理本地 `.daxlib`，也能把模型度量值封装成带文档的可复用函数。
- **PBIP / TMDL 编辑** — 无需启动 Power BI Desktop，直接编辑项目目录里的 TMDL 文件。
- **建模工具** — 一键生成字段参数表、日期表、时间智能度量值变体与节假日表。
- **MCP 服务器** — 让 Claude 等 MCP 客户端查看并修改当前连接的语义模型。
- **设置搜索与统一 UI** — 在设置页按关键词快速定位选项，应用内下拉选择器保持一致并支持搜索。
- **同步与备份** — 创建可选口令加密的本地备份，并通过支持的通道同步配置、会话与项目副本。
- **云端报表** — 登录 Power BI 云端环境，浏览工作区和报表，并在报表旁打开 **灵枢** AI 面板。
- **PBIP 实验开关** — PBIP 项目编辑必须在设置中显式开启，默认关闭；开启前请先备份项目。
- **HTML 度量值编辑器** — 在隔离的工作区编辑并预览 HTML 度量值；预览内容应按不可信内容处理，不要加载密钥或不安全的外部资源。

[文档站点](https://damonsoul.github.io/pbi-extension-nexus/docs.html)提供大部分功能的截图说明，中文界面和英文界面分别截图。

### 下载

最新版 Windows 安装包和 MCP 程序见 [GitHub Releases](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest)：

- [完整版安装包（nexus-installer-latest.exe）](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-latest.exe)：内置 .NET 8 运行时（约 73 MB），可离线安装。
- [轻量版安装包（nexus-installer-lite-latest.exe）](https://github.com/Damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-lite-latest.exe)：约 14 MB，安装时联网下载 .NET 8 运行时。

安装包未做代码签名，Windows SmartScreen 可能弹出警告，请选择「更多信息」→「仍要运行」继续安装。

中国大陆用户（或访问 GitHub 受限时）可优先使用[文档站点的下载区](https://damonsoul.github.io/pbi-extension-nexus/index.html#download)：同样的固定名安装包由 GitHub Pages 直出，并给出明确的 GitHub Release 备用链接与一键复制按钮。每个 Release 都会发布 `SHA256SUMS.txt` 和 `nexus-installer-latest.sha256.txt`（稳定完整版校验文件），下载后可用 `Get-FileHash .\nexus-installer-latest.exe -Algorithm SHA256` 核对。下载不会静默切换镜像：只有在项目所有者配置了已验证的 HTTPS 端点时才会显示备用镜像。

### 环境要求

- Windows 10/11 x64
- WebView2 Runtime
- 实时模型功能需要 Power BI Desktop；PBIP/TMDL 编辑可离线使用

### 从源码构建

```powershell
git clone https://github.com/Damonsoul/pbi-extension-nexus.git
cd pbi-extension-nexus
cargo tauri build
```

程序位于 `target/release/nexus-rust.exe`，完整安装包输出在 `target/release/bundle`。

### 开发

```powershell
cargo check --all-targets
cargo test --lib
node --test tests/*.test.js
cargo run --bin nexus-rust
```

### 在其他 Agent 中使用 nexus-mcp

先构建 stdio MCP 服务器：

```powershell
cargo build --release --bin nexus-mcp
target\release\nexus-mcp.exe --health
```

Claude Desktop — 在 `claude_desktop_config.json` 添加：

```json
{
  "mcpServers": {
    "nexus": {
      "command": "D:\\path\\to\\nexus-mcp.exe",
      "args": []
    }
  }
}
```

Claude Code：

```powershell
claude mcp add nexus -- D:\path\to\nexus-mcp.exe
claude mcp list
```

其他 MCP 客户端：用 stdio 方式启动 `nexus-mcp.exe`。完整工具清单见 [docs/MCP.md](docs/MCP.md)。

### 更新

设置 → 关于 提供“检查更新”按钮。默认指向官方仓库 `Damonsoul/pbi-extension-nexus`，开箱即可从 GitHub Release 检查并一键安装；如需改用 fork，可在应用配置里把 `updater_repo` 设为 `owner/repo` 覆盖默认值。更新器只读取 GitHub Release 资产与已发布的 SHA-256 清单，不会静默切换到镜像；若 GitHub 不可达，请从文档站点的下载链接手动下载并核对 SHA-256。

### 许可与支持

Nexus 采用 [PolyForm Noncommercial License 1.0.0](LICENSE) 协议。允许按协议进行非商业使用、修改和分发；商业用途需事先获得作者书面许可，请[联系作者](mailto:chenmaowei96@gmail.com)。

欢迎通过 [爱发电](https://afdian.com/a/pbi-nexus) 支持项目，也可以使用微信或支付宝扫码赞助，或应用“关于”页中的打赏码。

| 微信支付 / WeChat Pay | 支付宝 / Alipay |
| --- | --- |
| ![微信收款码](docs-site/assets/wechat-qr.png) | ![支付宝收款码](docs-site/assets/alipay-qr.png) |
