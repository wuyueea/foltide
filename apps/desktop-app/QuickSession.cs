using System.Net;
using System.Text.Json;

record QuickDraft(string Url="",string Title="",string Note="",bool Inbox=false,
    string SourceName="",string SourceUrl="",string[]? CollectionIds=null,string[]? TagIds=null,
    string[]? NewCollections=null,string[]? NewTags=null,string? LibraryId=null,string? ExpectedId=null);

record QuickResult(string State,DesktopMessage? Notice=null,Receipt? Receipt=null)
{
    public string Message=>Notice?.Text ?? "";
}

sealed class QuickSession(HostClient host)
{
    QuickDraft draft=new();
    Capture? pending;
    public bool Busy {get; private set;}
    bool HasAdditions => draft.Inbox || draft.CollectionIds is {Length:>0} ||
        draft.TagIds is {Length:>0} || draft.NewCollections is {Length:>0} || draft.NewTags is {Length:>0};
    public bool HasDraft => draft.Url.Length>0 || draft.Title.Length>0 || draft.Note.Length>0 ||
        draft.SourceName.Length>0 || draft.SourceUrl.Length>0 || HasAdditions;
    public bool CanPrefill => !HasDraft && !Busy && pending==null;

    static QuickDraft Copy(QuickDraft input) => input with {
        CollectionIds=input.CollectionIds?.ToArray(), TagIds=input.TagIds?.ToArray(),
        NewCollections=input.NewCollections?.ToArray(), NewTags=input.NewTags?.ToArray()
    };
    public QuickDraft Draft => Copy(draft);
    public Capture? Pending => pending is { } p ? p with {
        CollectionIds=p.CollectionIds.ToArray(), TagIds=p.TagIds?.ToArray(),
        NewCollections=p.NewCollections?.ToArray(), NewTags=p.NewTags.ToArray()
    } : null;

    int revision,submittedRevision;
    string? library;
    Guid? retryOp;
    public void SetDraft(QuickDraft input)
    {
        // Keep the first binding across status refreshes. A rename never requires a new ID.
        if (draft.ExpectedId!=null && SameAddress(draft.Url.Trim(),input.Url.Trim()))
            input=input with {ExpectedId=draft.ExpectedId};
        // Refilling the same controls on reveal is not a new draft.
        if (input with {CollectionIds=draft.CollectionIds, TagIds=draft.TagIds,
                NewCollections=draft.NewCollections, NewTags=draft.NewTags} == draft &&
            (input.CollectionIds ?? []).SequenceEqual(draft.CollectionIds ?? []) &&
            (input.TagIds ?? []).SequenceEqual(draft.TagIds ?? []) &&
            (input.NewCollections ?? []).SequenceEqual(draft.NewCollections ?? []) &&
            (input.NewTags ?? []).SequenceEqual(draft.NewTags ?? [])) return;
        retryOp=null;
        draft=Copy(input);
        if (HasDraft) library ??= draft.LibraryId;
        else library=null;
        revision++;
    }

    public void Clear()
    {
        draft=new();
        library=null;
        retryOp=null;
        revision++;
    }

    static bool SameAddress(string url,string other) =>
        ResourceAddress.Parse(url) is { } a && ResourceAddress.Parse(other) is { } b &&
        ResourceAddress.ComparisonKey(a.Key)==ResourceAddress.ComparisonKey(b.Key);

