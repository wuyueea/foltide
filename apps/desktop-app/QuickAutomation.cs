using System.Text.Json;
using Microsoft.Web.WebView2.Core;

// Only available with redirected stdio and OS integration disabled.
sealed partial class QuickWindow
{
    TaskCompletionSource? releaseIcon;
    Task iconOperation=Task.CompletedTask;
    TaskCompletionSource<Intent>? report;
    int controlId;

    void Fill(Command command)
    {
        if (command.Url!=null) Edit("url",command.Url);
        if (command.Title!=null) Edit("title",command.Title);
        if (command.Note!=null) Edit("note",command.Note);
        if (command.SourceName!=null) Edit("sourceName",command.SourceName);
        if (command.SourceUrl!=null) Edit("sourceUrl",command.SourceUrl);
        if (command.Inbox is bool value) inbox=value && !OriginalInbox;
        if (command.CollectionIds!=null)
        {
            selectedGroups.Clear();
            foreach (string id in command.CollectionIds)
                if (!OriginalGroup(id)) selectedGroups[id]=Groups.FirstOrDefault(x=>x.Id==id)?.Name ?? DesktopLocale.UnavailableGroup.Text;
        }
        if (command.NewCollections!=null) {newGroups.Clear();newGroups.AddRange(command.NewCollections);}
        if (command.Tags!=null)
        {
            selectedTags.Clear(); newTags.Clear();
            AcceptTags(command.Tags);
        }
        if (command.TagIds!=null)
        {
            selectedTags.Clear();
            foreach (string id in command.TagIds)
                if (!OriginalTag(id)) selectedTags[id]=AvailableTags.FirstOrDefault(x=>x.Id==id)?.Name ?? DesktopLocale.UnavailableTag.Text;
        }
        if (command.Field=="filter") Edit("filter",command.Value ?? "");
        if (command.Field=="tagInput") Edit("tagInput",command.Value ?? "");
        if (HasSelection) boundLibrary??=catalog?.LibraryId;
        Push();
    }

    async Task<Intent> ControlPage(object command)
    {
        report=new(TaskCreationOptions.RunContinuationsAsynchronously);
        Post(new {type="control",id=++controlId,command});
        return await report.Task.WaitAsync(TimeSpan.FromSeconds(10));
    }

    async Task<object> CaptureWindow(bool tray)
    {
        using var bytes=new MemoryStream();
        if (tray)
        {
            using var shot=TrayMenu.Capture(theme);
            shot.Save(bytes,System.Drawing.Imaging.ImageFormat.Png);
        }
        else
        {
            await Task.Delay(200);
            await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,bytes);
        }
        return new {png=bytes.ToArray()};
    }

    public async Task<object> ControlCommand(Command command)
    {
        if (integrate) throw new InvalidOperationException();
        await Prewarm();
        if (unavailable!=null) return new {error=unavailable.Value.Text};
        if (command.Type!="inspect") result=null;
        if (confirming && command.Type is not ("inspect" or "capture" or "cancel-clear" or "key" or "hide" or "theme" or "limits"))
            throw new InvalidOperationException();
        switch (command.Type)
        {
            case "limits":
                widthLimit=int.TryParse(command.Field,out int w)?Math.Max(300,w):0;
                heightLimit=int.TryParse(command.Value,out int h)?Math.Max(260,h):0;
                Arrange(center:true);
                Push();
                break;
            case "theme" when command.Value is "light" or "dark":
                Apply((await host.Preferences()) with {Theme=command.Value});
                break;
            case "capture": return await CaptureWindow(command.Action=="tray");
            case "icon" when command.Action=="release":
                releaseIcon!.SetResult();
                await iconOperation;
                releaseIcon=null;
                break;
            case "icon":
                // Always use the supplied offline response, never request a site in the harness.
                if (command.Action=="hold") releaseIcon=new();
                iconOperation=FetchIcon(async (address,_)=>{
                    if (releaseIcon!=null) await releaseIcon.Task;
                    return new IconResult(address,command.Value ?? throw new IOException(),"fixture");
                });
                if (releaseIcon==null) await iconOperation;
                break;
            case "wheel":
                await ControlPage(new {type="wheel",command.Value});
                break;
            case "show": await Begin(Reveal); break;
            case "hide": Dismiss(); break;
            case "open-library": OpenTarget(); break;
            case "clear": ClearDraft(); break;
            case "ask-clear": AskClear(); break;
            case "cancel-clear": CancelClear(); break;
            case "retry" when !Pending:
            case "check" when Pending: await Begin(()=>Submit(false)); break;
            case "retry": case "check": break;
            case "expand": await Begin(()=>Expand(command.Field ?? "collections")); break;
            case "toggle": Toggle(command.Field=="collection",command.Value!); break;
            case "inspect": break;
            case "fill": case "key":
                if (!confirming) Fill(command);
                if (command.Type=="fill" && command.Url!=null) await RefreshCatalog();
                if (command.Type=="fill" && command.Focus==null) break;
                await ControlPage(new {type=command.Type=="key"?"key":"focus",
                    command.Focus,command.Key,command.Composing,command.Repeat});
                await operation;
                break;
            default: throw new ArgumentException();
        }

        // A layout message can resize the native client before the renderer
        // has received its new viewport. Read back the actual settled DOM.
        Intent snapshot;
        for (int i=0;;i++)
        {
            snapshot=await ControlPage(new {type="inspect"});
            var dom=snapshot.Ui;
            bool matches=Math.Abs(dom.GetProperty("width").GetInt32()-Width*96d/DeviceDpi)<1 &&
                Math.Abs(dom.GetProperty("height").GetInt32()-Height*96d/DeviceDpi)<1;
            if (i>=30 || matches && (image==null || dom.GetProperty("imageNaturalWidth").GetInt32()>0)) break;
            await Task.Delay(10);
        }
        var ui=snapshot.Ui.EnumerateObject().ToDictionary(p=>p.Name,p=>(object)p.Value);
        ui["dpi"]=DeviceDpi;
        ui["udf"]=view.CoreWebView2.Environment.UserDataFolder;
        ui["source"]=view.CoreWebView2.Source;
        return new {ui,locale=DesktopLocale.Current,Visible,Draft,url,title,note,inbox=inbox || OriginalInbox,sourceName,sourceUrl,
            collections=Groups,collectionIds=selectedGroups.Keys,collectionNames=GroupNames,
            tagIds=selectedTags.Keys,TagNames,Pending,pendingUrl=session.Pending?.Url,
            snapshot.Focus,expanded,site=Letter,SiteColor,ReadOnlyTitle,fieldHeight=ui["fieldHeight"],
            result,message=MessageText,confirming};
    }
}
