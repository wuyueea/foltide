# Foltide 隐私政策 / Privacy Policy

适用范围：Foltide Windows 客户端、本机服务、主页面、配套 Chrome 扩展与本地 MCP 服务 · 更新日期：2026-12-31 · [English](#english)

本政策适用于 Foltide Windows 客户端、本机宿主、主页面、配套 Chrome 扩展及可选的本地 MCP 服务。维护者为 wuyueea。Foltide 用于收藏、整理和找回你选择的网页，无需注册 Foltide 账户。

## 哪些操作会处理数据

- **首次使用**。扩展（0.1.1 及之后版本）首次打开时先说明数据用途，包括从 0.1.0 升级时。只有选择「同意并继续」后，扩展才会读取网页信息、启用右键收藏、联系本机服务或处理旧队列。选择「暂不使用」或关闭弹窗可推迟决定。0.1.0 没有这一步。
- **打开扩展**。在支持的普通网页上，扩展会读取当前页的网址和标题。配对后，打开弹窗即可把完整网址发送给同机服务查重、读取站标缓存，还可能重试待同步项。网址可能含敏感的查询参数或片段。无需等到点击保存才会查重。
- **收藏或导入**。根据你的操作，处理网址、名称、备注、发现来源、集合、标签、收集箱选择和选中的书签文件。右键收藏处理目标链接和来源页网址、标题。扩展会尝试用包内代码在原网页短暂显示结果，原网页的脚本可能读到「已暂存」等状态文字。扩展不提取网页正文，不读取浏览历史库，不在隐身模式使用。
- **快捷收藏**。默认在唤起空草稿时尝试从剪贴板预填网址，可在「设置 → 桌面与启动」关闭。关闭快捷窗可在进程内保留草稿。
- **本地连接与扩展状态检测**。扩展通过一次性配对码取得客户端凭据，只连接同机的 HTTP 回环地址 `127.0.0.1`。支持一键连接的新版扩展还允许同机回环页（`http://127.0.0.1/*`）查询最小连接状态（仅返回是否已同意、是否匹配当前库及待同步数量，不返回令牌、库标识、网址或队列正文），以便主页面「设置 → 浏览器扩展」引导配对。扩展不使用 Chrome 云同步。Foltide 没有开发者运营的收藏云端、广告、用户跟踪或数据销售服务。
- **本地 AI Agent（MCP）**。本地 MCP 服务默认关闭，仅在你于「设置 → AI 与 MCP」主动为客户端创建令牌后才在同机 `127.0.0.1` 开放。持有令牌的客户端可读取资源库概况、搜索结果及资源详情（含完整网址、备注和发现来源）；授予「允许整理」权限后还可在预览并确认后新增或整理资源。若你连接的 AI 客户端使用外部或云端模型，它从 Foltide 读取的内容将由该客户端发送给对应模型服务商处理，请自行评估该客户端与模型提供方的隐私条款。

## 存储、保留与删除

- 收藏、偏好、操作历史、快照、客户端信息和凭据摘要保存在本机。站标、浏览器会话和 WebView2 缓存也可能保存在库外。可在主页面修改或删除收藏。
- **配对与投递标识**。扩展保存本机服务地址和令牌。每次配对产生的客户端标识（`clientId`）用于区分连接、隔离缓存和撤销授权。本机服务还记录 Chrome 扩展 ID、令牌摘要、授权时间和最近使用时间，以校验请求来源和凭据、帮助你辨认连接。扩展与服务用资源库标识（`libraryId`）核对投递目标，用操作号（`op`）核对回执、避免重试时重复写入。
  这些标识符仅用于本机连接、授权管理、资源库核对和收藏结果确认，不用于广告或跨网站跟踪。使用 Foltide 无需提供真实姓名、电子邮箱或电话号码。
- **MCP 凭据与审计记录**。MCP 客户端令牌仅以摘要形式保存在数据目录的 `mcp-clients.json` 中，明文令牌仅在创建时展示一次。最近的整理活动摘要保存在 `mcp-audit.json`（最多保留最近 50 条），仅记录记录标识、时间、客户端标识与名称、权限、工具名、结果、变更计数和快照标识，不记录令牌、网址、备注或工具参数。这两个文件均不进入本地快照和独立 ZIP 备份。
- **删除与留存**。移入回收站后仍可恢复。永久删除会从资源列表和回收站移除条目，但本机操作回执仍可能保留原网址、标题、备注和来源。这些内容可能进入之后创建的整库快照和 ZIP 备份。旧快照和已导出的副本也会保留。永久删除无法保证安全擦除所有副本。
- **待同步与草稿**。扩展在当前 Chrome 配置中保存连接、主题偏好、待同步正文和投递状态。会话存储可包含网址、标识符、查重结果、集合、标签、站标、右键结果和草稿，普通草稿恢复期限为 15 分钟。投递结清后移除队列项，受阻或未采纳的输入可能留存至你处理。断开配对会移除本地令牌，保留队列，本机服务上的授权需单独撤销。
- **扩展本地加密**。0.1.0 未对令牌和队列正文另行加密。0.1.1 及之后版本使用 AES-GCM 自动加密持久保存的连接信息（含令牌和标识）、队列正文和投递记录。不可导出的密钥保存在同一 Chrome 配置的 IndexedDB 中。操作号等存储键、同意记录、偏好和会话缓存不在此加密范围内。能在该配置中控制扩展的程序仍可能读取数据。密钥丢失后，加密内容可能无法恢复。
- **升级前请先处理待同步项，不要直接卸载**。在同一 Chrome 配置、同一扩展 ID 下从 0.1.0 升级后，同意后才转换已有明文记录。转换失败时停止处理、保留原记录。转换成功也不能保证擦除所有旧副本。手动加载版与商店版若扩展 ID 不同，连接和队列不会自动迁移。
- 停用前先取回需要保留的待同步输入。在主页面「设置 → 浏览器扩展」或「设置 → AI 与 MCP」撤销相应授权，并在 Chrome 移除扩展。移除扩展不会删除 Windows 资源库。完全清理时，请退出客户端，核对归属后分别处理库、缓存、快照、浏览器数据和备份副本。
- 本机 HTTP 通信不使用 TLS，导出的 ZIP 未加密。请保护设备、系统账户和备份，勿公开配对码、MCP 令牌或启动链接。

## 网络与第三方

输入网址和保存收藏不会自动向目标站点抓取图标。只有主动获取或更新站标时，本机服务才会为此访问外站。扩展（0.1.1 及之后版本）只允许为 HTTPS 网址发起取标；Windows 主页面、快捷窗和旧版扩展 0.1.0 仍可能使用 HTTP 取标。

新库默认以「仅直连」模式获取站标，旧库默认「跟随系统代理」，可在「设置 → 桌面与启动」切换。取标可能跟随重定向、按配置经系统代理或访问图标 CDN。对方可见连接来源和请求的资源。探测不附带原收藏的深层路径、查询、片段、Cookie、Referer 或授权材料。主动打开收藏会由浏览器访问完整网址。点击扩展内的「查看隐私政策」会在浏览器打开 GitHub 页面。浏览器、操作系统、AI 客户端、模型服务商和运行时各自的数据处理遵循其提供方的政策。

## 有限使用与联系

Foltide 对从 Google API 获取的信息的使用及向其他应用转移这些信息的行为，将遵守 [Chrome 网上应用店用户数据政策的有限使用要求](https://developer.chrome.com/docs/webstore/program-policies/limited-use)。

Foltide 仅将扩展处理的用户数据用于提供或改进上述面向用户的功能。这些功能与扩展的单一用途直接相关。我们不会出售用户数据，也不会在政策允许的范围之外转移用户数据。我们不会将用户数据用于广告、建立用户画像、信用评估、贷款或其他与扩展单一用途无关的目的。

政策更新将在本页公布。非敏感问题可通过 [GitHub Issues](https://github.com/wuyueea/foltide/issues) 联系维护者。Issues 公开可见，请勿附上个人网址、令牌、数据库、备份或原始日志。

## English

Applies to: Foltide Windows client, local host, web interface, companion Chrome extension, and optional local MCP server · Updated: 2026-12-31 · Maintained by wuyueea

This policy covers the Foltide Windows client, local host, web interface, companion Chrome extension, and optional local MCP server. Foltide saves, organizes, and retrieves pages you choose. No Foltide account is required.

### When data is used

- **First run.** Version 0.1.1 and later of the extension explain data use on first open, including after an upgrade from 0.1.0. Only after you select “Agree and continue” can the extension read page details, enable saving from the link menu, contact the local host, or process an existing queue. Choose “Not now” or close the popup to decide later. Version 0.1.0 has no such prompt.
- **Opening the extension.** On a supported regular webpage, opening the popup reads its URL and title. Once paired, opening the popup can send the full URL to the host on the same computer for duplicate and cached icon checks, even before you save. URLs may contain sensitive queries or fragments. Opening the popup can also retry queued submissions.
- **Saving or importing.** Saving or importing processes the URL, name, notes, source details, collections, tags, Inbox choice, and bookmark files you select. The link menu uses the link target and source page URL and title. The extension tries to show brief feedback on the original page using bundled code; scripts on that page may read status text such as a notice that a save was queued. The extension does not extract page text, read the browser history database, or run in Incognito mode.
- **Quick Collect.** By default, opening an empty Quick Collect window checks the clipboard for a URL. You can disable this in **Settings → Desktop & Startup**. Closing the window can keep its draft in process memory.
- **Local connection and extension status check.** The extension exchanges a one-time pairing code for client credentials and communicates only with the local host over HTTP at `127.0.0.1`. Newer builds that support one-click pairing also allow top-level loopback pages (`http://127.0.0.1/*`) to query minimal pairing status (consent state, whether it matches the current library, and pending queue count—never tokens, library IDs, URLs, or queue contents) so **Settings → Browser Extension** can guide setup. The extension does not use Chrome Sync. Foltide operates no cloud bookmark service, advertising, tracking, or data sales.
- **Local AI agent (MCP).** The local MCP server is off by default and listens only on `127.0.0.1` after you issue a token in **Settings → AI & MCP**. A client with a valid token can read library overviews, search results, and resource details (including full URLs, notes, and source details); with **Allow organize**, it can also save or organize resources after preview and confirmation. If your AI client uses an external or cloud model, content read from Foltide may be sent to that model provider by the client—review your AI client and model provider’s privacy terms before granting access.

### Storage, retention, and deletion

Library records, preferences, operation history, snapshots, client details, and credential digests stay on the device. Icons, browser sessions, and WebView2 caches may be stored outside the library. You can edit or delete records in the web interface.

The extension stores the local service address and token. Each pairing receives a client identifier (`clientId`) to distinguish connections, separate caches, and revoke access. The host also records the Chrome extension ID, token digest, authorization time, and last use to verify the origin and credentials and help you identify connections. The extension and host use a library identifier (`libraryId`) to verify the destination and an operation identifier (`op`) to check receipts and prevent duplicate writes on retry.

These identifiers are used only for local connections, authorization management, library verification, and confirmation of save results. They are not used for advertising or cross-site tracking. Foltide does not require your real name, email address, or phone number.

MCP client tokens are stored only as digests in `mcp-clients.json` inside the data folder; plaintext tokens are shown once at creation. Recent organization summaries are stored in `mcp-audit.json` (up to the 50 most recent entries), recording only entry ID, timestamp, client ID and name, permission scope, tool name, outcome, change counts, and snapshot ID—never tokens, URLs, notes, or tool arguments. Neither file is included in local snapshots or standalone ZIP backups.

Trashed records remain recoverable until purged. Purging removes an item from the library view and Trash. Local operation receipts can still contain its URL, title, notes, and source. Later snapshots and ZIP backups may include those receipts. Existing snapshots and exported copies also remain. Purging does not guarantee secure erasure.

The extension keeps connection details, theme preferences, queued submissions, and delivery state in the current Chrome profile. Session storage can contain URLs, identifiers, duplicate checks, collections, tags, icons, link menu results, and drafts. Ordinary drafts are recoverable for 15 minutes. Settled queue entries are removed. Blocked or unapplied input may remain until you resolve it. Disconnecting clears the local token and retains the queue. Revoke host access separately.

Extension 0.1.0 adds no separate encryption to stored tokens or queue contents. Version 0.1.1 and later automatically encrypt persistent connection details (including tokens and identifiers), queued submissions, and delivery records with AES-GCM, storing a non-extractable key in IndexedDB in the same Chrome profile. Storage keys such as operation IDs, the consent record, preferences, and session caches are outside this protection. Software controlling the extension in that profile may still read the data. If the key is lost, encrypted data may be unrecoverable.

**Resolve pending saves before upgrading. Keep the old extension installed until then.** When upgrading from 0.1.0 in the same Chrome profile with the same extension ID, conversion of existing plaintext records starts only after you agree. If conversion fails, processing stops and the original records remain. Successful conversion cannot guarantee erasure of all old copies. Connections and queues do not transfer automatically between unpacked and store installations with different extension IDs.

Retrieve pending input before removing the extension. Revoke access in **Settings → Browser Extension** or **Settings → AI & MCP** and remove the extension in Chrome. Removing the extension leaves the Windows library intact. For complete removal, exit the app and separately review and remove the correct library, caches, snapshots, browser data, and backup copies.

Local HTTP does not use TLS. Exported ZIP backups are unencrypted. Protect your device, account, and copies. Keep pairing codes, MCP tokens, and launch URLs private.

### Network and third parties

Typing or saving a URL does not automatically fetch an icon from its site. The local host contacts external sites for icons only when you request a fetch or update. Extension 0.1.1 and later allow these requests only for HTTPS URLs; the Windows web interface, Quick Collect window, and extension 0.1.0 can still fetch icons over HTTP.

New libraries default to **Direct only** for icon fetches, while existing libraries default to **System proxy**; you can change this in **Settings → Desktop & Startup**. Icon requests may follow redirects, use a system proxy when configured, or reach an icon CDN. Recipients can see the connection source and requested resource. Probes omit the saved deep path, query, fragment, cookies, referrer, and credentials. Opening a saved page navigates to its full URL. Selecting “View privacy policy” in the extension opens this GitHub page in your browser. Browser, OS, AI client, model provider, and runtime providers each have their own policies.

### Limited Use and contact

Foltide's use and transfer to other apps of information received from Google APIs will adhere to the [Chrome Web Store User Data Policy, including the Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use).

Foltide uses user data handled by the extension only to provide or improve the user-facing features described above. These features are directly related to the extension's single purpose. We do not sell user data. We transfer it only in circumstances permitted by the policy. We do not use it for advertising, profiling, creditworthiness assessments, lending, or any other purpose unrelated to the extension's single purpose.

Changes will be posted here. Contact the maintainer through [GitHub Issues](https://github.com/wuyueea/foltide/issues) for non-sensitive questions. Issues are public. Do not post personal URLs, tokens, databases, backups, or raw logs.
