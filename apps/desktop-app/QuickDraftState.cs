using System.Text;
using System.Text.RegularExpressions;

// The native side owns the draft, identity bindings, operation and receipt.
// The renderer only receives a projection and sends individual edit intents.
sealed partial class QuickWindow
{
    readonly HostClient host;
    readonly QuickSession session;
    readonly bool integrate;
    readonly System.Windows.Forms.Timer delay=new() {Interval=250},successTimer=new() {Interval=1200};
    string url="",title="",note="",sourceName="",sourceUrl="",filter="",tagInput="";
    string urlError="",sourceError="",filterError="",tagError="",iconError="";
    string mode="",notice="",expanded="",theme="";
    bool checkingResult,iconUpdated,writing,confirming,clipboardEnabled,fetching,inbox;
    int generation,request,seq;
    Task operation=Task.CompletedTask;
    Receipt? result;
    SavedItem? savedItem;
    LibraryStatus? catalog;
    LookupResult? lookup;
    string? boundLibrary,expected,image;
    readonly Dictionary<string,string> selectedGroups=[],selectedTags=[];
    readonly List<string> newGroups=[],newTags=[];
    Collection[] Groups=>catalog?.Collections ?? [];
    Tag[] AvailableTags=>catalog?.Tags ?? [];
    bool Existing=>lookup?.State=="active";
    bool OriginalInbox=>Existing && lookup!.Inbox;
    bool OriginalGroup(string id)=>Existing && lookup!.Groups.Contains(id);
    bool OriginalTag(string id)=>Existing && lookup!.Tags.Contains(id);
    bool HasSelection=>newGroups.Count+newTags.Count+selectedGroups.Count+selectedTags.Count>0;

    bool ShowPending=>Pending && (!writing || checkingResult);
    bool Occupied=>!ShowPending && (mode=="deleted" || lookup?.State=="deleted");
    bool IconBlocked=>Occupied || lookup?.State!="none";
    bool IconEnabled=>ValidAddress && !fetching && catalog!=null && !Pending && !writing && !IconBlocked;
    string? InvalidChoice=>filterError!=""?"filter":tagError!=""?"tags":null;
    bool SaveEnabled=>!writing && !fetching && (Pending || InvalidChoice==null &&
        (mode=="failed" || lookup?.State!="deleted" && (!Existing || HasSelection || inbox || tagInput!="" || BodyEdited)));
    bool CanOpen=>MessageText!="" && (ShowPending || mode is "saved" or "retained" or "deleted" ||
        mode!="checked" && (lookup?.State=="deleted" || Existing));
    string Address=>url.Trim();
    bool ValidAddress=>Address.Length<=2048 && ResourceAddress.Parse(Address)!=null;
    bool BodyEdited=>title.Length+note.Length+sourceName.Length+sourceUrl.Length>0;
    bool ShowBody=>!Existing || BodyEdited;
    public bool Pending=>session.Pending!=null;
    public bool Busy=>!operation.IsCompleted || writing;
    public bool Draft=>url.Length>0 || BodyEdited || filter.Length>0 || tagInput.Length>0 || HasSelection || inbox;
    public event Action<string?,bool>? OpenLibrary;

