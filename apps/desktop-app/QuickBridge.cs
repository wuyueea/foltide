using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Web.WebView2.Core;

sealed partial class QuickWindow
{
    const string Origin="https://quick.foltide.local/";
    const string Page=Origin+"index.html";
    static readonly JsonSerializerOptions Json=new(JsonSerializerDefaults.Web) {
        PropertyNameCaseInsensitive=false,UnmappedMemberHandling=JsonUnmappedMemberHandling.Disallow
    };
    internal static bool AllowNavigation(string uri)=>uri==Page;
    internal static bool AllowResource(string uri)=>uri.StartsWith(Origin,StringComparison.Ordinal) ||
        uri.StartsWith("data:image/png;base64,",StringComparison.Ordinal) ||
        uri.StartsWith("data:image/svg+xml,",StringComparison.Ordinal);

    void Configure(CoreWebView2 core,string folder)
    {
        var settings=core.Settings;
        settings.AreDevToolsEnabled=false;
        settings.AreDefaultContextMenusEnabled=false;
        settings.IsZoomControlEnabled=false;
        settings.IsStatusBarEnabled=false;
        settings.AreBrowserAcceleratorKeysEnabled=false;
        settings.IsGeneralAutofillEnabled=false;
        settings.IsPasswordAutosaveEnabled=false;
        settings.IsSwipeNavigationEnabled=false;
        settings.IsPinchZoomEnabled=false;
        settings.AreHostObjectsAllowed=false;
        settings.AreDefaultScriptDialogsEnabled=false;
        core.SetVirtualHostNameToFolderMapping("quick.foltide.local",folder,CoreWebView2HostResourceAccessKind.Deny);
        core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All,CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested+=static (sender,e)=>{
            if (!AllowResource(e.Request.Uri))
                e.Response=((CoreWebView2)sender!).Environment.CreateWebResourceResponse(null,403,"Forbidden","");
        };
        core.NavigationStarting+=(_,e)=>e.Cancel=!AllowNavigation(e.Uri);
        core.FrameNavigationStarting+=(_,e)=>e.Cancel=true;
        core.NewWindowRequested+=(_,e)=>e.Handled=true;
        core.PermissionRequested+=(_,e)=>e.State=CoreWebView2PermissionState.Deny;
        core.DownloadStarting+=(_,e)=>e.Cancel=true;
        core.NavigationCompleted+=(_,e)=>{
            if (!e.IsSuccess) ready.TrySetException(new IOException());
        };
        core.WebMessageReceived+=Receive;
        core.Navigate(Page);
    }

    // Page input is never deserialized as a desktop Command. In particular, no
    // launch URLs, process controls, file names or receipt data cross this bridge.
    sealed record Intent(string Type,string? Field=null,string? Value=null,bool Shift=false,
        int Seq=0,int Height=0,int Id=0,JsonElement Ui=default,string? Focus=null);

    void Receive(object? sender,CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (IsDisposed || !AllowNavigation(args.Source) || !AllowNavigation(view.CoreWebView2.Source)) return;
        Intent? input;
        try { input=JsonSerializer.Deserialize<Intent>(args.WebMessageAsJson,Json); }
        catch (JsonException) { return; }
        if (input==null) return;
        switch (input.Type)
        {
            case "ready":
                ready.TrySetResult();
                Push(Visible?"url":null);
                return;
            case "report" when !integrate && input.Id==controlId && input.Ui.ValueKind==JsonValueKind.Object:
                report?.TrySetResult(input);
                return;
            case "resize" when input.Height is >=180 and <=100000:
                ResizeContent(input.Height);
                return;
            case "cancel-clear" when confirming: CancelClear(); return;
            case "clear" when confirming: ClearDraft(); return;
        }
        if (input.Type is "edit" or "submit")
        {
            if (input.Seq<=seq) { Push(); return; }
            // Acknowledge rejected edits too. Otherwise they remain optimistic
            // in the page and can be shown over a later clear or receipt.
            seq=input.Seq;
            if (confirming || writing || integrate && !Visible) { Push(); return; }
            if (input.Type=="submit")
            {
                if (Busy || fetching) Push();
                else _=Begin(()=>Submit(input.Shift));
            }
            else
            {
                if (input.Field!=null && input.Value!=null) Edit(input.Field,input.Value);
                Push();
            }
            return;
        }
        if (confirming || integrate && !Visible) return;
        if (input.Type=="hide") { Dismiss(); return; }
        if (input.Type=="drag") { BeginInvoke(Drag); return; }
        if (writing) return;
        switch (input.Type)
        {
            case "ask-clear": AskClear(); break;
            case "open-library": OpenTarget(); break;
            case "inbox" when !OriginalInbox && !Pending:
                inbox=!inbox; Edited(); Push();
                break;
            case "icon" when integrate && IconEnabled: _=FetchIcon(); break;
            case "expand" when input.Field!=null: _=Begin(()=>Expand(input.Field)); break;
            case "pick" when expanded=="collections" && input.Value!=null: PickGroup(input.Value); break;
            case "accept" when expanded=="tags" && input.Value!=null:
                AcceptTags(input.Value); Push("tags");
                break;
            case "toggle" when input.Field is "collection" or "tag" && input.Value!=null:
                Toggle(input.Field=="collection",input.Value);
                break;
            case "remove" when input.Field is "collection" or "tag" && input.Value!=null:
                bool group=input.Field=="collection";
                (group?newGroups:newTags).Remove(input.Value);
                Edited(); Push(group?"filter":"tags");
                break;
        }
    }

    void Post(object payload)
    {
        if (!IsDisposed && !view.IsDisposed && ready.Task.IsCompletedSuccessfully && AllowNavigation(view.CoreWebView2.Source))
            view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(payload,Json));
    }

    void Push(string? focus=null)
    {
        if (IsDisposed || !ready.Task.IsCompletedSuccessfully) return;
        var state=new {
            seq,url,title,note,sourceName,sourceUrl,filter,tagInput,expanded,theme,mode,message=MessageText,
            locale=DesktopLocale.Current,site=Letter,siteColor=SiteColor,image,
            iconError=iconError?.Text ?? "",urlError=urlError?.Text ?? "",sourceError=sourceError?.Text ?? "",
            filterError=filterError?.Text ?? "",tagError=tagError?.Text ?? "",
            iconState=fetching?"fetching":iconError!=null?"retry":iconUpdated?"updated":"idle",
            ReadOnlyTitle,maxHeight,Visible,Draft,pending=ShowPending,pendingUrl=ShowPending?session.Pending?.Url:null,
            writing,confirming,inbox,OriginalInbox,Existing,Occupied,ShowBody,openLibrary=CanOpen,
            IconEnabled,SaveEnabled,compact=maxHeight<=430,checkingResult,
            collections=Groups,tags=AvailableTags,selectedGroups,selectedTags,
            originalGroups=Existing?lookup!.Groups:[],originalTags=Existing?lookup!.Tags:[],
            newGroups,newTags,collectionNames=GroupNames,TagNames
        };
        Post(new {type="state",state,focus});
    }
}
