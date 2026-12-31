using System.Text;
using System.Text.Json;
using Microsoft.Data.Sqlite;

sealed partial class Library
{
    // Simulate against the same organization model used for receipt replay. The
    // query is read-only. Load resource bodies lazily, only for explicit edits.
    sealed class McpSimulation(SqliteCommand query)
    {
        readonly Organization state = ReadOrganization(query);
        readonly Dictionary<string,int> versions = ResourceVersions(query,false);
        readonly Dictionary<string,Resource> resources = [];
        readonly Dictionary<string,string> captures = [];
        readonly HashSet<string> touched = [];
        readonly HashSet<string> references = [];
        public Dictionary<string,string> CreatedIds { get; } = [];
        public List<McpWrite> Writes { get; } = [];
        public McpSummary Summary { get; private set; } = new();

        string Resolve(string value) => CreatedIds.GetValueOrDefault(value,value);

        string ResourceId(string id)
        {
            if (!versions.ContainsKey(id)) throw new McpError("inactive-resource");
            touched.Add(id);
            if (touched.Count>200) throw new McpError("too-many-resources");
            return id;
        }

        static string? Text(JsonElement step,string key) =>
            step.TryGetProperty(key,out var value) ? value.GetString() : null;

        string[] Ids(JsonElement step,string key) => step.TryGetProperty(key,out var ids)
            ? ids.EnumerateArray().Select(v=>Resolve(v.GetString()!)).Distinct().ToArray() : [];

        public object Step(JsonElement step,int index)
        {
            var kind = Text(step,"kind")!;
            var reference = Text(step,"ref");
            if (reference!=null && (Guid.TryParse(reference,out _) || reference.Contains('\0') ||
                versions.ContainsKey(reference) || !references.Add(reference))) throw new McpError("invalid-ref");
            string Id(string key) => Resolve(Text(step,key)!);
            var before = Writes.Count;
            var prior = Summary;
            string? createdId = null;
            switch (kind)
            {
                case "create_collection":
                    createdId = Guid.NewGuid().ToString();
                    ChangeCollection(step,createdId,true);
                    break;
                case "update_collection": ChangeCollection(step,Id("collectionId"),false); break;
                case "create_tag":
                    createdId = Guid.NewGuid().ToString();
                    ChangeTag(step,createdId,true);
                    break;
                case "rename_tag": ChangeTag(step,Id("tagId"),false); break;
                case "capture_resource": createdId = Capture(step); break;
                case "edit_resource":
                    var id = ResourceId(Id("resourceId"));
                    if (!resources.TryGetValue(id,out var item))
                    {
                        query.Parameters.Clear();
                        query.Parameters.AddWithValue("$id",id);
                        item = Find(query,"id=$id") ?? throw new McpError("inactive-resource");
                    }
                    Edit(item,Values(step));
                    if (Writes.Count!=before) Summary=Summary with {EditedResources=Summary.EditedResources+1};
                    break;
                default:
                    var ids = Ids(step,"resourceIds").Select(ResourceId).ToArray();
                    switch (kind)
                    {
                        case "add_to_collection": Link("add",ids,group:Id("collectionId")); break;
                        case "add_tags": Link("add-tags",ids,tags:Tags(step)); break;
                        case "remove_from_collection":
                            foreach (var resource in ids) Link("remove",[resource],group:Id("collectionId"));
                            break;
                        case "remove_tag":
                            foreach (var resource in ids) Link("untag",[resource],tag:Id("tagId"));
                            break;
                        case "set_inbox": Link(step.GetProperty("active").GetBoolean()?"inbox":"outbox",ids); break;
                        case "set_pinned": Link(step.GetProperty("active").GetBoolean()?"pin":"unpin",ids); break;
                        default: throw new McpError("invalid-operation");
                    }
                    break;
            }
            if (createdId!=null && reference!=null) CreatedIds.Add(reference,createdId);
            var changed = Writes.Count!=before;
            if (!changed && Summary.Skipped==prior.Skipped) Skip(1);
            return new {index,kind,operation=step,createdId,changed,
                membershipChanges=Summary.MembershipChanges-prior.MembershipChanges,skipped=Summary.Skipped-prior.Skipped};
        }

        void Skip(int count) => Summary=Summary with {Skipped=Summary.Skipped+count};

        void ChangeCollection(JsonElement step,string id,bool create)
        {
            var prior = state.Collections.GetValueOrDefault(id);
            if (!create && prior==null) throw new McpError("inactive-collection");
            var command = new OrganizationCommand(Guid.NewGuid(),create?"create":"rename",
                Text(step,"name") ?? prior?.Name,Text(step,"icon") ?? prior?.Icon ?? "Folder",
                Text(step,"color") ?? prior?.Color ?? "neutral",prior?.Id,null,null,null,prior?.Version,null,null);
            if (!Valid(command)) throw new McpError("invalid-collection");
            if (state.ChangeCollection(command,id) is not { } next ||
                DeletedNameConflict(query,"collections",NameKey(next.Name),prior?.Id))
                throw new McpError("reserved-or-duplicate-collection");
            if (next==prior) return;
            state.Collections[id]=next;
            Writes.Add(new McpGrouping(new(command.Op,command.Kind,command,next,[])));
            Summary=create ? Summary with {CreatedCollections=Summary.CreatedCollections+1} :
                Summary with {UpdatedCollections=Summary.UpdatedCollections+1};
        }

