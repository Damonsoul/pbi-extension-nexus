# Nexus v2.2.20

Release date: 2027-01-01

This release adds message platform integrations, fixes English text left over in the Chinese settings UI, and moves the recent-updates block off the documentation site homepage.

## Highlights

- **Message platforms**: Settings → Integrations → Message Platforms configures Telegram, Discord, Feishu, Lark, WeCom and DingTalk. You can add several platforms, give each one a name, and enable or disable them individually.
- **Send from Nexus Insight**: in the report-side Nexus Insight panel the AI can call a `send_message` tool to post insights from the conversation to a configured platform, matched by platform name, platform type or id. Disabled platforms are listed as off-limits to the model, and tokens/secrets are never placed in the prompt.
- **@ visual references**: typing `@` in the chat input lists the visuals of the current report page. A picked visual becomes a reference in the question, and when the message is sent the live data behind the referenced visuals is attached for the AI.
- **Chinese settings UI**: labels, buttons and placeholders that stayed English under the Chinese UI are translated, with regression tests for the settings dictionary.
- **Site homepage**: the "Recent updates" block is removed from the homepage; release history is kept on the release notes page (`release.html`) only.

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

Automated checks only: `node --test tests/*.test.js` (416 passed / 0 failed), `cargo fmt --all -- --check` (clean), `cargo check --all-targets` (ok, 0 errors; 5 pre-existing warnings), `cargo test --lib` (466 passed / 0 failed / 3 ignored), `git diff --check` (clean), plus a static check that the docs-site i18n keys stay aligned between English and Chinese, that the homepage no longer contains the recent-updates block, and that `release.html` carries the v2.2.20 entry. No message was actually sent to a real Telegram/Discord/Feishu/Lark/WeCom/DingTalk target in this release; the send paths are covered by unit tests and request-shape tests only. Installer packages are built by the Release workflow.

---

# Nexus v2.2.20（中文）

发布日期：2027-01-01

本次新增消息平台集成，修复中文设置界面下残留的英文文案，并把文档站点首页的「近期更新」区块移走。

## 本次更新

- **消息平台**：设置 → 集成 → Message Platforms 支持配置 Telegram、Discord、飞书、Lark、企业微信与钉钉；可添加多个平台、每个单独命名，并单独启用或停用。
- **灵枢发送**：在报表侧边灵枢面板中，AI 可调用 `send_message` 工具把对话里的见解发送到已配置的平台，按平台名称、平台类型或 id 匹配。已停用的平台会明确告知模型不要发送，密钥字段不会进入提示词。
- **@ 引用可视化元素**：在对话输入框输入 `@` 会列出当前报表页的可视化元素；选中后成为问题里的引用，发送时会把被引用图表背后的实时数据一并交给 AI。
- **设置页中文界面**：中文界面下仍是英文的标签、按钮与占位文案已中文化，并补充了设置词典的回归测试。
- **站点首页**：首页移除「近期更新」区块，最近更新只在发布说明页（`release.html`）查看。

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

仅自动化检查：`node --test tests/*.test.js`（416 通过 / 0 失败）、`cargo fmt --all -- --check`（无差异）、`cargo check --all-targets`（通过，0 错误；5 处既有 warning）、`cargo test --lib`（466 通过 / 0 失败 / 3 忽略）、`git diff --check`（无问题），另加一项静态检查确认 docs-site 的中英 i18n 键对齐、首页不再包含「近期更新」区块、`release.html` 含 v2.2.20 条目。本次没有向真实的 Telegram/Discord/飞书/Lark/企业微信/钉钉目标实际发送消息，发送路径仅由单元测试与请求报文测试覆盖；安装包由 Release 工作流构建。
