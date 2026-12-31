using Microsoft.Data.Sqlite;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

record ExtensionLookupRequest(string Url,string? LibraryId=null);
record ExtensionCaptureRequest(Guid Op,string Url,string? Title,string? Description,string? Note,
    string? SourceName,string? SourceUrl,string[]? CollectionIds,string[]? TagIds,string[]? NewTags,bool? Inbox,
    // Omit the optional field from the payload digest for pre-existing queued operations.
    [property: JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] string[]? NewCollections=null,
    [property: JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] string? LibraryId=null,
    [property: JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] string? ExpectedId=null);

// Keep the v1 save snapshot and URL fingerprint. Extra fields bind the operation
// to all extension inputs and freeze the original response for retries.
record ExtensionReplay(string Payload,Resource? Edited,string[] Groups,string[] Tags,bool Inbox,bool Deleted);

sealed partial class Library
{
    IResult ExtensionStatus(EmptyRequest _,string? libraryId=null)
    {
        using var query = db.CreateCommand();
        var state = ReadOrganization(query);
        var preferences = ReadPreferences();
        return Results.Ok(new {
            collections=state.Collections.Values.Select(c=>new {c.Id,c.Name,c.Icon,c.Color}),
            tags=state.Tags.Values.Select(t=>new {t.Id,t.Name}),counts=Counts(db),
            preferences.Accent,preferences.Theme,preferences.Language,libraryId
        });
    }

    static Resource? LookupAddress(SqliteCommand query,string key,out bool deleted,out bool ambiguous)
    {
        query.Parameters.Clear();
        var item = FindAddress(query,key,out ambiguous);
        deleted = false;
        if (item != null)
        {
            query.Parameters.AddWithValue("$id",item.Id);
            query.CommandText = "SELECT 1 FROM deleted_objects WHERE object_type='resource' AND id=$id";
            deleted = query.ExecuteScalar()!=null;
        }
        return item;
    }

    static IResult DeletedAddress(Resource item) =>
        Results.Ok(new {state="deleted",item=new {item.Id,item.Title,item.Url}});

    static string[] GroupIds(Organization state,string id) => state.Memberships.Values
        .Where(m=>m.ResourceId==id && m.Active).Select(m=>m.CollectionId!).ToArray();
    static string[] TagIds(Organization state,string id) => state.ResourceTags.Values
        .Where(m=>m.ResourceId==id && m.Active).Select(m=>m.TagId!).ToArray();

    IResult ExtensionLookup(ExtensionLookupRequest input)
    {
        if (input.LibraryId!=null && input.LibraryId!=ExtensionScope()) return LibraryReplaced();
        if (input.Url is not {Length:<=2048} || Address(input.Url) is not { } address) return Results.BadRequest();
        using var query = db.CreateCommand();
        var item = LookupAddress(query,address.Key,out var deleted,out var ambiguous);
        if (ambiguous) return Results.Conflict(new {state="ambiguous-address"});
        if (deleted) return DeletedAddress(item!);
        var icon = SiteIcons.Cached(input.Url);
        if (item == null) return Results.Ok(new {state="none",icon});
        var state = ReadOrganization(query);
        return Results.Ok(new {state="active",item,icon,groups=GroupIds(state,item.Id),tags=TagIds(state,item.Id),
            inbox=state.Inbox.GetValueOrDefault(item.Id)?.Active==true});
    }

    static IResult ReplayCapture(Receipt receipt)
    {
        var replay = receipt.Extension!;
        if (replay.Deleted) return DeletedAddress(receipt.Item);
        return Results.Ok(new {state="active",receipt.Op,receipt.Changed,existing=receipt.Changed==0,
            item=replay.Edited ?? receipt.Item,replay.Groups,replay.Tags,replay.Inbox});
    }

    static EditReceipt? CaptureFields(SqliteCommand query,Resource item,ExtensionCaptureRequest input)
    {
        var values = new Dictionary<string,string>();
        var assignments = new List<string>();
        query.Parameters.Clear();
        void Set(string field,string? raw)
        {
            if (raw==null) return;
            var value = EditValue(field,raw);
            if (value==FieldValue(item,field) || field=="title" && !value.EnumerateRunes().Any(Visible)) return;
            var column = Fields[field];
            values.Add(field,value);
            assignments.Add($"{column}=${column},{column}_v=2");
            query.Parameters.AddWithValue("$"+column,value);
        }
        Set("title",input.Title);
        Set("description",input.Description);
        Set("note",input.Note);
        Set("sourceName",input.SourceName);
        Set("sourceUrl",input.SourceUrl);
        if (values.Count==0) return null;
        var edit = new EditCommand(Guid.NewGuid(),item.Id,values.Keys.ToDictionary(k=>k,k=>1),values);
        query.Parameters.AddWithValue("$id",item.Id);
        query.CommandText = $"UPDATE resources SET {string.Join(",",assignments)},version=2 WHERE id=$id";
        query.ExecuteNonQuery();
        return new(edit.Op,edit,Find(query,"id=$id")!,values.Count);
    }

    static bool AppendRelation(SqliteCommand query,Organization state,Resource item,string kind,
        string? group=null,string? tag=null)
    {
        var command = new OrganizationCommand(Guid.Empty,kind,null,null,null,group,[item.Id],null,null,null,null,tag);
        var plan = state.Preview(command,new() {[item.Id]=item.Version}) ?? throw new InvalidDataException();
        if (plan.Changes.Length==0) return false;
        command = command with {Op=Guid.NewGuid(),Preview=plan.Preview};
        WriteMemberships(query,plan.Changes);
        InsertReceipt(query,command.Op,OrganizationFingerprint(command),
            new OrganizationReceipt(command.Op,kind,command,null,plan.Changes),OrganizationJson);
        return true;
    }

