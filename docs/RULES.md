# 开发与文档规则

1. **对外文档**：开源 README / LICENSE / GitHub 页面可包含项目维护者联系方式；内部 HANDOFF、代码注释与提交信息保持简洁，不写无关个人信息。
2. **无授权码体系**：许可校验代码已彻底移除，配置中不再保留 license_key 字段。
3. **接口整合**：所有 Tauri 命令置于 `src/commands.rs`，按 `config_ / dax_ / ti_ / tool_ / conv_ / chat_ / backup_ / util_` 分组，统一返回 `Result<Value, String>`；前端不做文件系统直写。
4. **配置兼容**：`config.json` 的既有键名、默认值、类型不得改变；未知键必须在读写往返中保留。写入使用原子临时文件 + 重命名。
5. **数据抢救**：会话记录读写必须保留原版的损坏 JSON 抢救逻辑（多余逗号、尾随垃圾、截断补齐）。
6. **加密兼容**：备份封套与原版互认——canonical JSON（键排序、紧凑、不转义非 ASCII）、PBKDF2-HMAC-SHA256 200000 轮、zlib 9 级、AES-256-GCM、AAD `nexus-backup-v1`、payload sha256 校验。
7. **UI 风格**：简洁风格；侧栏约 208px；仅蓝 `#3B82F6`、绿 `#22C55E`、紫 `#8B5CF6` 作为强调色；禁止黄色/橙色（含 `#E87B1B`）；系统字体；键盘可访问。
8. **构建环境**（Windows）：
   - 代理：`HTTP_PROXY=http://127.0.0.1:7897`、`HTTPS_PROXY=http://127.0.0.1:7897`
   - 避免 sandbox 下 C 构建脚本写系统 TEMP 失败：`TEMP/TMP` 指向 `rust/.tmp`
   - 避免 `/Z7` 调试记录问题：`CARGO_PROFILE_DEV_DEBUG=0`、`CARGO_PROFILE_TEST_DEBUG=0`
9. **语言系统**：页面内文案统一走 `frontend/nexus-i18n.js` 的中英词典（DOM 文本节点 + title/placeholder/aria-label），聊天内容不翻译；右上角按钮切换语言并持久化到 `nexus_ui_lang`。新增文案按 key 写入 `frontend/lang/zh.json` 与 `frontend/lang/en.json`（模块前缀 `errors.*` / `chat.*` / `settings.*` / `updater.*`），代码里只写 key；提交前跑 `node frontend/test/i18n-check.mjs`（CI 必跑），安装 pre-commit 钩子用 `git config core.hooksPath .githooks`（见 `docs/DECISIONS.md` ADR-016「新增文案流程」）。
10. **测试**：每次改动后运行 `cargo check` 与 `cargo test`；前端改动后运行 `node --test tests/bridge.test.js tests/nexus_i18n.test.js`。项目为纯 Rust + Tauri，不依赖 Python 运行时。
11. **提交**：小步提交到 master，提交信息简洁中文；不自动推送远端，除非用户明确要求。
12. **发版必须先写发布说明（硬规则）**：每次发版必须先写 `docs/RELEASE_NOTES_<ver>.md`（如 `docs/RELEASE_NOTES_2.2.23.md`，中英对照，至少含 Highlights / 本次更新），再打 `v<ver>` tag。该文件同时是 GitHub Release 正文（`.github/workflows/release.yml` 通过 `body_path` 读取，文件缺失或过短时工作流在构建前直接失败）和客户端更新弹窗「当前版本 → 最新版本」更新内容的数据源（客户端从 Release 正文读取），缺了它该版本就没有更新说明。发版时同步更新 `docs-site/i18n.js` 的 `RICH` 条目与 `hero.badge`、`docs-site/release.html` 徽标、`README.md` 的当前版本号。