    string Letter
    {
        get
        {
            string name=Clean(title);
            if (name=="" && Existing) name=lookup!.Item!.Title;
            if (name=="" && ValidAddress) name=new Uri(Address).IdnHost;
            return name=="" ? "" : name.EnumerateRunes().First().ToString().ToUpperInvariant();
        }
    }
    // Match displayRow's Unified_Ideograph subset without changing the stored title or the editable URL.
    static string DisplayTitle(SavedItem item)
    {
        if (!item.Title.Contains('%') || item.Versions?.GetValueOrDefault("title")!=1 ||
            item.Versions.GetValueOrDefault("url")!=1 || ResourceAddress.Parse(item.Url)?.Title!=item.Title)
            return item.Title;
        return Regex.Replace(item.Title,@"%(?:e[3-9f]|f0%[ab][0-9a-f])(?:%[89ab][0-9a-f]){2}",match=>{
            var text=Uri.UnescapeDataString(match.Value);
            return char.ConvertToUtf32(text,0) is
                >=0x3400 and <=0x4dbf or >=0x4e00 and <=0x9fff or
                0xfa0e or 0xfa0f or 0xfa11 or 0xfa13 or 0xfa14 or 0xfa1f or 0xfa21 or
                0xfa23 or 0xfa24 or 0xfa27 or 0xfa28 or 0xfa29 or
                >=0x20000 and <=0x2a6df or >=0x2a700 and <=0x2b81d or >=0x2b820 and <=0x2cead or
                >=0x2ceb0 and <=0x2ebe0 or >=0x2ebf0 and <=0x2ee5d or >=0x30000 and <=0x3134a or
                >=0x31350 and <=0x33479 ? text : match.Value;
        },RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }
    string? ReadOnlyTitle=>Existing && !ShowBody ? DisplayTitle(lookup!.Item!) : null;
    string MessageText=>ShowPending ? "写入结果待核对 · "+session.Pending!.Url :
        filterError!="" ? filterError : tagError!="" ? tagError :
        mode=="saved" && savedItem!=null ? notice+" · "+DisplayTitle(savedItem) :
        notice!="" ? notice : lookup?.State=="deleted" ? "该资源已在回收站。" :
        Existing ? "已收藏，可追加归属。" : "";

    // Match the browser's URL.origin for color only. Never rewrite the URL.
    int SiteColor
    {
        get
        {
            if (!ValidAddress) return 0;
            var uri=new Uri(Address);
            string host=uri.HostNameType==UriHostNameType.Dns ? uri.IdnHost : uri.Host;
            string origin=uri.Scheme+"://"+host+(uri.IsDefaultPort?"":":"+uri.Port);
            uint hash=0;
            foreach (var c in origin) hash=unchecked(hash*31+c);
            return (int)(hash%6);
        }
    }
    void Edit(string field,string value)
    {
        switch (field)
        {
            case "url":
                if (url==value) return;
                if (urlError!="") SetMessage("","");
                url=value;
                urlError="";
                generation++; request++;
                fetching=false;
                ResetIconState();
                lookup=null;
                expected=null;
                if (!HasSelection) boundLibrary=null;
                image=null;
                delay.Stop();
                if (!Pending && ValidAddress) delay.Start();
                break;
            case "title": title=value; break;
            case "sourceName": sourceName=value; break;
            case "sourceUrl":
                if (sourceError!="") SetMessage("","");
                sourceError="";
                sourceUrl=value;
                break;
            case "note": note=value; break;
            case "filter": filter=value; filterError=""; break;
            case "tagInput": tagInput=value; tagError=""; break;
            default: return;
        }
        Edited();
    }
    void Edited()
    {
        savedItem=null;
        if (!Pending && mode!="failed") SetMessage("","");
        if (!HasSelection && expected==null) boundLibrary=null;
        if (HasSelection) boundLibrary??=catalog?.LibraryId;
    }
    void SetMessage(string state,string value)
    {
        mode=state;
        notice=value;
    }

    void ClearDraft()
    {
        confirming=fetching=inbox=false;
        ResetIconState();
        delay.Stop();
        request++;
        generation++;
        url=title=note=sourceName=sourceUrl=filter=tagInput=expanded="";
        urlError=sourceError=filterError=tagError="";
        selectedGroups.Clear(); selectedTags.Clear(); newGroups.Clear(); newTags.Clear();
        lookup=null;
        savedItem=null;
        image=expected=boundLibrary=null;
        session.Clear();
        SetMessage(Pending?"unknown":"","");
        Push("url");
    }

    async Task Expand(string field)
    {
        if (writing || confirming || field is not ("collections" or "tags" or "note" or "source")) return;
        expanded=expanded==field?"":field;
        Push(expanded=="" ? "row-"+field : field switch {
            "collections"=>"filter","tags"=>"tags","note"=>"note",_=>"sourceName"});
        if (expanded is "collections" or "tags") await RefreshCatalog();
    }

    static bool ServiceError(Exception e)=>e is HttpRequestException or IOException or InvalidDataException or
        OperationCanceledException or System.Text.Json.JsonException or ObjectDisposedException;
    async Task RefreshCatalog()
    {
        delay.Stop();
        int version=++request;
        var address=Address;
        try
        {
            var status=await host.Status();
            if (IsDisposed || version!=request) return;
            if (boundLibrary!=null && boundLibrary!=status.LibraryId)
            {
                SetMessage("failed","资源库已更换，请核对原归属。");
                return;
            }
            catalog=status;
            foreach (var group in Groups) if (selectedGroups.ContainsKey(group.Id)) selectedGroups[group.Id]=group.Name;
            foreach (var tag in AvailableTags) if (selectedTags.ContainsKey(tag.Id)) selectedTags[tag.Id]=tag.Name;
            if (!ValidAddress || Pending) return;
            var found=await host.Lookup(address,status.LibraryId);
            if (IsDisposed || version!=request || address!=Address) return;
            if (expected!=null && expected!=found.Item?.Id)
            {
                SetMessage("failed","原收藏已变化，请核对目标。");
                return;
            }
            lookup=found;
            if (Existing)
            {
                expected=lookup.Item!.Id;
                boundLibrary=status.LibraryId;
                foreach (var id in lookup.Groups) selectedGroups.Remove(id);
                foreach (var id in lookup.Tags) selectedTags.Remove(id);
                if (lookup.Inbox) inbox=false;
                if (!ShowBody && expanded is "note" or "source") expanded="";
            }
            if (image==null && found.Icon!=null) SetImage(found.Icon);
        }
        catch (Exception e) when (ServiceError(e))
        {
            if (version==request && !Pending) SetMessage("offline","本机服务未连接，草稿仅保留在此窗口。");
        }
        finally
        {
            if (version==request && !IsDisposed)
            {
                Push();
            }
        }
    }

    bool SetImage(string data)
    {
        const string prefix="data:image/png;base64,";
        if (!data.StartsWith(prefix,StringComparison.Ordinal)) return false;
        try
        {
            using var stream=new MemoryStream(Convert.FromBase64String(data[prefix.Length..]));
            using var decoded=new Bitmap(stream);
            if (decoded.RawFormat.Guid!=System.Drawing.Imaging.ImageFormat.Png.Guid) return false;
            image=data;
            return true;
        }
        catch (Exception e) when (e is ArgumentException or FormatException or OutOfMemoryException) { return false; }
    }

    void ResetIconState()
    {
        successTimer.Stop();
        iconUpdated=false;
        iconError="";
    }

    async Task FetchIcon(Func<string,string,Task<IconResult>>? offline=null)
    {
        if (confirming || writing || fetching || Pending || IconBlocked || !ValidAddress || catalog==null) return;
        int version=generation;
        string address=Address,library=catalog.LibraryId;
        ResetIconState();
        fetching=true;
        Push();
        try
        {
            var reply=await (offline==null ? host.FetchIcon(address,library) : offline(address,library));
            if (version!=generation || IsDisposed || catalog?.LibraryId!=library || IconBlocked) return;
            if (reply.Url!=address || reply.Ticket==null) throw new InvalidDataException();
            var confirmed=offline==null ? await host.ConfirmIcon(address,reply.Ticket,library) : reply;
            if (version!=generation || IsDisposed || catalog?.LibraryId!=library || IconBlocked) return;
            if (confirmed.Url!=address || string.IsNullOrEmpty(confirmed.DataUrl) || !SetImage(confirmed.DataUrl))
                throw new InvalidDataException();
            iconUpdated=true;
            successTimer.Start();
        }
        catch (Exception e) when (ServiceError(e))
        {
            if (version==generation && !IsDisposed && !IconBlocked)
            {
                iconError="获取失败，已保留原图标。";
            }
        }
        finally
        {
            if (version==generation && !IsDisposed) { fetching=false; Push(); }
        }
    }

    static string Clean(string value)=>value.Replace("\u200b","").Trim();
    static string Key(string value)=>Clean(value).Normalize(NormalizationForm.FormKC).ToLowerInvariant();
    static string[] Split(string value)=>value.Split([',','，',';','；','、','\n','\r','\t'])
        .Select(name=>Clean(name).TrimStart('#','＃',' ','\t').Trim()).Where(name=>name.Length!=0).ToArray();
    string[] GroupNames=>Groups.Where(g=>OriginalGroup(g.Id)).Select(g=>g.Name).Concat(selectedGroups.Values).Concat(newGroups).ToArray();
    string[] TagNames=>AvailableTags.Where(t=>OriginalTag(t.Id)).Select(t=>t.Name).Concat(selectedTags.Values).Concat(newTags).ToArray();

    void Toggle(bool group,string id)
    {
        if (group ? OriginalGroup(id) : OriginalTag(id)) return;
        var map=group?selectedGroups:selectedTags;
        var name=group?Groups.FirstOrDefault(x=>x.Id==id)?.Name:AvailableTags.FirstOrDefault(x=>x.Id==id)?.Name;
        if (!map.Remove(id) && name!=null) map[id]=name;
        Edited();
        Push(group?"filter":"tags");
    }

    void PickGroup(string value)
    {
        string name=Clean(value);
        if (name=="") return;
        if (name.EnumerateRunes().Count()>40 || name is "全部资源" or "已固定" or "收集箱" or "最近收藏" or "回收站")
        {
            filterError="请换用 40 字以内的非系统集合名。"; Push("filter"); return;
        }
        var existing=Groups.FirstOrDefault(g=>Key(g.Name)==Key(name));
        if (existing!=null)
        {
            if (!OriginalGroup(existing.Id)) selectedGroups[existing.Id]=existing.Name;
        }
        else if (!newGroups.Any(group=>Key(group)==Key(name))) newGroups.Add(name);
        filter=filterError="";
        Edited();
        Push("filter");
    }

    bool AcceptTags(string value)
    {
        var names=Split(value);
        if (names.Any(name=>name.EnumerateRunes().Count()>40))
        {
            tagInput=value.ReplaceLineEndings("，");
            tagError="每个标签最多 40 个字。";
            Push();
            return false;
        }
        tagError="";
        foreach (var name in names)
        {
            if (TagNames.Any(x=>Key(x)==Key(name))) continue;
            var found=AvailableTags.FirstOrDefault(x=>Key(x.Name)==Key(name));
            if (found!=null) selectedTags[found.Id]=found.Name;
            else newTags.Add(name);
        }
        tagInput="";
        Edited();
        return true;
    }

    QuickDraft ReadDraft()=>new(Address,title,note,inbox && !OriginalInbox,
        sourceName,sourceUrl,selectedGroups.Keys.ToArray(),selectedTags.Keys.ToArray(),
        newGroups.ToArray(),newTags.ToArray(),boundLibrary ?? catalog?.LibraryId,expected);

    async Task Submit(bool shift)
    {
        if (writing || fetching || confirming) return;
        bool checking=Pending;
        if (!checking)
        {
            if (InvalidChoice is { } invalid)
            {
                expanded=invalid=="filter"?"collections":"tags";
                Push(invalid);
                return;
            }
            if (shift && !OriginalInbox) inbox=true;
            if (tagInput.Length>0 && !AcceptTags(tagInput)) return;
            session.SetDraft(ReadDraft());
            urlError=ValidAddress?"":"请检查网址，已保留草稿。";
            sourceError=sourceUrl.Length>2048 || sourceUrl.Length>0 && ResourceAddress.Parse(sourceUrl)==null
                ? "请检查来源网址，已保留草稿。" : "";
            if (urlError!="" || sourceError!="")
            {
                expanded=urlError!=""?"":"source";
                SetMessage("failed",urlError!=""?urlError:sourceError);
                Push("retry");
                return;
            }
        }
        else if (Draft) session.SetDraft(ReadDraft());
        bool preserveInput=Pending && (filter.Length>0 || tagInput.Length>0);
        delay.Stop();
        request++;
        checkingResult=checking;
        writing=true;
        Push();
        QuickResult reply;
        try
        {
            if (!Pending && catalog==null)
            {
                catalog=await host.Status();
                session.SetDraft(ReadDraft());
            }
            reply=Pending ? await session.Check() : await session.Submit(shift && !OriginalInbox);
        }
        finally {writing=false;}
        if (reply.State=="busy") return;
        if (reply.State=="ignored")
        {
            string outcome=reply.Receipt?.State switch {
                "active"=>"上一条已收藏", "deleted"=>"上一条在回收站", _=>"上一条未找到写入回执"
            };
            SetMessage("checked",outcome+"，当前草稿已保留。");
            savedItem=null;
            // Lookup was paused while checking the previous capture. Its
            // receipt may also have made a previously new address existing.
            if (lookup?.State=="none") lookup=null;
            if (ValidAddress) delay.Start();
            Push(Visible?"url":null);
            return;
        }
        if (checking && reply.State=="failed" && !Draft)
        {
            SetMessage("missing","上一条未找到写入回执。");
            Push(Visible?"url":null);
            return;
        }
        result=reply.Receipt;
        if (reply.State=="saved" && !session.HasDraft && !preserveInput) ClearDraft();
        if (reply.State is "saved" or "deleted") savedItem=result?.Item;
        if (reply.State=="retained" && result is { } active)
        {
            // Confirmed additions are no longer edits. A later retry must
            // never restore a relation the user removed elsewhere.
            selectedGroups.Clear(); selectedTags.Clear(); newGroups.Clear(); newTags.Clear();
            inbox=false;
            expected=active.Item.Id;
            boundLibrary=session.Draft.LibraryId;
            lookup=new("active",active.Item,active.Groups ?? [],active.Tags ?? [],active.Inbox,lookup?.Icon);
            await RefreshCatalog();
        }
        SetMessage(reply.State,reply.Message);
        Push(!Visible?null:reply.State switch {"failed"=>"retry","unknown"=>"check",_=>"url"});
    }

    public Task Begin(Func<Task> work)
    {
        if (!Busy) operation=Run(work);
        return operation;
    }
    async Task Run(Func<Task> work)
    {
        try { await work(); }
        catch (Exception e) when (ServiceError(e))
        {
            if (IsDisposed) return;
            SetMessage(Pending?"unknown":"failed",Pending?"写入结果待核对":"本机服务未连接，已保留草稿。");
            Push(!Visible?null:Pending?"check":"retry");
        }
    }

}
