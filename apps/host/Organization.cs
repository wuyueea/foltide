using Microsoft.Data.Sqlite;
using System.Globalization;
using System.Text;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

record ListOptions(bool Organization);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record OrganizationCommand(Guid Op, string Kind, string? Name, string? Icon, string? Color,
    string? CollectionId, string[]? ResourceIds, string? Preview, Guid? OriginalId, int? Version, string? SourceId,
    string? TagId, Tag[]? Tags = null);
record Collection(string Id, string Name, string Icon, string Color, int Version);
record Tag(string Id, string Name, int Version);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record EditLinks(CollectionLink[] Collections, TagLink[] Tags, InboxLink? Inbox);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record CollectionLink(string Id, int Version, [property: JsonRequired] bool Active, [property: JsonRequired] int Edge);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record TagLink(string Id, string Name, [property: JsonRequired] int Version,
    [property: JsonRequired] bool Active, [property: JsonRequired] int Edge);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record InboxLink([property: JsonRequired] bool Active, [property: JsonRequired] int Edge);
record Membership(string ResourceId, string? CollectionId, [property: JsonRequired] bool Active, int Version,
    [property: JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] string? Scope = null,
    [property: JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] int? Position = null,
    [property: JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] int? PreviousPosition = null,
    [property: JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] string? TagId = null);
record OrganizationReceipt(Guid Op, string Kind, OrganizationCommand Command, Collection? Collection,
    Membership[] Changes, Tag? Tag = null);
record OrganizationPreview(string Preview, Membership[] Changes, int[] ResourceVersions, int CollectionVersion,
    int[] TargetVersions, int? SourceVersion, int[]? SourceVersions);

