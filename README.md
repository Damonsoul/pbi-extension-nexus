# Nexus

[English](#english) · [中文](#中文)

---

<a id="english"></a>
## English

Nexus is a local-first desktop companion for Power BI semantic models, built with Rust and Tauri. It helps you explore models, write and validate DAX, chat with an AI assistant about your semantic model, and manage reusable DAX functions.

Documentation site: [https://damonsoul.github.io/pbi-extension-nexus/](https://damonsoul.github.io/pbi-extension-nexus/)

### Jump to
- [Features](#features)
- [Requirements](#requirements)
- [Build from source](#build-from-source)
- [Development](#development)
- [MCP server — configure in another agent](#mcp-server--configure-in-another-agent)
- [Updates](#updates)
- [License](#license)
- [Support](#support)

### Features
- Model tree, measure editor, lineage view, batch edit and DAX query
- Streaming AI chat with tool calling, approvals and conversation history
- Function market and local DAX library
- PBIP / TMDL project reading and writing
- Built-in bilingual interface (Chinese / English)
- Standalone stdio MCP server exposing Power BI tools

### Requirements
- Windows 10/11 x64
- WebView2 Runtime
- Power BI Desktop (for live model features)

### Build from source
```powershell
git clone https://github.com/Damonsoul/pbi-extension-nexus.git
cd pbi-extension-nexus
cargo build --release
```
The executable is at `target/release/nexus-rust.exe`. For a full installer: `cargo tauri build`.

### Development
```powershell
npm ci
cargo check --all-targets
cargo test --lib
node --test tests/*.test.js
cargo run --bin nexus-rust
```

### MCP server — configure in another agent
`nexus-mcp` is a stdio JSON-RPC 2.0 MCP server. Build it first:

```powershell
cargo build --release --bin nexus-mcp
target/release/nexus-mcp.exe --health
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
The About tab in Settings has a **Check for updates** button. Configure `updater_repo` as `owner/repo` in the app config to enable GitHub Release checks and one-click installation.

### License
Nexus is released under the [PolyForm Noncommercial License 1.0.0](LICENSE). Noncommercial use, modification and redistribution are permitted under that license. Commercial use requires prior written permission from the author: chenmaowei96@gmail.com.

### Support
GitHub Sponsors (once enabled) or the maintainer's donation QR code in the app's About tab.

---

<a id="中文"></a>
## 中文

Nexus 是本地优先的 Power BI 语义模型桌面工具，使用 Rust 与 Tauri 构建，可用于浏览模型、编写和验证 DAX、通过 AI 对话处理模型以及管理可复用的 DAX 函数。

文档站点：[https://damonsoul.github.io/pbi-extension-nexus/](https://damonsoul.github.io/pbi-extension-nexus/)

### 快速跳转
- [功能](#功能)
- [环境要求](#环境要求-1)
- [从源码构建](#从源码构建-1)
- [开发](#开发-1)
- [MCP 服务器：在其他 Agent 中配置](#mcp-服务器在其他-agent-中配置)
- [更新](#更新-1)
- [许可](#许可-1)
- [支持](#支持-1)

### 功能
- 模型树、度量值编辑、血缘、批量编辑与 DAX 查询
- 流式 AI 对话、工具调用、审批与会话历史
- 函数市场与本地 DAX 函数库
- PBIP / TMDL 项目读写
- 内置中英文界面
- 独立 stdio MCP 服务器，开放 Power BI 工具

### 环境要求
- Windows 10/11 x64
- WebView2 Runtime
- Power BI Desktop（使用实时模型功能时）

### 从源码构建
```powershell
git clone https://github.com/Damonsoul/pbi-extension-nexus.git
cd pbi-extension-nexus
cargo build --release
```
可执行文件位于 `target/release/nexus-rust.exe`。完整安装包：`cargo tauri build`。

### 开发
```powershell
npm ci
cargo check --all-targets
cargo test --lib
node --test tests/*.test.js
cargo run --bin nexus-rust
```

### MCP 服务器：在其他 Agent 中配置
`nexus-mcp` 是 stdio JSON-RPC 2.0 MCP 服务器。先构建：

```powershell
cargo build --release --bin nexus-mcp
target/release/nexus-mcp.exe --health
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
设置 → 关于 子页提供“检查更新”按钮；在应用配置中设置 `updater_repo` 为 `owner/repo` 后，可从 GitHub Release 检查并一键安装更新。

### 许可
Nexus 采用 [PolyForm Noncommercial License 1.0.0](LICENSE) 协议。允许按协议进行非商业使用、修改和分发；商业用途需事先获得作者书面许可，联系邮箱：chenmaowei96@gmail.com。

### 支持
可通过 GitHub Sponsors（仓库开通后）或应用关于页中的打赏码支持开发。