    public async Task<QuickResult> Submit(bool forceInbox=false)
    {
        if (Busy) return new("busy");
        if (pending!=null) return new("unknown",DesktopLocale.Pending);
        if (forceInbox && !draft.Inbox) SetDraft(draft with {Inbox=true});
        if (!host.CanSend) return new("failed",DesktopLocale.Disconnected);
        if (string.IsNullOrEmpty(library) || library!=draft.LibraryId)
            return new("failed",DesktopLocale.UnknownLibrary);
        var url=draft.Url.Trim();
        if (ResourceAddress.Parse(url)==null) return new("failed",DesktopLocale.InvalidUrl);
        if (draft.ExpectedId!=null && !HasAdditions) return new("retained",DesktopLocale.Existing);
        submittedRevision=revision;
        pending=new(retryOp ?? Guid.NewGuid(),url,draft.Title,draft.Note,draft.CollectionIds ?? [],
            draft.NewTags ?? [],draft.Inbox,draft.SourceName=="" ? null : draft.SourceName,
            draft.SourceUrl=="" ? null : draft.SourceUrl,draft.TagIds ?? [],draft.NewCollections ?? [],library,draft.ExpectedId);
        retryOp=null;
        return await Send(pending,false);
    }

    public async Task<QuickResult> Check()
    {
        if (Busy) return new("busy");
        if (pending==null) return new("ignored");
        return await Send(pending,true);
    }

    async Task<QuickResult> Send(Capture request,bool check)
    {
        Busy=true;
        try
        {
            var reply=check ? await host.Check(request) : await host.Save(request);
            if (!Matches(request,reply)) return new("unknown",DesktopLocale.ReceiptMismatch);
            pending=null;
            if (submittedRevision!=revision && HasDraft) return new("ignored",null,reply);
            if (reply.State=="deleted") return new("deleted",DesktopLocale.InTrash,reply);
            if (HasDraft && reply.Existing && (DifferentBody(request,reply.Item) ||
                request.Title.Trim() is {Length:>0} title && title!=reply.Item.Title))
            {
                // Only the text is still outstanding. The confirmed additions are no longer edits.
                draft=draft with {ExpectedId=reply.Item.Id,Inbox=false,CollectionIds=[],TagIds=[],NewCollections=[],NewTags=[]};
                return new("retained",DesktopLocale.Retained,reply);
            }
            Clear();
            return new("saved",reply.Existing ? DesktopLocale.AlreadySaved : DesktopLocale.Saved,reply);
        }
        catch (HttpRequestException e) when (check ? e.StatusCode==HttpStatusCode.NotFound :
            e.StatusCode is HttpStatusCode.BadRequest or HttpStatusCode.Conflict)
        {
            pending=null;
            if (submittedRevision!=revision && HasDraft) return new("ignored");
            if (check)
            {
                // Only a subsequent explicit retry may send this request again.
                if (HasDraft) retryOp=request.Op;
                return new("failed",HasDraft ? DesktopLocale.MissingKept : DesktopLocale.Missing);
            }
            return new("failed",e.StatusCode==HttpStatusCode.Conflict ?
                DesktopLocale.Conflict : DesktopLocale.SaveFailed);
        }
        catch (Exception e) when (e is HttpRequestException or IOException or OperationCanceledException or
            ObjectDisposedException or JsonException or InvalidDataException)
        {
            return new("unknown",DesktopLocale.Pending);
        }
        finally { Busy=false; }
    }

    static bool Matches(Capture c,Receipt r)
    {
        if (r.Item is not {Id.Length:>0,Url.Length:>0} item || !SameAddress(c.Url,item.Url)) return false;
        if (r.State=="deleted") return c.ExpectedId==null && r.Op==null;
        return r.State=="active" && r.Op==c.Op && r.Changed==(r.Existing ? 0 : 1) &&
            item.Version>0 && item.Title is {Length:>0} && (r.Existing || !DifferentBody(c,item)) &&
            (c.ExpectedId==null || r.Existing && item.Id==c.ExpectedId) &&
            (!c.Inbox || r.Inbox) && r.Groups!=null && r.Tags!=null &&
            c.CollectionIds.All(r.Groups.Contains) && (c.TagIds ?? []).All(r.Tags.Contains);
    }

    static bool DifferentBody(Capture c,SavedItem item) =>
        c.Note.Length>0 && c.Note!=item.Note ||
        c.SourceName is {Length:>0} && c.SourceName!=item.SourceName ||
        c.SourceUrl is {Length:>0} && c.SourceUrl!=item.SourceUrl;
}
