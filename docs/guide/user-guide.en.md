# Foltide User Guide

[中文](user-guide.md) · [Back to README](../../README.en.md) · [Privacy Policy](../../PRIVACY.md#english)

[Install & start](#install--start) · [Connect the Chrome extension](#connect-the-chrome-extension) · [Connect a local AI agent (MCP)](#connect-a-local-ai-agent-mcp) · [Port & icon network](#port--icon-network) · [Backup & migration](#backup--migration) · [Restore data](#restore-data) · [Troubleshooting & uninstall](#troubleshooting--uninstall)

---

## Install & start

**Overview:** Foltide is a portable Windows app with a bundled runtime—no installer needed. Your data is stored in `%LOCALAPPDATA%\foltide\data` by default, or you can keep it inside the app folder.

**Steps**

1. Download the Windows x64 portable ZIP and `SHA256SUMS.txt` from [GitHub Releases](https://github.com/wuyueea/foltide/releases), and verify the checksum before extracting.
2. Extract the archive into a dedicated folder and keep all extracted files together.
3. If you want data stored alongside the app, create an empty folder named `data` next to `foltide.exe` before first launch (skip this step to use the default location).
4. Double-click `foltide.exe`. Your default browser opens the library automatically. Closing the browser leaves Foltide running in the system tray—right-click the tray icon to open **Quick Collect**, open **Settings**, or select **Exit Foltide**.

**Tip:** To open a specific data folder from the command line, run `foltide.exe --data-dir "<folder path>"`. Double-clicking `foltide.exe` later does not remember a one-off `--data-dir` path.

---

## Connect the Chrome extension

**Overview:** The Chrome extension talks directly to Foltide running on your computer, with no cloud service involved. When Foltide is offline, a paired extension saves new bookmarks to its **Pending sync** queue and retries automatically the next time you open the popup while connected.

**Steps**

1. Search for **Foltide** on the Chrome Web Store and install it (for offline setup, download the extension ZIP from GitHub Releases, enable Developer mode on `chrome://extensions/`, and load the extracted folder).
2. On first open, read the data notice and click **Agree and continue**.
3. Open **Settings → Browser Extension** in Foltide:
   - If the store extension is detected, click **Connect Chrome Extension** to pair in one click.
   - For unpacked builds or troubleshooting, expand manual pairing, copy the local service address, generate a one-time pairing code (valid for 5 minutes), paste both into the extension, and click **Connect to Foltide**.

**Tip:** Before upgrading the extension, switching libraries, or changing the service port, resolve any items waiting in **Pending sync**—do not uninstall the old extension first.

---

## Connect a local AI agent (MCP)

**Overview:** Create a separate token for each agent in Settings. Permissions control what an agent can see and do—for example, **Read-only** lets an agent read your URLs, notes, and sources without creating or editing anything.

**Steps**

1. Open **Settings → AI & MCP**, click **Copy address** to get your local MCP URL, enter a client name, choose a permission level, and click **Create token**:
   - **Read-only (recommended):** View library overview, search, and read resource details.
   - **Allow organize:** Also save, edit, and organize resources; cannot delete items, restore backups, or change settings.
2. **The token is shown only once.** Click **Copy token**, or expand the **Streamable HTTP** / **Stdio** template to copy a ready-made config into your client. Click **Done, hide token** once saved—it cannot be viewed again.
3. Chat with your AI client to confirm the connection. Before applying organization changes, review the full preview and confirm manually; Foltide automatically creates a `pre-mcp` safety snapshot before writing.

**Config examples**

- **Streamable HTTP** (for clients that support HTTP headers):

```json
{
  "mcpServers": {
    "foltide": {
      "type": "http",
      "url": "http://127.0.0.1:12345/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

- **Stdio** (for clients that launch a local command; replace both `<Foltide folder>` placeholders with the folder containing `foltide.exe`):

```json
{
  "mcpServers": {
    "foltide": {
      "command": "<Foltide folder>/runtime/dotnet.exe",
      "args": ["<Foltide folder>/Foltide.Host.dll", "--mcp-stdio"],
      "env": {
        "FOLTIDE_MCP_URL": "http://127.0.0.1:12345/mcp",
        "FOLTIDE_MCP_TOKEN": "<token>"
      }
    }
  }
}
```

**Tip:** Revoke a token directly in **Settings → AI & MCP** if it is exposed or no longer needed. To roll back AI changes, restore the **Before AI organization** snapshot under **Local snapshots**.

---

## Port & icon network

**Overview:** New libraries listen on port `12345` by default and use **Direct only** when fetching site icons manually. Existing older libraries keep their original `42731` port and **System proxy** setting.

**Change the port**

1. Go to **Settings → Desktop & Startup → Local service port**, enter an available port (`1024–65535`), and click **Save port**.
2. Finish any unsaved drafts, then click **Restart now** and continue in the newly opened browser tab.
3. After switching ports, reconnect the Chrome extension and update the port in any MCP client configs.

**Switch the icon fetch network**

- Under **Settings → Desktop & Startup → Network for site icons**, choose **Direct only** or **System proxy (supports TUN)**. It takes effect on your next manual icon fetch without restarting.

---

## Backup & migration

**Overview:** Foltide offers **Local snapshots** and standalone **ZIP backups**. Snapshots live in your data folder for quick rollback; standalone ZIPs can be stored on another drive or cloud storage for safekeeping and moving between PCs.

**Export a backup**

1. Open **Settings → Data Management → ZIP backup**, and optionally check **Include preferences** (unchecked by default).
2. Click **Create backup**, wait for the download to finish, and save the ZIP outside your app and data folders.

**Update the app or move to a new PC**

1. Resolve any items in the Chrome extension’s **Pending sync** queue and export a fresh ZIP backup first.
2. Right-click the tray icon and select **Exit Foltide**. (If **Start silently at sign-in** is enabled, turn it off in Settings before moving the app folder.)
3. Extract the new release to a fresh folder. To migrate via ZIP, launch the new app and follow **Restore data** below; if you keep a sibling `data` folder next to `foltide.exe`, copy the entire `data` folder next to the new executable before launching.

**Tip:** Exported ZIP backups are unencrypted—keep them private.

---

## Restore data

**How it works:** Restoring from a ZIP backup or local snapshot replaces your entire library and Trash and cannot be undone. Before starting, finish any unsaved work (such as Quick Collect drafts, pending web edits, and the Chrome extension’s pending sync queue) and export a standalone ZIP backup in **Settings → Data Management** as a fallback.

**Steps**

1. Open **Settings → Data Management** and choose **Restore from backup** (ZIP) or **Local snapshots → Restore snapshot…**.
2. Review the changes in the preview window; cancel immediately if the diff does not look right.
3. To restore settings as well (ZIP only), check **Also restore preferences**. Your local **Start silently at sign-in** choice is always preserved.
4. Click **Replace and restore**. Foltide creates and verifies a `pre-restore` safety snapshot first, then completes the restore and reloads the page.

**Tip:** If you picked the wrong backup, open **Local snapshots** and restore the **Before library restore** snapshot that was just created.

---

## Troubleshooting & uninstall

### Common issues

| Symptom | What to do |
| --- | --- |
| Page asks to authorize again or fails to connect | Reopen the library from the system tray icon instead of using an old bookmarked launch URL. |
| Double-clicking `foltide.exe` does nothing | Foltide may already be running for this library—open it from the system tray icon. |
| Port already in use | Foltide temporarily falls back to an available port. Check the active port in **Settings → Desktop & Startup**, or switch to another free port and restart. |
| Global Quick Save shortcut doesn’t work | Another app may already claim the shortcut. Pick a different key combination in **Settings → Desktop & Startup**, or open **Quick Collect** from the tray icon. |
| Extension shows offline or expired pairing | Make sure Foltide is running, then click **Reconnect extension** in **Settings → Browser Extension** (or disconnect and pair again). |

### Uninstall and cleanup

**Steps**

1. If you want to keep your bookmarks, resolve any extension **Pending sync** items and export a ZIP backup. Turn off **Start silently at sign-in** in **Settings → Desktop & Startup** if enabled.
2. Right-click the system tray icon and select **Exit Foltide**.
3. Remove the Foltide extension at `chrome://extensions/`.
4. Delete the portable app folder. If you no longer want to keep your data, delete the data folder (default: `%LOCALAPPDATA%\foltide\data`) and Quick Collect cache (`%LOCALAPPDATA%\Foltide.WebView2`).
