using Microsoft.Data.Sqlite;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record BookmarkRequest(string Html, JsonElement MapFolders, string[]? SelectedFolders, string? Preview);
record Bookmark(string Title, string Url, string? Folder, string? Reason = null, string? ReasonCode = null);
record BookmarkFolder(string Name, bool Reuse, string? CollectionId);

sealed partial class Library
{
    // Only read Netscape bookmark tokens. No DOM, scripts, icon downloads or navigation.
    static readonly Regex BookmarkTags = new(
        """<(?<tag>/?DL|H3|A)\b(?<attributes>(?:[^<>"']|"[^"]*"|'[^']*')*)>""",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant,TimeSpan.FromSeconds(2));
    static readonly Regex BookmarkHref = new(
        """(?:^|\s)HREF\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))""",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant,TimeSpan.FromSeconds(1));

    static string FolderName(string raw)
    {
        var name = CleanName(string.Concat(CleanName(raw).EnumerateRunes().Take(40)));
        if (!NameKey(name).EnumerateRunes().Any(NameContent)) return "导入的书签";
        return IsReservedCollectionName(name) ? name + "（导入）" : name;
    }

    static IEnumerable<Bookmark> ParseBookmarks(string html, Func<string,string> folder)
    {
        var stack = new Stack<string?>();
        string? pending = null;
        foreach (Match token in BookmarkTags.Matches(html))
        {
            var tag = token.Groups["tag"].Value.ToUpperInvariant();
            if (tag == "DL") { stack.Push(pending); pending=null; continue; }
            if (tag == "/DL") { stack.TryPop(out _); pending=null; continue; }
            var start = token.Index + token.Length;
            var end = html.IndexOf('<',start);
            var title = WebUtility.HtmlDecode(html[start..(end < 0 ? html.Length : end)]).Replace("\0","").Trim();
            if (tag == "H3") { pending = folder(FolderName(title)); continue; }
            var href = BookmarkHref.Match(token.Groups["attributes"].Value);
            var url = WebUtility.HtmlDecode(href.Groups[1].Value + href.Groups[2].Value + href.Groups[3].Value);
            yield return new(title,url,stack.TryPeek(out var name) ? name : pending);
        }
    }

