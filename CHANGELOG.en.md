# Changelog

[中文](CHANGELOG.md) · [Back to README](README.en.md)

This file records user-facing changes across Foltide releases. Starting with `v0.2.0`, all components (Windows desktop app, local host, web interface, and Chrome extension) share a unified version number.

---

## [0.2.0] - 2026-12-31

### Added

- **Bilingual UI (English & Chinese):** Full English and Chinese support across the web app, Windows tray and Quick Collect window, and Chrome extension. Follows your system/browser language by default and can be switched manually in **Settings → Appearance & Layout**.
- **Local AI Agent support (MCP):** Built-in local MCP server (off by default) with per-client **Read-only** and **Allow organize** tokens and ready-to-copy Streamable HTTP / Stdio templates. All AI edits require preview and manual confirmation, take an automatic "Before AI organization" snapshot, and cannot delete or purge data.
- **One-click Chrome extension pairing:** Detects the official Chrome Web Store extension in **Settings → Browser Extension** for one-click connection, reconnection after port changes, and confirmed library switching, while keeping manual pairing available.
- **Cross-entry live refresh:** Saves and edits from the Chrome extension, Quick Collect window, or another tab automatically update open library tabs without manual reloading.
- **Bilingual public documentation:** Rebuilt English and Chinese `README`, standalone [User Guide](docs/guide/user-guide.en.md), changelog, and updated privacy policy.

### Improved

- **Sensible defaults for new libraries:** New libraries default to port `12345` and **Direct only** for manual icon fetches. Existing libraries keep their previous `42731` port and **System proxy** setting without silent changes.
- **Upgraded Windows Quick Collect window:** Rebuilt on WebView2 to match the web interface across themes, two-column collections, multi-line tag input, and keyboard navigation.
- **Sharper, consistent site icons:** Prefers high-resolution PNG icons, trims excessive transparent margins, scales cleanly, and applies consistent rounded framing and contrast backing across all surfaces.
- **Polished UI and motion:** Added resizable split panes, stacked toast notifications, drag-and-drop pin reordering, smooth layout transitions, and refined empty states, narrow-window layouts, and keyboard focus.

---

## [0.1.1] - Chrome Extension (Store-approved build)

### Added & Security

- **First-run consent screen:** Explains data usage before reading page details or processing existing queues (including upgrades from `0.1.0`).
- **Encrypted local extension storage:** Encrypts stored connection credentials, queued submissions, and delivery records with AES-GCM in Chrome.
- **HTTPS-only icon fetch in extension:** Restricts manual site icon fetching from the extension to HTTPS pages.
- **UI polish:** Improved dark surface contrast, long-URL scrolling, and accessible form validation feedback.

---

## [0.1.0] - Initial Public Release

### Highlights

- **Windows portable app:** Bundles the .NET 10 runtime and local service with system tray residency, optional global shortcut, and Quick Collect window—no account required.
- **Flexible organization & search:** Multi-collection and multi-tag membership, Home pins and quick collections, instant local search, Standard/Compact views, and Trash with restore preview.
- **Full data ownership:** HTML bookmark import with preview, automatic safety snapshots, standalone ZIP backup export, and full-library restore.
- **Chrome extension (initial build):** Save the current tab, right-click links to Inbox, pair via one-time code, and queue offline saves.
