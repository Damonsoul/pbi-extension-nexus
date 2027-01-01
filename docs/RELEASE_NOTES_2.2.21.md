# Nexus v2.2.21

Release date: 2027-01-01

This release adds answer-level A/B/C provenance tags to Nexus Insight (灵枢), the AI copilot in cloud reports.

## Highlights

- **Provenance badge on every answer**: each Nexus Insight reply ends with a tag — **A Verified**, **B Cited** or **C Unverified**. The tag is derived deterministically by the app from the turn's tool-call trace and the answer text; it is not the model grading itself.
  - **A Verified**: the turn successfully read live report data (current Power BI context, report pages, visual data, filter state, bookmarks), completed a report action (navigate, filter, slicer, apply bookmark, sort) or sent a message — the answer is backed by live data or a platform receipt.
  - **B Cited**: the answer links to external material (http/https links) while the turn obtained no live report data.
  - **C Unverified**: every tool call in the turn failed, or no tool was called yet the answer contains figures (answered from model knowledge).
  - **No badge**: greetings, concept explanations and other short answers with no tool call, no link and no figures; messages that are still streaming or errored are not tagged either.
- **Why it was assigned**: hover or focus a badge to see the reason (successful reads / actions / sends, links cited, failed tool calls, and the verdict). The tag is saved with the message record; older messages without a saved tag are computed from their tool trace.
- **Scope**: cloud-report Nexus Insight chat only. The local-model AI chat is not changed by this release.
- **Not hand-tested visually**: no manual visual check in a real Tauri window was performed for this release; the derivation rules, badge rendering, message saving and reload are covered by unit tests (`tests/cloud_provenance.test.js`).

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

Automated checks only: `node --test tests/*.test.js` (435 passed / 0 failed), `cargo fmt --all -- --check` (clean), `cargo check --all-targets` (ok, 0 errors; 5 pre-existing warnings), `cargo test --lib` (466 passed / 0 failed / 3 ignored), `git diff --check` (clean), plus a static check that the docs-site i18n keys stay aligned between English and Chinese and that `release.html` carries the v2.2.21 entry. No manual visual check in a real Tauri window was done for the provenance badge; the rules and rendering are covered by unit tests only. Installer packages are built by the Release workflow.

---

# Nexus v2.2.21（中文）

发布日期：2027-01-01

本次为云端报表的灵枢（Nexus Insight）AI 副驾驶新增回答级 A/B/C 溯源标签。

## 本次更新

- **每条回答带溯源标签**：灵枢的每条回答末尾新增徽章——**A 已核实**、**B 有引用**、**C 未核实**。标签由应用按「本轮工具调用轨迹 + 回答文本」确定性派生，不依赖 AI 自评。
  - **A 已核实**：本轮成功读取实时报表数据（当前 Power BI 上下文、报表页、图表数据、筛选状态、书签），或成功执行报表操作（翻页、筛选、切片器、应用书签、排序），或成功发送消息——回答有实时数据或平台回执背书。
  - **B 有引用**：回答引用了外部链接（http/https），但本轮没有拿到实时报表数据。
  - **C 未核实**：本轮工具调用全部失败，或没有调用任何工具却给出了含数值的回答（纯模型知识作答）。
  - **不打标**：纯寒暄、概念解释等无工具、无链接、无数值的回答；生成中或出错的消息也不打标。
- **判定原因**：悬停或聚焦徽章可查看原因（成功读取 / 操作 / 发送次数、引用链接数、失败次数与判定结论）。标签随消息记录保存；没有保存标签的旧消息按工具轨迹现算。
- **适用范围**：仅云端报表的灵枢对话；本地模型 AI 对话不在本次改动内。
- **未做视觉手测**：本次没有在真实 Tauri 窗口里手动检查徽章外观；派生规则、徽章渲染、消息保存与重载由单元测试（`tests/cloud_provenance.test.js`）覆盖。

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

仅自动化检查：`node --test tests/*.test.js`（435 通过 / 0 失败）、`cargo fmt --all -- --check`（无差异）、`cargo check --all-targets`（通过，0 错误；5 处既有 warning）、`cargo test --lib`（466 通过 / 0 失败 / 3 忽略）、`git diff --check`（无问题），另加一项静态检查确认 docs-site 的中英 i18n 键对齐、`release.html` 含 v2.2.21 条目。本次没有在真实 Tauri 窗口中对溯源徽章做视觉手测，规则与渲染仅由单元测试覆盖；安装包由 Release 工作流构建。