sealed partial class Library
{
    static readonly JsonSerializerOptions OrganizationJson = new() {DefaultIgnoreCondition=JsonIgnoreCondition.WhenWritingNull};
    static byte[] OrganizationFingerprint(OrganizationCommand command) =>
        [2, ..SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(command,OrganizationJson))];

    static void VerifyGroupingReceipt(Guid op, byte[] hash, string json)
    {
        var result = JsonSerializer.Deserialize<OrganizationReceipt>(json)!;
        if (result.Op != op || result.Command.Op != op || result.Kind != result.Command.Kind || !Valid(result.Command) ||
            !hash.SequenceEqual(OrganizationFingerprint(result.Command))) throw new InvalidDataException();
    }

    // Same edge whitespace and zero-width space handling as the name editor.
    const string Edges = " \t\n\v\f\r\u00A0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF";
    static string CleanName(string name) => name.Replace("\u200B","").Trim(Edges.ToCharArray());

    static bool IsReservedCollectionName(string name,bool legacy=false) => NameKey(name) switch
    {
        "全部资源" or "收集箱" or "已固定" => true,
        "最近收藏" or "回收站" or "all resources" or "inbox" or "pinned" or "recent" or "trash" => !legacy,
        _ => false
    };

    // Persist only glyphs renderable by packages/ui/collectionIcons.ts.
    static readonly HashSet<string> Icons = new("""
        Folder Star Heart Bookmark House Inbox Tag Pin Link Globe Layers Clock
        CodeXml Terminal GitBranch Braces Bug Database Server Cloud Container FileCode Laptop Network
        Sparkle Bot Brain Cpu WandSparkles Workflow CircuitBoard ScanLine Languages MessageSquare AudioLines Binary
        BookOpen GraduationCap FileText Microscope Library NotebookPen School FlaskConical Atom Telescope Calculator ScrollText
        ChartColumn ChartLine ChartPie ChartScatter Table Sheet ListTree Presentation Gauge TrendingUp Sigma ChartArea
        Pencil Image Camera Images Palette Brush PenTool Type Shapes SwatchBook LayoutGrid Crop
        MonitorPlay Film Video Music Headphones Mic Podcast Radio Clapperboard Gamepad2 Tv Ticket
        Map MapPin Compass Route Plane TrainFront Car Bike Ship Mountain Tent Building2
        Zap Wrench Settings Calendar ListChecks Timer Mail Send Briefcase Users ShieldCheck Key
        Leaf Trees Droplets Sun Coffee Utensils ShoppingCart Wallet HeartPulse Dumbbell Newspaper Gift
        FolderOpen Flag Lightbulb Sparkles Box Feather HardDrive Monitor Smartphone Wifi
        BriefcaseBusiness ChartNoAxesCombined CalendarDays ClipboardList MessagesSquare Files TreePine CookingPot ShoppingBag
        """.Split((char[]?)null,StringSplitOptions.RemoveEmptyEntries));

    static readonly string[] CollectionColors = [
        "neutral","pine","blue","purple","rose","amber","slate","red","orange","lime","teal","violet"
    ];

    static bool NameContent(Rune rune) =>
        !Rune.IsWhiteSpace(rune) && Rune.GetUnicodeCategory(rune) is not (UnicodeCategory.Control or UnicodeCategory.Format)
        && rune.Value is not (0x034F or 0x115F or 0x1160 or >= 0x17B4 and <= 0x17B5 or >= 0x180B and <= 0x180F
            or >= 0x2060 and <= 0x206F or 0x3164 or >= 0xFE00 and <= 0xFE0F or 0xFFA0
            or >= 0xFFF0 and <= 0xFFF8 or >= 0xE0000 and <= 0xE0FFF);

    static bool ValidTags(Tag[] tags) =>
        !tags.Any(t => t == null || t.Version < 0 || !Guid.TryParseExact(t.Id,"D",out var id) ||
            id == Guid.Empty || id.ToString() != t.Id || t.Name == null || t.Name.Contains('\0') ||
            CleanName(t.Name) != t.Name || t.Name.EnumerateRunes().Count() > 40 ||
            !NameKey(t.Name).EnumerateRunes().Any(NameContent)) &&
        tags.DistinctBy(t=>t.Id).Count() == tags.Length &&
        tags.DistinctBy(t=>NameKey(t.Name)).Count() == tags.Length;

    static bool ValidLinks(EditLinks links) =>
        links.Collections is { } groups && links.Tags is { } tags &&
        (groups.Length != 0 || tags.Length != 0 || links.Inbox != null) &&
        links.Inbox is not { Edge:<0 } &&
        groups.All(g=>g is { Version:>0, Edge:>=0 } && !string.IsNullOrEmpty(g.Id)) &&
        groups.DistinctBy(g=>g.Id).Count() == groups.Length &&
        tags.All(t=>t is { Edge:>=0 } && (t.Version != 0 || t.Active)) &&
        ValidTags(tags.Select(t=>new Tag(t.Id,t.Name,t.Version)).ToArray());

    // Only the touched edges are guarded. An unrelated change never invalidates the draft.
    static Membership[]? PlanLinks(Organization state,string resource,EditLinks links,bool historical=false)
    {
        var changes = new List<Membership>();
        static bool Matches(Membership? prior,int edge,bool active) =>
            (prior?.Version ?? 0) == edge && (prior?.Active ?? false) != active;
        foreach (var group in links.Collections)
        {
            if (state.Collections.GetValueOrDefault(group.Id)?.Version != group.Version ||
                !Matches(state.Memberships.GetValueOrDefault((resource,group.Id)),group.Edge,group.Active)) return null;
            changes.Add(new(resource,group.Id,group.Active,group.Edge+1));
        }
        foreach (var tag in links.Tags)
        {
            if (tag.Version == 0 ? state.Tags.ContainsKey(tag.Id) || state.DuplicateTag(tag.Id,tag.Name,historical)
                : state.Tags.GetValueOrDefault(tag.Id) != new Tag(tag.Id,tag.Name,tag.Version)) return null;
            if (!Matches(state.ResourceTags.GetValueOrDefault((resource,tag.Id)),tag.Edge,tag.Active)) return null;
            changes.Add(new(resource,null,tag.Active,tag.Edge+1,TagId:tag.Id));
        }
        if (links.Inbox is { } inbox)
        {
            if (!Matches(state.Inbox.GetValueOrDefault(resource),inbox.Edge,inbox.Active)) return null;
            changes.Add(new(resource,null,inbox.Active,inbox.Edge+1,"inbox"));
        }
        return [..changes];
    }

    static bool Valid(OrganizationCommand command, bool preview = false)
    {
        if (command.Kind == "add-tags")
        {
            if (command.Tags is not {Length:>0} tags || command.ResourceIds is not {Length:>0} resources ||
                (long)tags.Length*resources.Length > 32768 || command.CollectionId != null || !ValidTags(tags)) return false;
        }
        else if (command.Tags != null) return false;
        if (command.Kind is "tag" or "untag" or "rename-tag" ? string.IsNullOrEmpty(command.TagId) || command.CollectionId != null
            : command.TagId != null) return false;
        if (command.SourceId == null ? command.Kind == "move" :
            command.SourceId.Length == 0 || command.Kind is not ("add" or "move")) return false;
        if (command.Kind is "create" or "rename" or "create-tag" or "rename-tag")
        {
            if (preview || command.Name == null || command.Name.Contains('\0') ||
                command.OriginalId != null || command.Preview != null || command.ResourceIds != null) return false;
            var name = CleanName(command.Name);
            if (name.EnumerateRunes().Count() > 40 || !NameKey(name).EnumerateRunes().Any(NameContent)) return false;
            if (command.Kind is "create-tag" or "rename-tag")
                return command.Icon == null && command.Color == null && command.CollectionId == null &&
                    (command.Kind == "create-tag" ? command.Version == null : command.Version > 0);
            if (command.Icon == null || !Icons.Contains(command.Icon) || !CollectionColors.Contains(command.Color)) return false;
            return command.Kind == "create"
                ? command.CollectionId == null && command.Version == null
                : !string.IsNullOrEmpty(command.CollectionId) && command.Version > 0;
        }
        if (command.Name != null || command.Color != null || command.Icon != null || command.Version != null) return false;
        if (command.Kind == "undo")
            return !preview && command.OriginalId is Guid op && op != Guid.Empty && command.CollectionId == null &&
                command.ResourceIds == null && command.Preview == null;
        var validTarget = command.Kind switch {
            "add" or "move" or "remove" => !string.IsNullOrEmpty(command.CollectionId),
            "tag" or "untag" or "add-tags" => true,
            "inbox" or "outbox" or "pin" or "unpin" or "reorder" => command.CollectionId == null,
            _ => false
        };
        return validTarget && command.OriginalId == null && command.ResourceIds is {Length:>0} ids &&
            (command.Kind is not ("remove" or "untag") || ids.Length == 1) && !ids.Any(string.IsNullOrEmpty) &&
            ids.Distinct(StringComparer.Ordinal).Count() == ids.Length &&
            (preview ? command.Op == Guid.Empty && command.Preview == null : !string.IsNullOrEmpty(command.Preview));
    }

    sealed class Organization
    {
        public Dictionary<string,Collection> Collections { get; } = new();
        public Dictionary<(string Resource,string Collection),Membership> Memberships { get; } = new();
        public Dictionary<string,Membership> Inbox { get; } = new();
        public Dictionary<string,Membership> Pins { get; } = new();
        public Dictionary<string,Tag> Tags { get; } = new();
        public Dictionary<(string Resource,string Tag),Membership> ResourceTags { get; } = new();

        public bool DuplicateTag(string id,string name,bool historical=false) =>
            Tags.Values.Any(other => other.Id != id && SameName(other.Name,name,historical));

        public Tag? ChangeTag(OrganizationCommand command,string id,bool historical=false)
        {
            if (command.Name == null) return null;
            var name = CleanName(command.Name);
            if (DuplicateTag(id,name,historical)) return null;
            if (command.Kind == "create-tag" && !Tags.ContainsKey(id)) return new(id,name,1);
            if (command.Kind != "rename-tag" || command.TagId != id ||
                !Tags.TryGetValue(id,out var prior) || prior.Version != command.Version) return null;
            return name == prior.Name ? prior : new(id,name,prior.Version+1);
        }

        public Collection? ChangeCollection(OrganizationCommand command,string id,bool historical=false)
        {
            if (string.IsNullOrEmpty(command.Name) || command.Icon == null || command.Color == null) return null;
            var candidate = new Collection(id,CleanName(command.Name),command.Icon,command.Color,1);
            if (Duplicate(id,candidate.Name,historical)) return null;
            if (command.Kind == "create" && !Collections.ContainsKey(id)) return candidate;
            if (command.Kind != "rename" || command.CollectionId != id ||
                !Collections.TryGetValue(id,out var prior) || prior.Version != command.Version) return null;
            candidate = candidate with {Version=prior.Version};
            return candidate == prior ? prior : candidate with {Version=prior.Version+1};
        }

        public bool Duplicate(string id,string name,bool historical=false)
        {
            // Replay and appearance-only edits may retain a formerly valid name.
            // A different spelling, even with the same key, is a new name.
            var unchanged = Collections.GetValueOrDefault(id)?.Name == name;
            return IsReservedCollectionName(name,historical || unchanged) ||
                Collections.Values.Any(other => other.Id != id && SameName(other.Name,name,historical));
        }

        public Membership[]? Undo(OrganizationReceipt? original)
        {
            if (original == null || original.Kind is "undo" || original.Changes.Length == 0) return null;
            if (original.Kind is "pin" or "unpin" or "reorder")
            {
                var changing = original.Changes.Select(c => c.ResourceId).ToHashSet();
                var occupied = Pins.Values.Where(p => p.Active && !changing.Contains(p.ResourceId))
                    .Select(p => p.Position).ToHashSet();
                foreach (var change in original.Changes)
                {
                    if (Pins.GetValueOrDefault(change.ResourceId) != (change with {PreviousPosition=null}) ||
                        occupied.Contains(change.PreviousPosition)) return null;
                }
                return original.Changes.Select(change => change with {
                    Active=change.PreviousPosition != null, Position=change.PreviousPosition,
                    PreviousPosition=change.Position, Version=change.Version+1
                }).ToArray();
            }
            foreach (var link in original.Changes)
            {
                var current = link.Scope == "inbox" ? Inbox.GetValueOrDefault(link.ResourceId)
                    : link.TagId != null ? ResourceTags.GetValueOrDefault((link.ResourceId,link.TagId))
                    : Memberships.GetValueOrDefault((link.ResourceId,link.CollectionId!));
                if (current != link) return null;
            }
            return original.Changes.Select(link => link with {Active=!link.Active,Version=link.Version+1}).ToArray();
        }

        // The target matrix is resource-major, including skipped links. Version
        // zero reserves a new tag in this transaction only, never a name lookup.
        OrganizationPreview? PreviewTags(string[] ids, Tag[] tags, Dictionary<string,int> versions, bool historical)
        {
            foreach (var tag in tags)
            {
                if (tag.Version == 0 ? Tags.ContainsKey(tag.Id) || DuplicateTag(tag.Id,tag.Name,historical)
                    : Tags.GetValueOrDefault(tag.Id) != tag) return null;
            }
            var resourceVersions = new int[ids.Length];
            var targetVersions = new int[ids.Length*tags.Length];
            var changes = new List<Membership>();
            for (int i=0; i<ids.Length; i++)
            {
                if (!versions.TryGetValue(ids[i],out resourceVersions[i])) return null;
                for (int j=0; j<tags.Length; j++)
                {
                    var prior = ResourceTags.GetValueOrDefault((ids[i],tags[j].Id));
                    var version = prior?.Version ?? 0;
                    targetVersions[i*tags.Length+j] = version;
                    if (prior?.Active != true) changes.Add(new(ids[i],null,true,version+1,TagId:tags[j].Id));
                }
            }
            var payload = JsonSerializer.SerializeToUtf8Bytes(new {ids,tags,resourceVersions,targetVersions});
            return new(Convert.ToHexString(SHA256.HashData(payload)),[..changes],resourceVersions,0,targetVersions,null,null);
        }

        public OrganizationPreview? Preview(OrganizationCommand command, Dictionary<string,int> versions, bool historical=false)
        {
            if (command.Kind is "inbox" or "outbox" or "pin" or "unpin" or "reorder")
                return PreviewStatus(command,versions);
            if (command.ResourceIds is not { } ids) return null;
            if (command.Tags != null) return PreviewTags(ids,command.Tags,versions,historical);
            object target;
            int targetVersion;
            if (command.TagId != null && Tags.TryGetValue(command.TagId,out var tag))
            {
                target = tag;
                targetVersion = tag.Version;
            }
            else if (command.CollectionId != null && Collections.TryGetValue(command.CollectionId,out var collection))
            {
                target = collection;
                targetVersion = collection.Version;
            }
            else return null;
            Membership? Prior(string resource) => command.TagId != null
                ? ResourceTags.GetValueOrDefault((resource,command.TagId))
                : Memberships.GetValueOrDefault((resource,command.CollectionId!));
            var resourceVersions = new int[ids.Length];
            var targetVersions = new int[ids.Length];
            Collection? source = null;
            if (command.SourceId != null && !Collections.TryGetValue(command.SourceId,out source)) return null;
            var sourceVersions = source == null ? null : new int[ids.Length];
            var changes = new List<Membership>();
            var active = command.Kind is not ("remove" or "untag");
            for (var i = 0; i < ids.Length; i++)
            {
                if (!versions.TryGetValue(ids[i],out resourceVersions[i])) return null;
                var prior = Prior(ids[i]);
                targetVersions[i] = prior?.Version ?? 0;
                if (source != null)
                {
                    var from = Memberships.GetValueOrDefault((ids[i],source.Id));
                    if (from?.Active != true) return null;
                    sourceVersions![i] = from.Version;
                }
                if ((prior?.Active ?? false) == active) continue;
                changes.Add(new(ids[i],command.CollectionId,active,targetVersions[i]+1,TagId:command.TagId));
                if (command.Kind == "move")
                    changes.Add(new(ids[i],source!.Id,false,sourceVersions![i]+1));
            }
            // Earlier v3 receipts contain the original single-item preview.
            var payload = ids.Length == 1 && source == null
                ? JsonSerializer.SerializeToUtf8Bytes(new {
                    command.Kind, resource=ids[0], version=resourceVersions[0], target,
                    prior=Prior(ids[0])
                })
                : JsonSerializer.SerializeToUtf8Bytes(new {
                    command.Kind,ids,resourceVersions,target,targetVersions,source,sourceVersions,changes
                },OrganizationJson);
            return new(Convert.ToHexString(SHA256.HashData(payload)),[..changes],resourceVersions,targetVersion,
                targetVersions,source?.Version,sourceVersions);
        }

        OrganizationPreview? PreviewStatus(OrganizationCommand command, Dictionary<string,int> versions)
        {
            var ids = command.ResourceIds!;
            var active = command.Kind is "inbox" or "pin" or "reorder";
            var pinned = command.Kind is "pin" or "unpin" or "reorder";
            var target = pinned ? Pins : Inbox;
            var end = pinned ? Pins.Values.Max(p => p.Position) ?? 0 : 0;
            // Keep holes left by unpinning. Only the slots in this permutation change.
            var positions = command.Kind == "reorder"
                ? Pins.Values.Where(p => p.Active).Select(p => p.Position!.Value).Order().ToArray() : null;
            if (positions != null && positions.Length != ids.Length) return null;
            var resourceVersions = new int[ids.Length];
            var targetVersions = new int[ids.Length];
            var changes = new List<Membership>();
            for (var i = 0; i < ids.Length; i++)
            {
                if (!versions.TryGetValue(ids[i],out resourceVersions[i])) return null;
                var prior = target.GetValueOrDefault(ids[i]);
                targetVersions[i] = prior?.Version ?? 0;
                if (positions != null)
                {
                    if (prior?.Position == null) return null;
                    if (positions[i] != prior.Position)
                        changes.Add(prior with {Position=positions[i],PreviousPosition=prior.Position,Version=prior.Version+1});
                    continue;
                }
                if ((prior?.Active ?? false) == active) continue;
                changes.Add(new(ids[i],null,active,targetVersions[i]+1,pinned ? "pin" : "inbox",
                    pinned && active ? ++end : null,prior?.Position));
            }
            var payload = JsonSerializer.SerializeToUtf8Bytes(new {
                command.Kind,ids,resourceVersions,targetVersions,changes
            },OrganizationJson);
            return new(Convert.ToHexString(SHA256.HashData(payload)),[..changes],resourceVersions,0,
                targetVersions,null,null);
        }
    }

    static Dictionary<string,int> ResourceVersions(SqliteCommand query, bool includeDeleted = true)
    {
        query.CommandText = includeDeleted
            ? "SELECT id,version FROM resources"
            : "SELECT id,version FROM resources WHERE NOT EXISTS " +
              "(SELECT 1 FROM deleted_objects d WHERE d.object_type='resource' AND d.id=resources.id)";
        using var rows = query.ExecuteReader();
        var versions = new Dictionary<string,int>();
        while (rows.Read()) versions.Add(rows.GetString(0),rows.GetInt32(1));
        return versions;
    }

    // Replay grouping and deletion receipts in commit order.
    static void VerifyGrouping(SqliteCommand check, Dictionary<string,(long Row,int Version)> purged)
    {
        var historical = new Organization();
        var originals = new Dictionary<Guid,OrganizationReceipt>();
        var deleteOriginals = new Dictionary<Guid,DeleteReceipt>();
        var tagRestores = new Dictionary<string, Guid>();
        var deletedObjects = new Dictionary<(string Type,string Id),(int Version,Guid Op)>();
        var versions = ResourceVersions(check);
        foreach (var (id,marker) in purged) versions.Add(id,marker.Version);
        var removedGroups = new HashSet<(string Type,string Id)>();
        // Legacy pre-grouping edits may have gaps. Start at the first organization
        // receipt, including an edit that introduced a tag or inbox membership.
        check.CommandText = """
            SELECT substr(fingerprint,1,1),result FROM receipts
            WHERE length(fingerprint)=33 AND rowid >= (
                SELECT MIN(rowid) FROM receipts WHERE length(fingerprint)=33
                AND (substr(fingerprint,1,1)<>x'01' OR json_type(result,'$.Command.Links')='object')
            ) ORDER BY rowid
            """;
        var initial = new HashSet<string>();
        using (var rows = check.ExecuteReader())
        {
            while (rows.Read())
            {
                if (((byte[])rows[0])[0] != 1) continue;
                var edit = JsonSerializer.Deserialize<EditReceipt>(rows.GetString(1))!;
                if (initial.Add(edit.Item.Id)) versions[edit.Item.Id] = edit.Item.Version - (edit.Changed > 0 ? 1 : 0);
            }
        }
        using (var rows = check.ExecuteReader())
        {
            while (rows.Read())
            {
                var kind = ((byte[])rows[0])[0];
                if (kind == 1)
                {
                    var edit = JsonSerializer.Deserialize<EditReceipt>(rows.GetString(1))!;
                    if (deletedObjects.ContainsKey(("resource",edit.Item.Id))) throw new InvalidDataException();
                    if (edit.Command.Links is { } links)
                    {
                        if (links.Collections.Any(g=>deletedObjects.ContainsKey(("collection",g.Id))) ||
                            links.Tags.Any(t=>deletedObjects.ContainsKey(("tag",t.Id)) || removedGroups.Contains(("tag",t.Id))) ||
                            PlanLinks(historical,edit.Item.Id,links,true) is not { } changes) throw new InvalidDataException();
                        foreach (var target in links.Tags)
                            if (target.Version == 0) historical.Tags.Add(target.Id,new(target.Id,target.Name,1));
                        ApplyMemberships(historical,changes);
                    }
                    versions[edit.Item.Id] = edit.Item.Version;
                    continue;
                }
                if (kind == 5)
                {
                    ReplayTagMerge(JsonSerializer.Deserialize<TagMergeReceipt>(rows.GetString(1))!,
                        historical, versions, deletedObjects, deleteOriginals, tagRestores);
                    continue;
                }
                if (kind == 4)
                {
                    var purge = JsonSerializer.Deserialize<PurgeReceipt>(rows.GetString(1))!;
                    historical = ReplayPurge(purge,historical,versions,deletedObjects);
                    foreach (var id in purge.PurgedCollections) removedGroups.Add(("collection",id));
                    foreach (var id in purge.PurgedTags) removedGroups.Add(("tag",id));
                    continue;
                }
                if (kind == 3)
                {
                    var deletion = JsonSerializer.Deserialize<DeleteReceipt>(rows.GetString(1))!;
                    ReplayDeletionReceipt(deletion, historical, versions, deletedObjects, deleteOriginals);
                    TrackTagRestore(tagRestores, deletion.Command);
                    continue;
                }
                var receipt = JsonSerializer.Deserialize<OrganizationReceipt>(rows.GetString(1))!;
                var command = receipt.Command;
                if (receipt.Tag is { } tag)
                {
                    if (removedGroups.Contains(("tag",tag.Id))) throw new InvalidDataException();
                    var id = Guid.ParseExact(tag.Id,"D");
                    if (id == Guid.Empty || deletedObjects.ContainsKey(("tag",tag.Id)) || receipt.Collection != null || receipt.Changes.Length != 0 || tag != historical.ChangeTag(command,id.ToString(),true)) throw new InvalidDataException();
                    historical.Tags[tag.Id] = tag;
                }
                else if (receipt.Collection is { } collection)
                {
                    if (removedGroups.Contains(("collection",collection.Id))) throw new InvalidDataException();
                    var id = Guid.ParseExact(collection.Id,"D");
                    if (id == Guid.Empty || deletedObjects.ContainsKey(("collection",collection.Id)) || receipt.Changes.Length != 0 || collection != historical.ChangeCollection(command,id.ToString(),true)) throw new InvalidDataException();
                    historical.Collections[collection.Id] = collection;
                }
                else
                {
                    if (command.Kind != "undo" && (command.ResourceIds is not { } ids || ids.Any(id => deletedObjects.ContainsKey(("resource",id)) || (command.CollectionId != null && deletedObjects.ContainsKey(("collection",command.CollectionId))) || (command.TagId != null && deletedObjects.ContainsKey(("tag",command.TagId)))))) throw new InvalidDataException();
                    Membership[]? groupingExpected;
                    if (command.Kind == "undo")
                    {
                        if (command.OriginalId is not Guid original) throw new InvalidDataException();
                        groupingExpected = historical.Undo(originals.GetValueOrDefault(original));
                    }
                    else
                    {
                        var plan = historical.Preview(command,versions,true);
                        if (plan == null || plan.Preview != command.Preview) throw new InvalidDataException();
                        foreach (var target in command.Tags ?? [])
                        {
                            if (deletedObjects.ContainsKey(("tag",target.Id)) || removedGroups.Contains(("tag",target.Id)))
                                throw new InvalidDataException();
                            if (target.Version == 0) historical.Tags.Add(target.Id,target with {Version=1});
                        }
                        groupingExpected = plan.Changes;
                        originals.Add(command.Op,receipt);
                    }
                    if (groupingExpected == null || !groupingExpected.SequenceEqual(receipt.Changes)) throw new InvalidDataException();
                    ApplyMemberships(historical,receipt.Changes);
                }
            }
        }
        var current = ReadOrganization(check, includeDeleted:true);
        if (!historical.Collections.Values.SequenceEqual(current.Collections.Values) || !historical.Tags.Values.SequenceEqual(current.Tags.Values) ||
            historical.ResourceTags.Count != current.ResourceTags.Count || historical.ResourceTags.Any(p => current.ResourceTags.GetValueOrDefault(p.Key) != p.Value) ||
            historical.Inbox.Count != current.Inbox.Count || historical.Inbox.Any(p => current.Inbox.GetValueOrDefault(p.Key) != p.Value) ||
            historical.Pins.Count != current.Pins.Count || historical.Pins.Any(p => current.Pins.GetValueOrDefault(p.Key) != p.Value) ||
            historical.Memberships.Count != current.Memberships.Count || historical.Memberships.Any(p => current.Memberships.GetValueOrDefault(p.Key) != p.Value)) throw new InvalidDataException();
        check.CommandText = "SELECT object_type,id,version,operation FROM deleted_objects ORDER BY rowid";
        using var markers = check.ExecuteReader();
        var actual = new Dictionary<(string,string),(int,Guid)>();
        while (markers.Read()) actual[(markers.GetString(0),markers.GetString(1))] = (markers.GetInt32(2),Guid.Parse(markers.GetString(3)));
        if (actual.Count != deletedObjects.Count || actual.Any(p => !deletedObjects.TryGetValue(p.Key,out var value) || value != p.Value)) throw new InvalidDataException();
    }

    static void ApplyMemberships(Organization historical,Membership[] changes)
    {
        foreach (var change in changes)
        {
            if (change.Scope == "inbox") historical.Inbox[change.ResourceId] = change;
            else if (change.Scope == "pin") historical.Pins[change.ResourceId] = change with {PreviousPosition=null};
            else if (change.TagId != null) historical.ResourceTags[(change.ResourceId,change.TagId)] = change;
            else historical.Memberships[(change.ResourceId,change.CollectionId!)] = change;
        }
    }

    static void ReplayDeletionReceipt(DeleteReceipt receipt, Organization historical, Dictionary<string,int> versions,
        Dictionary<(string Type,string Id),(int Version,Guid Op)> deletedObjects, Dictionary<Guid,DeleteReceipt> deleteOriginals)
    {
        if (receipt.Kind == "delete")
        {
            var expectedObjects = receipt.Command.TargetIds!.Select((id,i) => new DeleteObject(receipt.Command.ObjectType,id,"deleted",receipt.Command.TargetVersions![i])).ToArray();
            if (!expectedObjects.SequenceEqual(receipt.Objects) || receipt.Objects.Any(item => deletedObjects.ContainsKey((item.ObjectType,item.Id)))) throw new InvalidDataException();
            foreach (var item in receipt.Objects)
            {
                var exists = item.ObjectType switch
                {
                    "resource" => versions.TryGetValue(item.Id, out var resourceVersion) && resourceVersion == item.Version,
                    "collection" => historical.Collections.TryGetValue(item.Id, out var collection) && collection.Version == item.Version,
                    "tag" => historical.Tags.TryGetValue(item.Id, out var tag) && tag.Version == item.Version,
                    _ => false
                };
                if (!exists) throw new InvalidDataException();
            }
            var deleteExpected = new List<DeleteChange>();
            foreach (var item in receipt.Objects)
            {
                if (item.ObjectType == "resource")
                {
                    deleteExpected.AddRange(historical.Memberships.Values.Where(x => x.Active && x.ResourceId == item.Id).Select(x => new DeleteChange("collection",item.Id,x.CollectionId,null,false,x.Version+1)));
                    deleteExpected.AddRange(historical.ResourceTags.Values.Where(x => x.Active && x.ResourceId == item.Id).Select(x => new DeleteChange("tag",item.Id,null,x.TagId,false,x.Version+1)));
                    if (historical.Inbox.GetValueOrDefault(item.Id) is {Active:true} inbox) deleteExpected.Add(new("inbox",item.Id,null,null,false,inbox.Version+1));
                    if (historical.Pins.GetValueOrDefault(item.Id) is {Position: not null} pin) deleteExpected.Add(new("pin",item.Id,null,null,false,pin.Version+1,null,pin.Position));
                }
                else if (item.ObjectType == "collection") deleteExpected.AddRange(historical.Memberships.Values.Where(x => x.Active && x.CollectionId == item.Id).Select(x => new DeleteChange("collection",x.ResourceId,item.Id,null,false,x.Version+1)));
                else deleteExpected.AddRange(historical.ResourceTags.Values.Where(x => x.Active && x.TagId == item.Id).Select(x => new DeleteChange("tag",x.ResourceId,null,item.Id,false,x.Version+1)));
            }
            if (!deleteExpected.SequenceEqual(receipt.Changes)) throw new InvalidDataException();
            foreach (var change in receipt.Changes) ApplyHistoricalChange(historical,change);
            foreach (var item in receipt.Objects) { deletedObjects[(item.ObjectType,item.Id)] = (item.Version,receipt.Op); if (item.ObjectType == "resource") versions[item.Id] = item.Version; }
            deleteOriginals[receipt.Op] = receipt;
            return;
        }
        var command = receipt.Command;
        var priorChanges = new List<DeleteChange>();
        for (var index = 0; index < receipt.Objects.Length; index++)
        {
            var item = receipt.Objects[index];
            var original = OriginalAt(command, index);
            if (!deleteOriginals.TryGetValue(original, out var prior) ||
                prior.Command.ObjectType != item.ObjectType ||
                !prior.Objects.Contains(item with { State = "deleted" }) ||
                !deletedObjects.TryGetValue((item.ObjectType,item.Id), out var marker) || marker != (item.Version, original))
                throw new InvalidDataException();
            if (receipt.Kind == "undo-delete" && !receipt.Objects.SequenceEqual(prior.Objects.Select(x => x with { State = "active" })))
                throw new InvalidDataException();
            priorChanges.AddRange(prior.Changes.Where(change => OwnsChange(item.ObjectType, item.Id, change)));
        }
        if (receipt.Kind == "restore" && command.ObjectType is "collection" or "tag")
        {
            var type = command.ObjectType;
            var restoring = receipt.Objects.Select(item => item.Id).ToHashSet();
            var names = (type == "collection"
                ? historical.Collections.Values.Select(item => (item.Id,item.Name))
                : historical.Tags.Values.Select(item => (item.Id,item.Name)))
                .Where(item => restoring.Contains(item.Id) || !deletedObjects.ContainsKey((type,item.Id))).ToArray();
            foreach (var item in names.Where(item => restoring.Contains(item.Id)))
                if (names.Any(other => other.Id != item.Id && SameName(other.Name,item.Name,historical:false)))
                    throw new InvalidDataException();
        }
        var candidates = new List<DeleteChange>();
        var missing = new List<string>();
        foreach (var change in priorChanges)
        {
            var target = change.CollectionId ?? change.TagId;
            var current = GetHistoricalChange(historical,change);
            if (current == null && change.RelationType != "pin") { missing.Add(RestoreKey(change)); continue; }
            if (current == null || current.Active || current.Version != change.Version) throw new InvalidDataException();
            if (target != null && command.ObjectType != change.RelationType && deletedObjects.ContainsKey((change.RelationType,target)) ||
                command.ObjectType != "resource" && deletedObjects.ContainsKey(("resource",change.ResourceId)))
            {
                missing.Add(RestoreKey(change));
                continue;
            }
            if (change.RelationType == "pin" && change.PreviousPosition is not > 0) throw new InvalidDataException();
            candidates.Add(change with { Active = true, Version = change.Version + 1,
                Position = change.PreviousPosition, PreviousPosition = null });
        }
        var occupied = historical.Pins.Values.Where(pin => pin.Active && !deletedObjects.ContainsKey(("resource",pin.ResourceId)))
            .Select(pin => pin.Position).ToHashSet();
        var conflicts = PinConflicts(candidates, position => occupied.Contains(position));
        if (!ResolveRestorePins(candidates, conflicts, command.SkipConflicts, out var expected, out var unresolved) ||
            unresolved.Count != 0) throw new InvalidDataException();
        if (!expected.SequenceEqual(receipt.Changes) || !(receipt.MissingRelations ?? Array.Empty<string>()).SequenceEqual(missing) || receipt.Kind == "undo-delete" && missing.Count != 0) throw new InvalidDataException();
        foreach (var item in receipt.Objects) deletedObjects.Remove((item.ObjectType,item.Id));
        foreach (var change in expected) ApplyHistoricalChange(historical,change);
    }

    static Membership? GetHistoricalChange(Organization state, DeleteChange change) => change.RelationType switch {
        "collection" => state.Memberships.GetValueOrDefault((change.ResourceId,change.CollectionId!)),
        "tag" => state.ResourceTags.GetValueOrDefault((change.ResourceId,change.TagId!)),
        "inbox" => state.Inbox.GetValueOrDefault(change.ResourceId),
        _ => state.Pins.GetValueOrDefault(change.ResourceId)
    };

    static void ApplyHistoricalChange(Organization state, DeleteChange change)
    {
        var item = change.RelationType == "collection"
            ? new Membership(change.ResourceId,change.CollectionId,change.Active,change.Version)
            : change.RelationType == "tag"
                ? new Membership(change.ResourceId,null,change.Active,change.Version,TagId:change.TagId)
                : new Membership(change.ResourceId,null,change.Active,change.Version,change.RelationType,change.Position,change.PreviousPosition);
        if (change.RelationType == "collection") state.Memberships[(change.ResourceId,change.CollectionId!)] = item;
        else if (change.RelationType == "tag") state.ResourceTags[(change.ResourceId,change.TagId!)] = item;
        else if (change.RelationType == "inbox") state.Inbox[change.ResourceId] = item;
        else state.Pins[change.ResourceId] = item with {PreviousPosition=null};
    }
    static Organization ReadOrganization(SqliteCommand query, bool includeDeleted = false)
    {
        var state = new Organization();
        query.CommandText = "SELECT id,name,icon,color,version,name_key FROM collections " +
            (includeDeleted ? "" : "WHERE NOT EXISTS (SELECT 1 FROM deleted_objects d WHERE d.object_type='collection' AND d.id=collections.id) ") + "ORDER BY seq";
        using (var rows = query.ExecuteReader())
        {
            while (rows.Read())
            {
                var name = rows.GetString(1);
                if (!ValidStoredKey(name,rows.GetString(5))) throw new InvalidDataException();
                var item = new Collection(rows.GetString(0),name,rows.GetString(2),rows.GetString(3),rows.GetInt32(4));
                state.Collections.Add(item.Id,item);
            }
        }
        query.CommandText = "SELECT resource_id,collection_id,active,version FROM memberships " +
            (includeDeleted ? "" : "WHERE NOT EXISTS (SELECT 1 FROM deleted_objects d WHERE d.object_type='resource' AND d.id=memberships.resource_id) AND NOT EXISTS (SELECT 1 FROM deleted_objects d WHERE d.object_type='collection' AND d.id=memberships.collection_id) ") + "ORDER BY rowid";
        using (var rows = query.ExecuteReader())
        {
            while (rows.Read())
            {
                var link = new Membership(rows.GetString(0),rows.GetString(1),rows.GetBoolean(2),rows.GetInt32(3));
                state.Memberships.Add((link.ResourceId,link.CollectionId!),link);
            }
        }
        query.CommandText = "SELECT resource_id,active,version FROM inbox " +
            (includeDeleted ? "" : "WHERE NOT EXISTS (SELECT 1 FROM deleted_objects d WHERE d.object_type='resource' AND d.id=inbox.resource_id) ") + "ORDER BY rowid";
        using (var rows = query.ExecuteReader())
        {
            while (rows.Read())
            {
                var item = new Membership(rows.GetString(0),null,rows.GetBoolean(1),rows.GetInt32(2),"inbox");
                state.Inbox.Add(item.ResourceId,item);
            }
        }
        query.CommandText = "SELECT resource_id,position,version FROM pins " +
            (includeDeleted ? "" : "WHERE NOT EXISTS (SELECT 1 FROM deleted_objects d WHERE d.object_type='resource' AND d.id=pins.resource_id) ") + "ORDER BY rowid";
        using (var rows = query.ExecuteReader())
        {
            while (rows.Read())
            {
                var item = new Membership(rows.GetString(0),null,!rows.IsDBNull(1),rows.GetInt32(2),"pin",
                    rows.IsDBNull(1) ? null : rows.GetInt32(1));
                state.Pins.Add(item.ResourceId,item);
            }
        }
        query.CommandText = "SELECT id,name,version,name_key FROM tags " +
            (includeDeleted ? "" : "WHERE NOT EXISTS (SELECT 1 FROM deleted_objects d WHERE d.object_type='tag' AND d.id=tags.id) ") + "ORDER BY rowid";
        using (var rows = query.ExecuteReader())
        {
            while (rows.Read())
            {
                var item = new Tag(rows.GetString(0),rows.GetString(1),rows.GetInt32(2));
                if (!ValidStoredKey(item.Name,rows.GetString(3))) throw new InvalidDataException();
                state.Tags.Add(item.Id,item);
            }
        }
        query.CommandText = "SELECT resource_id,tag_id,active,version FROM resource_tags " +
            (includeDeleted ? "" : "WHERE NOT EXISTS (SELECT 1 FROM deleted_objects d WHERE d.object_type='resource' AND d.id=resource_tags.resource_id) AND NOT EXISTS (SELECT 1 FROM deleted_objects d WHERE d.object_type='tag' AND d.id=resource_tags.tag_id) ") + "ORDER BY rowid";
        using (var rows = query.ExecuteReader())
        {
            while (rows.Read())
            {
                var link = new Membership(rows.GetString(0),null,rows.GetBoolean(2),rows.GetInt32(3),TagId:rows.GetString(1));
                state.ResourceTags.Add((link.ResourceId,link.TagId!),link);
            }
        }
        return state;
    }

    public IResult ListOrganization()
    {
        lock (gate)
        {
            using var query = db.CreateCommand();
            var state = ReadOrganization(query);
            return Results.Ok(new {items=List(),collections=state.Collections.Values,memberships=state.Memberships.Values,
                inbox=state.Inbox.Values,pins=state.Pins.Values,tags=state.Tags.Values,resourceTags=state.ResourceTags.Values});
        }
    }

    static IResult Stale() => Results.Conflict(new {state="stale"});
    static IResult InvalidOrganization() => Results.BadRequest(new {state="invalid"});

    static bool DeletedNameConflict(SqliteCommand query, string table, string key, string? excludeId)
    {
        query.Parameters.Clear();
        query.Parameters.AddWithValue("$key", key);
        query.CommandText = $"SELECT 1 FROM {table} o JOIN deleted_objects d " +
            "ON d.object_type=$type AND d.id=o.id WHERE o.name_key=$key " +
            (excludeId == null ? "" : "AND o.id<>$id");
        if (excludeId != null) query.Parameters.AddWithValue("$id", excludeId);
        query.Parameters.AddWithValue("$type", table == "collections" ? "collection" : "tag");
        return query.ExecuteScalar() is not null;
    }

    // A proposed ID may not take over another object, including a deleted
    // endpoint hidden from ReadOrganization or a purged endpoint in history.
    static bool AvailableTagIds(SqliteCommand query, Tag[]? tags)
    {
        if (tags == null || !tags.Any(t=>t.Version == 0)) return true;
        var proposed = tags.Where(t=>t.Version == 0).Select(t=>t.Id).ToHashSet();
        query.Parameters.Clear();
        query.Parameters.AddWithValue("$ids",JsonSerializer.Serialize(proposed));
        query.CommandText = """
            SELECT 1 FROM json_each($ids)
            WHERE value IN (SELECT id FROM resources)
               OR value IN (SELECT id FROM collections)
               OR value IN (SELECT id FROM tags)
            LIMIT 1
            """;
        if (query.ExecuteScalar() != null) return false;
        query.CommandText = "SELECT result FROM receipts WHERE length(fingerprint)=33 AND substr(fingerprint,1,1)=x'04'";
        using var rows = query.ExecuteReader();
        while (rows.Read())
        {
            var purge = JsonSerializer.Deserialize<PurgeReceipt>(rows.GetString(0))!;
            if (proposed.Overlaps(purge.PurgedTags) || proposed.Overlaps(purge.PurgedResources) ||
                proposed.Overlaps(purge.PurgedCollections)) return false;
        }
        return true;
    }

    static IResult? TagConflict(SqliteCommand query, Tag[]? tags)
    {
        if (!AvailableTagIds(query,tags)) return Stale();
        if (tags != null && tags.Any(t=>t.Version==0 && DeletedNameConflict(query,"tags",NameKey(t.Name),null)))
            return Results.Conflict(new {state="duplicate"});
        return null;
    }

    public IResult PreviewOrganization(OrganizationCommand command)
    {
        if (!Valid(command,true)) return InvalidOrganization();
        lock (gate)
        {
            using var query = db.CreateCommand();
            if (TagConflict(query,command.Tags) is { } conflict) return conflict;
            var plan = ReadOrganization(query).Preview(command,ResourceVersions(query, false));
            return plan == null ? Stale() : Results.Ok(plan);
        }
    }

    static void WriteCollection(SqliteCommand query, Collection item)
    {
        query.Parameters.Clear();
        query.CommandText = """
            INSERT INTO collections(id,name,name_key,icon,color,version) VALUES($id,$name,$key,$icon,$color,$version)
            ON CONFLICT(id) DO UPDATE SET name=excluded.name, name_key=excluded.name_key,
                icon=excluded.icon,color=excluded.color,version=excluded.version
            """;
        query.Parameters.AddWithValue("$id",item.Id);
        query.Parameters.AddWithValue("$name",item.Name);
        query.Parameters.AddWithValue("$key",NameKey(item.Name));
        query.Parameters.AddWithValue("$icon",item.Icon);
        query.Parameters.AddWithValue("$color",item.Color);
        query.Parameters.AddWithValue("$version",item.Version);
        query.ExecuteNonQuery();
    }

    static void WriteMemberships(SqliteCommand query, Membership[] changes)
    {
        if (changes.Length == 0) return;
        using var write = query.Connection!.CreateCommand();
        write.Transaction = query.Transaction;
        var scope = changes[0].Scope;
        // SQLite enforces UNIQUE(position) immediately. Vacate just the changing
        // slots inside the same transaction before writing the new permutation.
        if (scope == "pin" && changes[0].Active && changes[0].PreviousPosition != null)
        {
            write.CommandText = "UPDATE pins SET position=NULL WHERE resource_id=$id";
            var id = write.Parameters.Add("$id",SqliteType.Text);
            foreach (var change in changes)
            {
                id.Value = change.ResourceId;
                write.ExecuteNonQuery();
            }
            write.Parameters.Clear();
        }
        write.CommandText = scope switch {
            "pin" => """
            INSERT INTO pins(resource_id,position,version) VALUES($rid,$active,$version)
            ON CONFLICT(resource_id) DO UPDATE SET position=excluded.position, version=excluded.version
            """,
            "inbox" => """
            INSERT INTO inbox(resource_id,active,version) VALUES($rid,$active,$version)
            ON CONFLICT(resource_id) DO UPDATE SET active=excluded.active, version=excluded.version
            """,
            _ when changes[0].TagId != null => """
            INSERT INTO resource_tags(resource_id,tag_id,active,version) VALUES($rid,$cid,$active,$version)
            ON CONFLICT(resource_id,tag_id) DO UPDATE SET active=excluded.active, version=excluded.version
            """,
            _ => """
            INSERT INTO memberships(resource_id,collection_id,active,version) VALUES($rid,$cid,$active,$version)
            ON CONFLICT(resource_id,collection_id) DO UPDATE SET active=excluded.active, version=excluded.version
            """
        };
        var resource = write.Parameters.Add("$rid",SqliteType.Text);
        var target = scope != null ? null : write.Parameters.Add("$cid",SqliteType.Text);
        var active = write.Parameters.Add("$active",SqliteType.Integer);
        var version = write.Parameters.Add("$version",SqliteType.Integer);
        foreach (var change in changes)
        {
            resource.Value = change.ResourceId;
            if (target != null) target.Value = change.CollectionId ?? change.TagId;
            active.Value = scope == "pin" ? (object?)change.Position ?? DBNull.Value : change.Active;
            version.Value = change.Version;
            write.ExecuteNonQuery();
        }
    }

    static void WriteTag(SqliteCommand query, Tag tag)
    {
        query.Parameters.Clear();
        query.CommandText = """
            INSERT INTO tags(id,name,name_key,version) VALUES($id,$name,$key,$version)
            ON CONFLICT(id) DO UPDATE SET name=excluded.name,name_key=excluded.name_key,version=excluded.version
            """;
        query.Parameters.AddWithValue("$id",tag.Id);
        query.Parameters.AddWithValue("$name",tag.Name);
        query.Parameters.AddWithValue("$key",NameKey(tag.Name));
        query.Parameters.AddWithValue("$version",tag.Version);
        query.ExecuteNonQuery();
    }

    public IResult Organize(OrganizationCommand command, bool checkOnly = false)
    {
        if (command.Op == Guid.Empty) return InvalidOrganization();
        lock (gate)
        {
            using var tx = db.BeginTransaction(deferred:true);
            using var query = db.CreateCommand();
            query.Transaction = tx;
            var fingerprint = OrganizationFingerprint(command);
            query.Parameters.AddWithValue("$op",command.Op.ToString());
            query.CommandText = "SELECT fingerprint,result FROM receipts WHERE op=$op";
            using (var prior = query.ExecuteReader())
            {
                if (prior.Read())
                {
                    if (!fingerprint.SequenceEqual((byte[])prior[0])) return Results.Conflict(new {state="mismatch"});
                    return Results.Ok(JsonSerializer.Deserialize<OrganizationReceipt>(prior.GetString(1)));
                }
            }
            if (checkOnly) return Results.NotFound();
            if (!Valid(command)) return InvalidOrganization();
            OrganizationReceipt receipt;
            bool changed;
            var state = ReadOrganization(query);
            if (command.Kind is "create-tag" or "rename-tag")
            {
                var id = command.TagId ?? Guid.NewGuid().ToString();
                var name = CleanName(command.Name!);
                if (state.DuplicateTag(id,name) || DeletedNameConflict(query,"tags",NameKey(name),command.TagId))
                    return Results.Conflict(new {state="duplicate"});
                if (state.ChangeTag(command,id) is not { } tag) return Stale();
                changed = state.Tags.GetValueOrDefault(id) != tag;
                if (changed) WriteTag(query,tag);
                receipt = new(command.Op,command.Kind,command,null,[],tag);
            }
            else if (command.Kind is "create" or "rename")
            {
                var id = command.Kind == "create" ? Guid.NewGuid().ToString() : command.CollectionId;
                var name = CleanName(command.Name!);
                if ((id != null && state.Duplicate(id,name)) ||
                    DeletedNameConflict(query,"collections",NameKey(name),command.CollectionId))
                    return Results.Conflict(new {state="duplicate"});
                if (id == null || state.ChangeCollection(command,id) is not { } item) return Stale();
                changed = state.Collections.GetValueOrDefault(id) != item;
                if (changed) WriteCollection(query,item);
                receipt = new(command.Op,command.Kind,command,item,[]);
            }
            else
            {
                Membership[] changes;
                if (command.Kind == "undo")
                {
                    if (command.OriginalId == null) return InvalidOrganization();
                    query.CommandText = """
                        SELECT result FROM receipts WHERE op=$original
                        AND substr(fingerprint,1,1)=x'02' AND length(fingerprint)=33
                        """;
                    query.Parameters.AddWithValue("$original",command.OriginalId.Value.ToString());
                    if (query.ExecuteScalar() is not string json ||
                        state.Undo(JsonSerializer.Deserialize<OrganizationReceipt>(json)) is not { } inverse)
                        return Stale();
                    changes = inverse;
                }
                else
                {
                    if (TagConflict(query,command.Tags) is { } conflict) return conflict;
                    var plan = state.Preview(command,ResourceVersions(query, false));
                    if (plan == null || plan.Preview != command.Preview) return Stale();
                    foreach (var tag in command.Tags ?? [])
                        if (tag.Version == 0) WriteTag(query,tag with {Version=1});
                    changes = plan.Changes;
                }
                WriteMemberships(query,changes);
                changed = changes.Length!=0;
                receipt = new(command.Op,command.Kind,command,null,changes);
            }
            query.Parameters.Clear();
            query.CommandText = "INSERT INTO receipts(op,fingerprint,result) VALUES($op,$hash,$result)";
            query.Parameters.AddWithValue("$op",command.Op.ToString());
            query.Parameters.AddWithValue("$hash",fingerprint);
            query.Parameters.AddWithValue("$result",JsonSerializer.Serialize(receipt,OrganizationJson));
            query.ExecuteNonQuery();
            Commit(tx,changed);
            return Results.Ok(receipt);
        }
    }
}
