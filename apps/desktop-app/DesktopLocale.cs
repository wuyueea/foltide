using System.Globalization;

// Keep the pair with an outstanding result. Resolve only when rendering so
// a language change also updates errors and confirmations already on screen.
readonly record struct DesktopMessage(string Chinese,string English)
{
    public string In(string locale)=>locale=="zh-CN" ? Chinese : English;
    public string Text=>In(DesktopLocale.Current);
}

static class DesktopLocale
{
    public static string Resolve(string? preference)=>preference is "zh-CN" or "en" ? preference :
        CultureInfo.CurrentUICulture.Name.StartsWith("zh",StringComparison.OrdinalIgnoreCase) ? "zh-CN" : "en";

    // One desktop process owns one library and its UI language.
    public static string Current { get; private set; }=Resolve(null);
    public static void Apply(string? preference)=>Current=Resolve(preference);

    public static readonly DesktopMessage OpenLibrary=new("打开资源库","Open Library");
    public static readonly DesktopMessage OpenHome=new("打开首页","Open Home");
    public static readonly DesktopMessage QuickCollect=new("快捷收藏","Quick Collect");
    public static readonly DesktopMessage Settings=new("设置","Settings");
    public static readonly DesktopMessage Exit=new("退出 Foltide","Exit Foltide");
    public static readonly DesktopMessage PendingExit=new("还有待核对的收藏，退出 Foltide？","A save is unverified. Exit Foltide?");
    public static readonly DesktopMessage DiscardExit=new("放弃草稿并退出 Foltide？","Discard draft and exit Foltide?");
    public static readonly DesktopMessage ExitWarning=new("退出会丢失草稿和核对记录，不会撤销可能已完成的写入。","Exiting discards the draft and verification record. Any completed saves will remain.");
    public static readonly DesktopMessage Cancel=new("取消","Cancel");
    public static readonly DesktopMessage Discard=new("放弃并退出","Discard and exit");
    public static readonly DesktopMessage CloseDialog=new("关闭确认","Close confirmation");
    public static readonly DesktopMessage HotkeyTaken=new("快捷键可能已被占用。请更换组合，或从托盘打开快捷收藏。","This shortcut may be in use. Choose another or open Quick Collect from the tray.");
    public static readonly DesktopMessage LoginError=new("未能更改登录启动项，请检查当前用户权限。","Could not change startup settings. Check your Windows account permissions.");

    public static readonly DesktopMessage HostTimeout=new("本机服务未能及时退出，请稍候再重新打开 Foltide。","The local service did not stop in time. Wait a moment before reopening Foltide.");
    public static readonly DesktopMessage StopError=new("本机服务未能退出","The local service could not stop");
    public static readonly DesktopMessage StartError=new("无法启动本机服务。请检查程序文件、资源库占用与目录权限。","Could not start the local service. Check the program files and folder permissions, and make sure the library is not in use.");
    public static readonly DesktopMessage DesktopStartError=new("桌面程序启动失败","Could not start Foltide");
    public static readonly DesktopMessage RestartWarning=new("无法重启本机服务，请退出 Foltide 后重新打开。","Could not restart the local service. Exit Foltide and reopen it.");
    public static readonly DesktopMessage RestartError=new("本机服务重启失败","Could not restart the local service");
    public static readonly DesktopMessage HostExited=new("本机服务已退出，请退出 Foltide 后重新启动。","The local service has stopped. Exit Foltide and reopen it.");
    public static readonly DesktopMessage PreferencesError=new("无法同步桌面偏好，请检查本机服务。","Could not sync desktop settings. Check the local service.");
    public static readonly DesktopMessage LaunchError=new("无法生成重启链接","Could not create a restart link");
    public static readonly DesktopMessage BrowserError=new("无法打开浏览器，请检查默认浏览器和本机服务。","Could not open the browser. Check your default browser and the local service.");
    public static readonly DesktopMessage Restarting=new("正在重启本机服务，请稍后再退出。","The local service is restarting. Wait before exiting.");
    public static readonly DesktopMessage Busy=new("正在处理快捷窗操作，请稍后再退出。","Quick Collect is busy. Wait before exiting.");
    public static readonly DesktopMessage CommandError=new("无法执行桌面命令","Could not run the desktop command");
    public static readonly DesktopMessage StopTimeout=new("本机服务未能退出。","The local service could not stop.");
    public static readonly DesktopMessage MissingRuntime=new("快捷收藏需要 Microsoft Edge WebView2 运行时。请安装 Evergreen 运行时并重新启动 Foltide。","Quick Collect requires Microsoft Edge WebView2. Install the Evergreen Runtime and restart Foltide.");
    public static readonly DesktopMessage LoadError=new("无法加载快捷收藏。请检查 quick 目录、WebView2 运行时和缓存目录权限，然后重启 Foltide。","Could not load Quick Collect. Check the quick folder, WebView2 Runtime and cache folder permissions, then restart Foltide.");
    public static readonly DesktopMessage ClipboardError=new("剪贴板暂时不可用，请手动输入网址。","Clipboard unavailable. Type the URL instead.");