    public IResult Bookmarks(BookmarkRequest request, bool apply)
    {
        if (string.IsNullOrWhiteSpace(request.Html))
            return Results.BadRequest(new {error="请选择浏览器导出的书签 HTML。",errorCode="bookmarks.empty_html"});
        var map = request.MapFolders;
        if (map.ValueKind is JsonValueKind.Array && map.EnumerateArray().All(e=>e.ValueKind==JsonValueKind.String))
            request = request with {SelectedFolders=map.EnumerateArray().Select(e=>e.GetString()!).ToArray()};
        else if (map.ValueKind is not (JsonValueKind.True or JsonValueKind.False or JsonValueKind.Undefined))
            return Results.BadRequest();
        lock (gate)
        {
            using var query = db.CreateCommand();
            var state = ReadOrganization(query);
            var active = state.Collections.Values.GroupBy(c=>NameKey(c.Name)).ToDictionary(g=>g.Key,g=>g.First());
            var protectedNames = new HashSet<string>();
            query.CommandText = "SELECT name,name_key FROM collections c JOIN deleted_objects d ON d.object_type='collection' AND c.id=d.id";
            using (var rows = query.ExecuteReader())
                while (rows.Read()) { protectedNames.Add(NameKey(rows.GetString(0))); protectedNames.Add(rows.GetString(1)); }
            var folders = new Dictionary<string,BookmarkFolder>();
            string Folder(string name)
            {
                var key = NameKey(name);
                if (folders.TryGetValue(key,out var prior)) return prior.Name;
                var original = key;
                for (int i=1; protectedNames.Contains(key); i++)
                {
                    name = string.Concat(name.EnumerateRunes().Take(28)) + "（导入" + i + "）";
                    key = NameKey(name);
                }
                var existing = active.GetValueOrDefault(key);
                var folder = folders.GetValueOrDefault(key) ?? new BookmarkFolder(existing?.Name ?? name,existing!=null,existing?.Id);
                folders[key] = folders[original] = folder;
                return folder.Name;
            }

            var addresses = new Dictionary<string,bool?>();
            query.CommandText = """
                SELECT address_key,EXISTS(SELECT 1 FROM deleted_objects d WHERE d.object_type='resource' AND d.id=r.id)
                FROM resources r
                """;
            using (var rows = query.ExecuteReader())
                while (rows.Read())
                {
                    var key = ResourceAddress.ComparisonKey(rows.GetString(0));
                    if (!addresses.TryAdd(key,rows.GetBoolean(1))) addresses[key] = null;
                }
            var seen = new HashSet<string>();
            var newItems = new List<Bookmark>();
            var duplicates = new List<Bookmark>();
            var invalid = new List<Bookmark>();
            var inRecycleBin = new List<Bookmark>();
            try
            {
                foreach (var item in ParseBookmarks(request.Html,Folder))
                {
                    if (Address(item.Url) is not { } address)
                        invalid.Add(item with {Reason="需要有效的 HTTP 或 HTTPS 网址，且不能含登录信息。",ReasonCode="bookmarks.invalid_url"});
                    else if (!seen.Add(ResourceAddress.ComparisonKey(address.Key)))
                        duplicates.Add(item with {Reason="文件内重复",ReasonCode="bookmarks.duplicate_in_file"});
                    else if (addresses.TryGetValue(ResourceAddress.ComparisonKey(address.Key),out var deleted))
                    {
                        if (deleted == null)
                            invalid.Add(item with {Reason="多条旧记录使用同一地址",ReasonCode="bookmarks.ambiguous_address"});
                        else if (deleted.Value)
                            inRecycleBin.Add(item with {Reason="原地址仍在回收站",ReasonCode="bookmarks.in_recycle_bin"});
                        else duplicates.Add(item with {Reason="资源库已有此地址",ReasonCode="bookmarks.already_in_library"});
                    }
                    else newItems.Add(item.Title.EnumerateRunes().Any(Visible) ? item : item with {Title=address.Title});
                }
            }
            catch (RegexMatchTimeoutException)
            {
                return Results.BadRequest(new {error="无法解析书签格式。",errorCode="bookmarks.parse_timeout"});
            }
            if (newItems.Count+duplicates.Count+invalid.Count+inRecycleBin.Count==0)
                return Results.BadRequest(new {error="未找到浏览器书签。",errorCode="bookmarks.none_found"});
            var mapping = folders.Values.Distinct().ToArray();
            var preview = PlanDigest(new {newItems,duplicates,inRecycleBin,invalid,mapping});
            if (!apply) return Results.Ok(new {preview,newItems,duplicates,inRecycleBin,invalid,folders=mapping});
            if (string.IsNullOrWhiteSpace(request.Preview)) return Results.BadRequest();
            if (request.Preview != preview) return Stale();
            var selected = request.SelectedFolders?.ToHashSet();
            var createdCollections = 0;
            if (newItems.Count > 0)
            {
                Protect("pre-import");
                using var tx = db.BeginTransaction();
                query.Transaction = tx;
                var versions = new Dictionary<string,int>();
                var members = new Dictionary<string,List<string>>();
                foreach (var item in newItems)
                {
                    var resource = ImportResource(query,item);
                    versions.Add(resource.Id,resource.Version);
                    if (item.Folder is not string name || map.ValueKind==JsonValueKind.False ||
                        selected!=null && !selected.Contains(name)) continue;
                    if (!members.TryGetValue(name,out var ids)) members[name]=ids=[];
                    ids.Add(resource.Id);
                }
                foreach (var folder in mapping)
                {
                    if (!members.TryGetValue(folder.Name,out var ids)) continue;
                    var id = folder.CollectionId;
                    if (id == null)
                    {
                        id = Guid.NewGuid().ToString();
                        var create = new OrganizationCommand(Guid.NewGuid(),"create",folder.Name,"Folder","neutral",null,null,null,null,null,null,null);
                        var group = state.ChangeCollection(create,id) ?? throw new InvalidDataException();
                        WriteCollection(query,group);
                        state.Collections.Add(id,group);
                        InsertReceipt(query,create.Op,OrganizationFingerprint(create),
                            new OrganizationReceipt(create.Op,create.Kind,create,group,[]),OrganizationJson);
                        createdCollections++;
                    }
                    var add = new OrganizationCommand(Guid.Empty,"add",null,null,null,id,ids.ToArray(),null,null,null,null,null);
                    var plan = state.Preview(add,versions) ?? throw new InvalidDataException();
                    add = add with {Op=Guid.NewGuid(),Preview=plan.Preview};
                    WriteMemberships(query,plan.Changes);
                    InsertReceipt(query,add.Op,OrganizationFingerprint(add),
                        new OrganizationReceipt(add.Op,add.Kind,add,null,plan.Changes),OrganizationJson);
                }
                query.Parameters.Clear();
                Verify(query,3);
                Commit(tx);
            }
            return Results.Ok(new {imported=newItems.Count,createdCollections,duplicates=duplicates.Count,
                inRecycleBin=inRecycleBin.Count,invalid=invalid.Count});
        }
    }

    static Resource InsertResource(SqliteCommand query,string url,string key,string title,string? id=null)
    {
        id ??= Guid.NewGuid().ToString();
        query.Parameters.Clear();
        query.CommandText = "INSERT INTO resources(id,url,title,created,version,address_key) VALUES($id,$url,$title,$created,1,$key)";
        query.Parameters.AddWithValue("$id",id);
        query.Parameters.AddWithValue("$key",key);
        query.Parameters.AddWithValue("$url",url);
        query.Parameters.AddWithValue("$title",title);
        query.Parameters.AddWithValue("$created",DateTime.UtcNow.ToString("O"));
        query.ExecuteNonQuery();
        return Find(query,"id=$id")!;
    }

    static Resource ImportResource(SqliteCommand query, Bookmark bookmark)
    {
        var (key,title) = Address(bookmark.Url)!.Value;
        var item = InsertResource(query,bookmark.Url,key,title);
        var op = Guid.NewGuid();
        var id = item.Id;
        // Captures use the original untagged 32-byte digest. Titles are ordinary edits.
        InsertReceipt(query,op,SHA256.HashData(Encoding.UTF8.GetBytes(bookmark.Url)),new Receipt(op,item,1));
        if (title == bookmark.Title) return item;
        var edit = new EditCommand(Guid.NewGuid(),id,new() {["title"]=1},new() {["title"]=bookmark.Title});
        query.Parameters.Clear();
        query.CommandText = "UPDATE resources SET title=$title,title_v=2,version=2 WHERE id=$id";
        query.Parameters.AddWithValue("$title",bookmark.Title);
        query.Parameters.AddWithValue("$id",id);
        query.ExecuteNonQuery();
        item = Find(query,"id=$id")!;
        InsertReceipt(query,edit.Op,EditFingerprint(edit),new EditReceipt(edit.Op,edit,item,1));
        return item;
    }
}