    IResult ExtensionCapture(ExtensionCaptureRequest input,bool checkOnly=false)
    {
        if (input.Op==Guid.Empty) return Results.BadRequest();
        if (input.LibraryId!=null && input.LibraryId!=ExtensionScope()) return LibraryReplaced();
        var payload = Digest(JsonSerializer.SerializeToUtf8Bytes(input));
        using var tx = checkOnly ? null : db.BeginTransaction();
        using var query = db.CreateCommand();
        query.Transaction = tx;
        query.Parameters.AddWithValue("$op",input.Op.ToString());
        query.CommandText = "SELECT fingerprint,result FROM receipts WHERE op=$op";
        using (var prior = query.ExecuteReader())
        {
            if (prior.Read())
            {
                if (((byte[])prior[0]).Length!=32) return Results.Conflict();
                var receipt = JsonSerializer.Deserialize<Receipt>(prior.GetString(1))!;
                return receipt.Extension?.Payload==payload ? ReplayCapture(receipt) : Results.Conflict();
            }
        }
        if (tx==null) return Results.NotFound();
        if (input.Url is not {Length:<=2048} || Address(input.Url) is not { } address ||
            input.SourceUrl is {Length:>0} source && (source.Length>2048 || Address(source)==null) ||
            new[]{input.Title,input.Description,input.Note,input.SourceName}.Any(s=>s?.Contains('\0')==true))
            return Results.BadRequest();

        var existing = LookupAddress(query,address.Key,out var deleted,out var ambiguous);
        if (ambiguous) return Results.Conflict(new {state="ambiguous-address"});
        if (input.ExpectedId!=null && (deleted || existing?.Id!=input.ExpectedId))
            return Results.Conflict(new {state="resource-replaced"});
        var first = existing ?? InsertResource(query,input.Url,address.Key,address.Title);
        IResult SaveReceipt(ExtensionReplay replay,EditReceipt? edit=null)
        {
            var result = new Receipt(input.Op,first,existing==null ? 1 : 0,replay);
            InsertReceipt(query,input.Op,SHA256.HashData(Encoding.UTF8.GetBytes(input.Url)),result);
            if (edit!=null) InsertReceipt(query,edit.Op,EditFingerprint(edit.Command),edit);
            return ReplayCapture(result);
        }
        if (deleted)
        {
            var occupied = SaveReceipt(new(payload,null,[],[],false,true));
            Commit(tx,changed:false);
            return occupied;
        }

        var state = ReadOrganization(query);
        var groups = (input.CollectionIds ?? []).ToHashSet();
        var tags = (input.TagIds ?? []).ToHashSet();
        if (groups.Any(string.IsNullOrEmpty) || tags.Any(string.IsNullOrEmpty)) return Results.BadRequest();
        if (!groups.IsSubsetOf(state.Collections.Keys) || !tags.IsSubsetOf(state.Tags.Keys)) return Stale();
        foreach (var raw in input.NewCollections ?? [])
        {
            var create = new OrganizationCommand(Guid.NewGuid(),"create",raw,"Folder","pine",null,null,null,null,null,null,null);
            if (!Valid(create)) return InvalidOrganization();
            var name = CleanName(raw);
            var group = state.Collections.Values.FirstOrDefault(c=>SameName(c.Name,name));
            if (group==null)
            {
                if (DeletedNameConflict(query,"collections",NameKey(name),null)) return Stale();
                group = state.ChangeCollection(create,Guid.NewGuid().ToString());
                if (group==null) return InvalidOrganization();
                WriteCollection(query,group);
                state.Collections.Add(group.Id,group);
                InsertReceipt(query,create.Op,OrganizationFingerprint(create),
                    new OrganizationReceipt(create.Op,create.Kind,create,group,[]),OrganizationJson);
            }
            groups.Add(group.Id);
        }
        foreach (var raw in input.NewTags ?? [])
        {
            var create = new OrganizationCommand(Guid.NewGuid(),"create-tag",raw,null,null,null,null,null,null,null,null,null);
            if (!Valid(create)) return InvalidOrganization();
            var name = CleanName(raw);
            var tag = state.Tags.Values.FirstOrDefault(t=>SameName(t.Name,name));
            if (tag==null)
            {
                if (DeletedNameConflict(query,"tags",NameKey(name),null)) return Stale();
                tag = state.ChangeTag(create,Guid.NewGuid().ToString()) ?? throw new InvalidDataException();
                WriteTag(query,tag);
                state.Tags.Add(tag.Id,tag);
                InsertReceipt(query,create.Op,OrganizationFingerprint(create),
                    new OrganizationReceipt(create.Op,create.Kind,create,null,[],tag),OrganizationJson);
            }
            tags.Add(tag.Id);
        }

        var edit = existing==null ? CaptureFields(query,first,input) : null;
        var item = edit?.Item ?? first;
        var response = SaveReceipt(new(payload,edit?.Item,
            GroupIds(state,item.Id).Union(groups).ToArray(),TagIds(state,item.Id).Union(tags).ToArray(),
            input.Inbox==true || state.Inbox.GetValueOrDefault(item.Id)?.Active==true,false),edit);
        var changed = existing==null;
        foreach (var id in groups) changed |= AppendRelation(query,state,item,"add",group:id);
        foreach (var id in tags) changed |= AppendRelation(query,state,item,"tag",tag:id);
        if (input.Inbox==true) changed |= AppendRelation(query,state,item,"inbox");
        Commit(tx,changed);
        return response;
    }
}