    public static readonly DesktopMessage Pending=new("写入结果待核对","Save needs verification");
    public static readonly DesktopMessage Disconnected=new("本机服务未连接，已保留草稿。","Local service offline. Your draft was kept.");
    public static readonly DesktopMessage UnknownLibrary=new("无法确认原资源库，已保留草稿。","Could not verify the original library. Your draft was kept.");
    public static readonly DesktopMessage InvalidUrl=new("请检查网址，已保留草稿。","Check the URL. Your draft was kept.");
    public static readonly DesktopMessage Existing=new("已收藏，可追加归属。","Already saved. Add tags or include it in Collections or Inbox.");
    public static readonly DesktopMessage ReceiptMismatch=new("回执与原操作不符，请核对结果。","The receipt does not match this save. Check the result.");
    public static readonly DesktopMessage InTrash=new("该资源已在回收站。","This resource is in Trash.");
    public static readonly DesktopMessage Retained=new("已收藏，原正文未改动，本次输入已保留。","Already saved. Original content unchanged. Your input was kept.");
    public static readonly DesktopMessage AlreadySaved=new("已收藏","Already saved");
    public static readonly DesktopMessage Saved=new("收藏成功","Saved");
    public static readonly DesktopMessage MissingKept=new("未找到写入回执，已保留草稿。","No save receipt found. Your draft was kept.");
    public static readonly DesktopMessage Missing=new("未找到写入回执。","No save receipt found.");
    public static readonly DesktopMessage Conflict=new("原目标已变化，请检查网址和归属。已保留草稿。","The target changed. Check the URL and selections. Your draft was kept.");
    public static readonly DesktopMessage SaveFailed=new("保存失败，请检查输入。已保留草稿。","Save failed. Check your input. Your draft was kept.");
    public static readonly DesktopMessage LibraryChanged=new("资源库已更换，请核对原归属。","Library changed. Check your selections.");
    public static readonly DesktopMessage ResourceChanged=new("原收藏已变化，请核对目标。","The saved resource changed. Check the target.");
    public static readonly DesktopMessage Offline=new("本机服务未连接，草稿仅保留在此窗口。","Local service offline. Your draft is only available in this window.");
    public static readonly DesktopMessage IconError=new("获取失败，已保留原图标。","Could not fetch the icon. The original was kept.");
    public static readonly DesktopMessage AmbiguousCollection=new("找到多个同名集合，请从列表中选择。","Multiple collections match. Choose one from the list.");
    public static readonly DesktopMessage InvalidCollection=new("请换用 40 字以内的非系统集合名。","Use a non-reserved collection name of up to 40 characters.");
    public static readonly DesktopMessage TagTooLong=new("每个标签最多 40 个字。","Tags can have up to 40 characters.");
    public static readonly DesktopMessage InvalidSource=new("请检查来源网址，已保留草稿。","Check the source URL. Your draft was kept.");
    public static readonly DesktopMessage PreviousSaved=new("上一条已收藏，当前草稿已保留。","Previous resource saved. Current draft kept.");
    public static readonly DesktopMessage PreviousDeleted=new("上一条在回收站，当前草稿已保留。","Previous resource in Trash. Current draft kept.");
    public static readonly DesktopMessage PreviousMissing=new("上一条未找到写入回执，当前草稿已保留。","No receipt for the previous save. Current draft kept.");
    public static readonly DesktopMessage NoPreviousReceipt=new("上一条未找到写入回执。","No receipt for the previous save.");
    public static readonly DesktopMessage UnavailableGroup=new("不可用集合","Collection unavailable");
    public static readonly DesktopMessage UnavailableTag=new("不可用标签","Tag unavailable");
}
