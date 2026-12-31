# Foltide · 第三方组件与许可 / Third-party notices

Copyright (c) 2026 wuyueea. Foltide 自有代码采用 [GPL-3.0-only](LICENSE)，不提供担保。第三方代码、字体、图标及独立运行时保留各自的许可。以下包内路径相对于解压目录。

Foltide's own code is licensed under GPL version 3 only, without warranty. Third-party components retain their own terms. Package paths below are relative to the extracted folder.

## Windows 运行时 / Windows runtime

使用或再分发包内微软运行时组件前，必须同意对相应组件适用的下列许可条款。不同意时请勿使用或再分发这些组件。这些要求仅适用于对应的第三方组件。

Use or redistribution of the bundled Microsoft runtime components requires agreement to the applicable terms below. If you do not agree, do not use or redistribute those components. These terms apply only to their respective components.

- .NET 10 for Windows x64 includes Microsoft.NETCore.App, Microsoft.AspNetCore.App and Microsoft.WindowsDesktop.App. See `runtime/LICENSE.txt`, `runtime/ThirdPartyNotices.txt`, the [Windows component list](https://github.com/dotnet/core/blob/main/license-information-windows.md), the [.NET MIT license](https://github.com/dotnet/runtime/blob/main/LICENSE.TXT) and the [Microsoft .NET Library terms](https://dotnet.microsoft.com/en-us/dotnet_library_license.htm).
- D3DCompiler_47_cor3.dll is covered by the [Windows SDK terms](https://learn.microsoft.com/en-us/legal/windows-sdk/license).
- WebView2 SDK 1.0.4443.33 includes the loader and managed assemblies. See `licenses/WebView2-LICENSE.txt` and `licenses/WebView2-NOTICE.txt`. The Evergreen runtime is installed separately.

## 数据库 / Database

- Microsoft.Data.Sqlite and Microsoft.Data.Sqlite.Core 10.0.16 © Microsoft Corporation. [MIT](licenses/Microsoft.Data.Sqlite.MIT.txt) · [Source](https://github.com/dotnet/dotnet/tree/70751fcf866e05a69b085a8d9e233b5da81aef80)
- SQLitePCLRaw.bundle_e_sqlite3, SQLitePCLRaw.core, SQLitePCLRaw.provider.e_sqlite3 and SQLitePCLRaw.lib.e_sqlite3 2.1.14. Copyright 2014-2024 SourceGear, LLC. [Apache License 2.0](licenses/Apache-2.0.txt) · [Source](https://github.com/ericsink/SQLitePCL.raw)
- [SQLite](https://www.sqlite.org/copyright.html) is in the public domain.

## 界面 / Interface

- Web and quick-window dependency notices, including React, Base UI, Sonner, dnd kit, react-resizable-panels, and AutoAnimate, are generated in `web/.vite/license.md` and `quick/.vite/license.md`.
- Tailwind CSS 4.3.5 (MIT) provides base styles. Its license is in `licenses/Tailwind-LICENSE.txt`.
- Geist (SIL OFL 1.1), Lucide (ISC and MIT) and Tabler Icons (MIT) notices are in `licenses/Geist-LICENSE.txt`, `licenses/Lucide-LICENSE.txt` and `licenses/tabler-license.txt`. The source tree keeps all static third-party notices in `licenses/`.
- [Foltide source and build instructions](https://github.com/wuyueea/foltide) include the build tools, dependency lockfiles and source for the desktop app, local host, web interface and extension.
