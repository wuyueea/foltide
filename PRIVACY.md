# Foltide 隐私政策 / Privacy Policy

适用版本 0.1.0 · 2026-12-29 · [English](#english)

本政策适用于 Foltide Windows 客户端、本机宿主、主页面和配套 Chrome 扩展。维护者为 wuyueea。Foltide 用于收藏、整理和找回你选择的网页，无需注册 Foltide 账户。

## 哪些操作会处理数据

- **打开扩展**。在支持的普通网页上，扩展会读取当前页的网址和标题。配对后，打开弹窗即可把完整网址发送给同机宿主查重、读取站标缓存，还可能重试待同步项。网址可能含敏感的查询参数或片段。无需等到点击保存才会查重。
- **收藏或导入**。根据你的操作，处理网址、名称、备注、发现来源、集合、标签、收集箱选择和选中的书签文件。右键收藏处理目标链接和来源页网址、标题。扩展仅为显示操作结果运行包内提示代码，不提取网页正文，不读取浏览历史库，不在隐身模式使用。
- **快捷收藏**。默认在唤起空草稿时尝试从剪贴板预填网址。可在「设置 → 桌面与启动」关闭。关闭快捷窗可在进程内保留草稿。
- **连接与同步**。扩展通过一次性配对码取得客户端凭据，只连接同机的 HTTP 回环地址 `127.0.0.1`。不会使用 Chrome 云同步。Foltide 没有开发者运营的收藏云端、广告、用户跟踪或数据销售服务。

## 存储、保留与删除

- 收藏、偏好、操作历史、快照、客户端信息和凭据摘要保存在本机。站标、浏览器会话和 WebView2 缓存也可能保存在库外。可在主页面修改或删除收藏。
- **删除与留存**。移入回收站后仍可恢复。永久删除会从资源列表和回收站移除条目，但本机操作回执仍可能保留原网址、标题、备注和来源。这些内容可能进入之后创建的整库快照和 ZIP 备份。旧快照和已导出的副本也会保留。永久删除无法保证安全擦除所有副本。
- 扩展在当前 Chrome 配置的本地存储中保存连接令牌、待同步正文和投递状态。会话存储可包含查重结果、集合、标签、站标和草稿，普通草稿恢复期限为 15 分钟。投递结清后移除队列项，受阻或未采纳的输入可能留存至你处理。断开配对会移除本地令牌并保留队列。
- 停用前先取回需要保留的待同步输入。在主页面「设置 → 浏览器扩展」撤销相应授权，并在 Chrome 移除扩展。移除扩展不会删除 Windows 资源库。完全清理时，请退出客户端，核对归属后分别处理库、缓存、快照、浏览器数据和备份副本。
- 扩展未对本地令牌和队列正文另行加密。本机 HTTP 通信不使用 TLS，导出的 ZIP 未加密。请保护设备、系统账户和备份，勿公开配对码或启动链接。

## 网络与第三方

输入网址和保存收藏不会自动向目标站点抓取图标。主动获取或更新站标时，本机宿主可能通过系统代理、重定向或图标 CDN 访问站点，可能使用 HTTP。对方可见连接来源和请求的资源。探测不附带原收藏的深层路径、查询、片段、Cookie、Referer 或授权材料。主动打开收藏会由浏览器访问完整网址。浏览器、操作系统和运行时各自的数据处理遵循其提供方的政策。

## 有限使用与联系

Foltide 对从 Google API 获取的信息的使用及向其他应用转移这些信息的行为，将遵守 [Chrome 网上应用店用户数据政策的有限使用要求](https://developer.chrome.com/docs/webstore/program-policies/limited-use)。相关数据仅用于提供或改进上述面向用户的功能，不用于广告、出售或建立用户画像。

政策更新将在本页公布。非敏感问题可通过 [GitHub Issues](https://github.com/wuyueea/foltide/issues) 联系维护者。Issues 公开可见，请勿附上个人网址、令牌、数据库、备份或原始日志。

## English

Version 0.1.0 · 2026-12-29 · Maintained by wuyueea

This policy covers the Foltide Windows client, local host, web interface and companion Chrome extension. Foltide saves, organizes and retrieves pages you choose. No Foltide account is required.

### When data is used

- Opening the popup on a supported page reads its URL and title. Once paired, opening the popup can send the full URL to the host on the same computer for duplicate and cached icon checks, even before you save. URLs may contain sensitive queries or fragments. Opening the popup can also retry queued submissions.
- Saving or importing processes the URL, name, notes, referrer information, collections, tags, inbox choice and bookmark files you select. The link menu uses the link target and source page URL and title. The extension runs packaged feedback code on the page. It does not extract page text, read the browser history database or run in incognito mode.
- By default, opening an empty quick-save window checks the clipboard for a URL. You can disable this in desktop settings. Closing the window can keep its draft in process memory.
- The extension exchanges a one-time pairing code for client credentials and communicates only with the local host over HTTP at `127.0.0.1`. It does not use Chrome Sync. Foltide operates no cloud bookmark service, advertising, tracking or data sales.

### Storage, retention and deletion

Library records, preferences, operation history, snapshots, client details and credential digests stay on the device. Icons, browser sessions and WebView2 caches may be stored outside the library. You can edit or delete records in the web interface.

Trashed records remain recoverable until purged. Purging removes an item from the library view and trash. Local operation receipts can still contain its URL, title, notes and source. Later snapshots and ZIP backups may include those receipts. Existing snapshots and exported copies also remain. Purging does not guarantee secure erasure.

The extension keeps its token, queued submissions and delivery state in the current Chrome profile's local storage. Session storage can contain duplicate checks, collections, tags, icons and drafts. Ordinary drafts are recoverable for 15 minutes. Settled queue entries are removed. Blocked or unapplied input may remain until you resolve it. Disconnecting clears the local token and retains the queue.

Retrieve pending input before removing the extension. Revoke its authorization in the web interface under browser extension settings and remove the extension in Chrome. This leaves the Windows library intact. For complete removal, exit the app and separately review and remove the correct library, caches, snapshots, browser data and backup copies.

The extension adds no separate encryption to stored tokens or queue contents. Local HTTP does not use TLS. Exported ZIP backups are unencrypted. Protect your device, account and copies. Keep pairing codes and launch URLs private.

### Network and third parties

Typing or saving a URL does not automatically fetch an icon from its site. When you request an icon, the local host may contact the site, follow redirects, use a system proxy or reach an icon CDN, possibly over HTTP. Recipients can see the connection source and requested resource. Probes omit the saved deep path, query, fragment, cookies, referrer and credentials. Opening a saved page navigates to its full URL. Browser, OS and runtime providers have their own policies.

### Limited Use and contact

Foltide's use and transfer to other apps of information received from Google APIs will adhere to the [Chrome Web Store User Data Policy, including the Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use). Such data is used only to provide or improve the user-facing features described above. It is never used for advertising, sale or profiling.

Changes will be posted here. Contact the maintainer through [GitHub Issues](https://github.com/wuyueea/foltide/issues) for non-sensitive questions. Issues are public. Do not post personal URLs, tokens, databases, backups or raw logs.
