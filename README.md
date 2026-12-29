# Foltide

Windows 上的本地优先网页收藏工具。把一个页面同时放进多个集合，写下用途和发现来源，以后按名称、网址、标签或备注搜索。无需注册账户。

[下载 v0.1.0](https://github.com/wuyueea/foltide/releases/tag/v0.1.0) · [接入 Chrome](#接入-chrome) · [隐私政策 / Privacy Policy](PRIVACY.md) · [反馈问题](https://github.com/wuyueea/foltide/issues)

![Foltide 资源库中按集合和标签整理的虚构旅行资料，右侧展示选中网页的详情](release/library.png)

*主页面截图使用虚构的示例网址。*

- **先收藏，稍后整理。** 从托盘打开快捷窗，按 Enter 收藏，Shift + Enter 同时放入收集箱。也可以在 Chrome 右键收藏链接。
- **从不同线索找回同一页。** 用 Ctrl + K 搜索，按集合或标签缩小范围。常用网页可以固定到首页。
- **自己掌握副本。** 支持导入书签、回收站、本地快照和导出 ZIP。只有主动获取或更新站标时，宿主才会为这个操作访问外部站点。

## 在 Windows 上运行

适用于 Windows 11 x64。便携包自带 .NET 10 运行时。快捷收藏还需要 [Microsoft Edge WebView2 Evergreen](https://developer.microsoft.com/microsoft-edge/webview2/)，缺少它时仍可使用托盘和主页面。Chrome 扩展可选。

1. 从 [GitHub Release](https://github.com/wuyueea/foltide/releases/tag/v0.1.0) 下载 `Foltide-v0.1.0-win-x64-portable.zip` 和 `SHA256SUMS.txt`。请用 Windows 便携包，源码压缩包需要自行构建。
2. 在下载目录打开 PowerShell 执行下方命令，逐字符核对对应文件的 SHA-256。校验值不一致时请勿运行。
3. 解压到一个新的、当前账户可写的专用文件夹，保持目录完整。阅读 [许可](LICENSE)、[第三方条款](THIRD_PARTY.md) 和包内 `runtime/LICENSE.txt`，确认同意适用的运行时条款。
4. **第一次启动前选择数据位置**。默认使用 `%LOCALAPPDATA%\foltide\data`，已有库可能直接打开。如果希望数据随程序携带，先在 `foltide.exe` 旁新建名为 `data` 的文件夹。已有库先做独立备份，空文件夹不会导入旧数据。
5. 双击 `foltide.exe`。默认浏览器打开本机资源库。点「收藏」，粘贴网址并确认。关掉浏览器后程序仍在托盘运行，右击托盘图标可打开快捷窗或退出。

```powershell
Get-FileHash .\Foltide-v0.1.0-win-x64-portable.zip -Algorithm SHA256
```

程序未签名，Windows SmartScreen 可能提示无法识别发布者。先确认下载来源、文件名和摘要。来源不明或系统策略禁止时请勿继续，不需要关闭系统防护。

显式传入 `--data-dir "绝对路径"` 时该路径优先。否则，程序旁已有 `data` 目录或无扩展名的 `portable` 文件时使用同级 `data`，其余情况使用默认位置。只指定一次路径不会改变以后双击时的选择。

在解压目录用 PowerShell 核对桌面客户端和本机宿主的版本。首发版应分别显示 `foltide 0.1.0` 和 `0.1.0.0`。

```powershell
.\foltide.exe --version | Out-Host
(Get-Item .\Foltide.Host.dll).VersionInfo.FileVersion
```

## 接入 Chrome

Chrome 网上应用店版尚未上架。当前可选择手动加载同版本的 Manifest V3 扩展。扩展依赖同一台电脑上运行的 Foltide，无需开放局域网端口。

1. 下载 `Foltide-Chrome-Extension-v0.1.0.zip`，按相同方法核对 SHA-256。解压到独立且长期保留的目录。
2. 在 Chrome 打开 `chrome://extensions/`，启用开发者模式，点「加载已解压的扩展程序」，选择直接含 `manifest.json` 的文件夹。
3. 在主页面「设置 → 浏览器扩展」复制本机服务地址，生成一次性配对码。打开普通 HTTP(S) 网页上的 Foltide 扩展，填入地址和配对码，5 分钟内点击「连接 Foltide」。
4. 再次打开弹窗即可查重、收藏。右击网页中的链接可直接放入收集箱。

宿主离线时扩展可暂存输入。恢复连接后打开弹窗可能自动重试。换库、断开配对或移除扩展前先检查「待同步」，取回需要的输入。重配后核对目标库和整份队列再确认同步。

## 备份、更新和隐私

在「设置 → 数据管理」创建独立 ZIP 备份，核对摘要并保存在程序和库之外。备份未加密。快照跟库保存在同一设备，无法防止整盘损坏。整库恢复会替换资源库和回收站。

更新前处理草稿和待同步项，备份后从托盘退出。解压新版到新目录，确认将打开原来的数据目录，再启动。使用同级 `data` 时，先在退出状态下完整复制该目录到新版旁。确认资源、标签和备份可用前请保留原件。启用了登录常驻的用户，移动程序前先关掉该选项。

请阅读[隐私政策](PRIVACY.md)，了解剪贴板预填、扩展本地凭据和队列、HTTP 回环通信与手动取标。公开反馈时不要附上真实网址、配对码、启动链接、数据库或原始日志。

## 从源码构建

已验证的工具链为 Windows x64、Node.js 26.7.0、pnpm 11.22.0 和 .NET 10 x64 SDK 10.0.405。将完整 SDK 安装或解压至 `%LOCALAPPDATA%\Foltide.Dev\tools\dotnet`，确保该目录直接包含 `dotnet.exe`。首次还原需要 npm 与 NuGet。浏览器和桌面测试需要 Chrome、WebView2 和可交互的 Windows 桌面。

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm restore:desktop
pnpm build
pnpm test
```

便携版组装会从开发 SDK 复制三套版本匹配的 .NET 10 运行时。始终用全新的独立输出目录。

```powershell
$out = Join-Path $env:TEMP ("Foltide-" + [guid]::NewGuid())
node tools/standalone.mjs --out "$out"
```

扩展源码在 [apps/browser-extension](apps/browser-extension)。发布压缩包只包含 `manifest.json`、`worker.js`、`popup.html`、`popup.js`、`popup.css`、`geist-latin-wght-normal.woff2`、`Geist-LICENSE.txt`、`Lucide-LICENSE.txt` 和 `icons/` 下 16、32、48、128 四档 PNG。

## 运行隔离开发库

```powershell
$id = [guid]::NewGuid().ToString()
pnpm library --create --isolate $id --headed
```

使用虚构样例。关闭专用浏览器，或在终端输入 `q` 并回车。重开同一库用 `pnpm library --open --isolate $id --headed`。

## 许可与反馈

Copyright (c) 2026 wuyueea · [GNU GPL v3 only](LICENSE) · [第三方声明](THIRD_PARTY.md)

本项目由个人维护，目前不接收 Pull Request。欢迎在 [Issues](https://github.com/wuyueea/foltide/issues) 提交脱敏后的复现步骤、客户端版本和系统版本。
