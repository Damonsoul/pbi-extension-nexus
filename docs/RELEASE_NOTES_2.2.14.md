# Nexus v2.2.14

Release date: 2026-12-30

This is a documentation and release-number update. The features listed below accumulated **since v2.1.34**; they are not newly introduced in v2.2.14.

## Highlights since v2.1.34

- **Sponsorship**: the sponsor entry now points to [Afdian](https://afdian.com/a/pbi-nexus), with WeChat Pay / Alipay QR codes in the app About tab, README and docs site, plus the author email contact.
- **Settings**: keyword search, searchable dropdowns and unified row-style cards make larger settings pages easier to navigate.
- **Sync and backup**: dynamic status copy is available in both English and Chinese; sync export now respects `include_conversations` when deciding whether conversation files are included.
- **HTML measure editor**: live preview is treated as untrusted content with an explicit risk warning and a save confirmation.
- **PBIP experimental gate**: PBIP project editing remains behind the explicit `pbip_experimental` setting and is off by default.
- **Downloads in mainland China**: the release assets are hosted on GitHub Releases; if GitHub is slow or unreachable, an optional mirror may be used, and the SHA-256 checksums below can be used to verify any mirror copy.

## Which installer to choose

| Installer | Size | .NET 8 runtime |
| --- | --- | --- |
| `nexus-installer-latest.exe` (Full) | ~73 MB | Bundled; works offline |
| `nexus-installer-lite-latest.exe` (Lite) | ~14 MB | Downloaded online during installation |

Direct links: [Full](https://github.com/damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-latest.exe) · [Lite](https://github.com/damonsoul/pbi-extension-nexus/releases/latest/download/nexus-installer-lite-latest.exe)

The installer is not code-signed, so Windows SmartScreen may display a warning. Choose **More info** → **Run anyway** to continue.

## Verify with SHA256SUMS

Download `SHA256SUMS.txt` from the release assets and verify in PowerShell (in the folder containing the installer):

```powershell
Get-FileHash .\nexus-installer-latest.exe -Algorithm SHA256
# Compare the hash with the line for nexus-installer-latest.exe in SHA256SUMS.txt
```

Both hashes must match exactly before running a downloaded installer, especially from a mirror.

## Verification scope

Automated checks only (`node --test tests/*.test.js`, `cargo fmt --all -- --check`, `cargo check --all-targets`, `cargo test --lib`, `git diff --check`) and CI installer/package builds. Interactive Power BI Desktop / Tauri manual testing is not claimed here.