        void ChangeTag(JsonElement step,string id,bool create)
        {
            var prior = state.Tags.GetValueOrDefault(id);
            if (!create && prior==null) throw new McpError("inactive-tag");
            var command = new OrganizationCommand(Guid.NewGuid(),create?"create-tag":"rename-tag",
                Text(step,"name"),null,null,null,null,null,null,prior?.Version,null,prior?.Id);
            if (!Valid(command)) throw new McpError("invalid-tag");
            if (state.ChangeTag(command,id) is not { } next || DeletedNameConflict(query,"tags",NameKey(next.Name),prior?.Id))
                throw new McpError("duplicate-tag");
            if (next==prior) return;
            state.Tags[id]=next;
            Writes.Add(new McpGrouping(new(command.Op,command.Kind,command,null,[],next)));
            Summary=create ? Summary with {CreatedTags=Summary.CreatedTags+1} :
                Summary with {RenamedTags=Summary.RenamedTags+1};
        }

        Tag[] Tags(JsonElement step) => Ids(step,"tagIds")
            .Select(id=>state.Tags.GetValueOrDefault(id) ?? throw new McpError("inactive-tag")).ToArray();

        void Link(string kind,string[] ids,string? group=null,string? tag=null,Tag[]? tags=null)
        {
            var command = new OrganizationCommand(Guid.Empty,kind,null,null,null,group,ids,null,null,null,null,tag,tags);
            if (!Valid(command,preview:true) || state.Preview(command,versions) is not { } plan)
                throw new McpError("invalid-membership");
            Skip(ids.Length*(tags?.Length ?? 1)-plan.Changes.Length);
            if (plan.Changes.Length==0) return;
            command=command with {Op=Guid.NewGuid(),Preview=plan.Preview};
            ApplyMemberships(state,plan.Changes);
            Writes.Add(new McpGrouping(new(command.Op,kind,command,null,plan.Changes)));
            Summary=Summary with {MembershipChanges=Summary.MembershipChanges+plan.Changes.Length};
        }

        static Dictionary<string,string> Values(JsonElement step)
        {
            var values = new Dictionary<string,string>();
            foreach (var key in new[]{"title","note","sourceName","sourceUrl"})
            {
                if (Text(step,key) is not { } raw) continue;
                var value = EditValue(key,raw);
                if (value.Contains('\0') || key=="title" && !value.EnumerateRunes().Any(Visible) ||
                    key=="sourceUrl" && value!="" && Address(value)==null) throw new McpError("invalid-"+key);
                values.Add(key,value);
            }
            return values;
        }

        void Edit(Resource item,Dictionary<string,string> values)
        {
            var changed = values.Where(p=>FieldValue(item,p.Key)!=p.Value).ToDictionary();
            if (changed.Count==0) return;
            var before = changed.Keys.ToDictionary(k=>k,k=>item.Versions![k]);
            Writes.Add(new McpEdit(new(Guid.NewGuid(),item.Id,before,changed)));
            var counters = new Dictionary<string,int>(item.Versions!);
            foreach (var key in changed.Keys) counters[key]++;
            versions[item.Id]=item.Version+1;
            resources[item.Id]=item with {
                Version=item.Version+1,Versions=counters,
                Title=changed.GetValueOrDefault("title") ?? item.Title,Note=changed.GetValueOrDefault("note") ?? item.Note,
                SourceName=changed.GetValueOrDefault("sourceName") ?? item.SourceName,
                SourceUrl=changed.GetValueOrDefault("sourceUrl") ?? item.SourceUrl
            };
        }

        string? Capture(JsonElement step)
        {
            var url = Text(step,"url")!;
            if (Address(url) is not { } address) throw new McpError("invalid-address");
            var values = Values(step);
            var groups = Ids(step,"collectionIds");
            if (groups.Any(id=>!state.Collections.ContainsKey(id))) throw new McpError("inactive-collection");
            var tags = Tags(step);
            var existing = LookupAddress(query,address.Key,out var deleted,out var ambiguous);
            if (ambiguous) throw new McpError("ambiguous-address");
            if (deleted) throw new McpError("in-recycle-bin");
            var key = ResourceAddress.ComparisonKey(address.Key);
            if ((existing?.Id ?? captures.GetValueOrDefault(key)) is { } duplicate)
            {
                ResourceId(duplicate);
                // A skipped capture must not silently redirect later edits to an existing resource.
                return null;
            }
            var id = Guid.NewGuid().ToString();
            versions.Add(id,1);
            ResourceId(id);
            captures.Add(key,id);
            var item = new Resource(id,url,address.Title,"",1,"","","","",Fields.Keys.ToDictionary(k=>k,_=>1));
            resources.Add(id,item);
            Writes.Add(new McpCapture(id,url,address.Key,address.Title));
            Summary=Summary with {CapturedResources=Summary.CapturedResources+1};
            Edit(item,values);
            foreach (var group in groups) Link("add",[id],group:group);
            if (tags.Length!=0) Link("add-tags",[id],tags:tags);
            if (step.TryGetProperty("inbox",out var inbox) && inbox.GetBoolean()) Link("inbox",[id]);
            return id;
        }
    }
}
