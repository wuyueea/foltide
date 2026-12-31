using Microsoft.Data.Sqlite;
using System.Text.Json;

sealed partial class Library
{
    // The caller holds gate through authorization and materialization of the result.
    object McpRead(string tool,JsonElement args)
    {
        using var query = db.CreateCommand();
        return tool switch
        {
            "library_overview" => McpOverview(ReadOrganization(query)),
            "search_resources" => McpSearch(ReadOrganization(query),args),
            "get_resource" => McpResource(query,args),
            _ => throw new McpError("unknown-tool")
        };
    }

    object McpOverview(Organization state)
    {
        var counts = Counts(db);
        var members = state.Memberships.Values.Where(m=>m.Active);
        var collectionCounts = members.CountBy(m=>m.CollectionId!).ToDictionary();
        var tagCounts = state.ResourceTags.Values.Where(m=>m.Active).CountBy(m=>m.TagId!).ToDictionary();
        return new {
            counts=new {
                counts.Resources,counts.Collections,counts.Tags,counts.RecycleBin,
                inbox=state.Inbox.Values.Count(m=>m.Active),pinned=state.Pins.Values.Count(m=>m.Active),
                uncollected=counts.Resources-members.Select(m=>m.ResourceId).Distinct().Count()
            },
            collections=state.Collections.Values.Select(c=>new {
                c.Id,c.Name,c.Icon,c.Color,c.Version,resourceCount=collectionCounts.GetValueOrDefault(c.Id)
            }).ToArray(),
            tags=state.Tags.Values.Select(t=>new {
                t.Id,t.Name,t.Version,resourceCount=tagCounts.GetValueOrDefault(t.Id)
            }).ToArray(),
            allowedCollectionIcons=Icons,allowedCollectionColors=CollectionColors
        };
    }

    static object McpItem(Resource item,Organization state,string[] collectionIds,string[] tagIds,bool details)
    {
        var inbox = state.Inbox.GetValueOrDefault(item.Id)?.Active == true;
        var pinned = state.Pins.GetValueOrDefault(item.Id)?.Active == true;
        var hasNote = !string.IsNullOrEmpty(item.Note);
        if (!details) return new {
            item.Id,item.Url,item.Title,item.Created,item.Version,inbox,pinned,collectionIds,tagIds,hasNote
        };
        return new {
            item.Id,item.Url,item.Title,item.Created,item.Version,inbox,pinned,collectionIds,tagIds,hasNote,
            item.Note,item.Description,item.SourceName,item.SourceUrl
        };
    }

    static object McpResource(SqliteCommand query,JsonElement args)
    {
        Resource? item;
        bool inRecycleBin;
        if (args.TryGetProperty("url",out var url))
        {
            if (Address(url.GetString()!) is not { } address) throw new McpError("invalid-address");
            item = LookupAddress(query,address.Key,out inRecycleBin,out var ambiguous);
            if (ambiguous) throw new McpError("ambiguous-address");
        }
        else
        {
            query.Parameters.AddWithValue("$id",args.GetProperty("id").GetString());
            item = Find(query,"id=$id");
            query.CommandText = "SELECT 1 FROM deleted_objects WHERE object_type='resource' AND id=$id";
            inRecycleBin = query.ExecuteScalar()!=null;
        }
        if (item == null || inRecycleBin) return new {found=false,inRecycleBin};
        var state = ReadOrganization(query);
        return new {found=true,item=new {
            item.Id,item.Url,item.Title,item.Created,item.Version,item.Versions,
            item.Note,item.Description,item.SourceName,item.SourceUrl,hasNote=!string.IsNullOrEmpty(item.Note),
            inbox=state.Inbox.GetValueOrDefault(item.Id)?.Active==true,
            pinned=state.Pins.GetValueOrDefault(item.Id)?.Active==true,
            collectionIds=GroupIds(state,item.Id),tagIds=TagIds(state,item.Id)
        }};
    }

    object McpSearch(Organization state,JsonElement args)
    {
        var limit = args.TryGetProperty("limit",out var size) ? size.GetInt32() : 30;
        var offset = args.TryGetProperty("offset",out var start) ? start.GetInt32() : 0;
        var details = args.TryGetProperty("includeDetails",out var detail) && detail.GetBoolean();
        var scope = args.TryGetProperty("scope",out var range) ? range.GetString() : "all";
        var collection = args.TryGetProperty("collectionId",out var group) ? group.GetString() : null;
        var tags = args.TryGetProperty("tagIds",out var filter)
            ? filter.EnumerateArray().Select(t=>t.GetString()!).Distinct().ToArray() : [];
        var text = args.TryGetProperty("query",out var input) ? input.GetString()! : "";
        var words = text.Split((char[]?)null,StringSplitOptions.RemoveEmptyEntries)
            .Distinct(StringComparer.OrdinalIgnoreCase).ToArray();

        // Index active edges once. List() already orders by first capture, including the recent scope.
        var groupsById = state.Memberships.Values.Where(m=>m.Active).ToLookup(m=>m.ResourceId,m=>m.CollectionId!);
        var tagsById = state.ResourceTags.Values.Where(m=>m.Active).ToLookup(m=>m.ResourceId,m=>m.TagId!);
        bool Matches(Resource item)
        {
            var id = item.Id;
            if (scope=="inbox" && state.Inbox.GetValueOrDefault(id)?.Active!=true ||
                scope=="pinned" && state.Pins.GetValueOrDefault(id)?.Active!=true ||
                scope=="uncollected" && groupsById.Contains(id) ||
                collection!=null && state.Memberships.GetValueOrDefault((id,collection))?.Active!=true ||
                tags.Any(tag=>state.ResourceTags.GetValueOrDefault((id,tag))?.Active!=true)) return false;
            if (words.Length==0) return true;
            var fields = new List<string?> {
                item.Title,item.Url,item.Note,item.Description,item.SourceName,item.SourceUrl
            };
            // Decoding is for search only. Never use decoded text for identity or return it as the URL.
            if (item.Url.Contains('%')) fields.Add(Uri.UnescapeDataString(item.Url));
            if (item.SourceUrl?.Contains('%')==true) fields.Add(Uri.UnescapeDataString(item.SourceUrl));
            fields.AddRange(groupsById[id].Select(key=>state.Collections[key].Name));
            fields.AddRange(tagsById[id].Select(key=>state.Tags[key].Name));
            return words.All(word=>fields.Any(value=>value?.Contains(word,StringComparison.OrdinalIgnoreCase)==true));
        }

        var matches = List().Where(Matches);
        if (scope=="pinned") matches = matches.OrderBy(item=>state.Pins[item.Id].Position);
        var items = new List<object>();
        var total = 0;
        foreach (var item in matches)
        {
            if (total++ < offset || items.Count==limit) continue;
            items.Add(McpItem(item,state,[..groupsById[item.Id]],[..tagsById[item.Id]],details));
        }
        return new {total,offset,limit,hasMore=total-offset>items.Count,items};
    }
}
