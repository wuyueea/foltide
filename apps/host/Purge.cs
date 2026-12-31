using Microsoft.Data.Sqlite;
using System.Globalization;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record PurgeRequest(string? Mode, string? ObjectType, string[]? TargetIds, int? RetentionDays,
    int[]? TargetVersions, Guid[]? OriginalIds, bool Confirm = false, string? Preview = null);
record PurgeTarget(string ObjectType, string Id, int Version, Guid OriginalId, string Name,
    string? Url, string DeletedAt);
record PurgeReceipt(Guid Op, string[] PurgedResources, string[] PurgedCollections, string[] PurgedTags,
    int[] ResourceVersions);

sealed partial class Library
{
    static byte[] PurgeFingerprint(PurgeReceipt receipt) =>
        [4, ..SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(receipt))];

    // Resolve missing resources only from fingerprint-checked, strictly shaped purge records.
    static Dictionary<string,(long Row,int Version)> VerifyPurges(SqliteCommand check)
    {
        var resources = new Dictionary<string,(long,int)>();
        var identities = new HashSet<(string,string)>();
        check.CommandText = "SELECT rowid,op,fingerprint,result FROM receipts WHERE length(fingerprint)=33 AND substr(fingerprint,1,1)=x'04'";
        using var rows = check.ExecuteReader();
        while (rows.Read())
        {
            var json = rows.GetString(3);
            var receipt = JsonSerializer.Deserialize<PurgeReceipt>(json);
            if (receipt is not {PurgedResources:not null,PurgedCollections:not null,PurgedTags:not null,ResourceVersions:not null} ||
                receipt.Op == Guid.Empty || rows.GetString(1) != receipt.Op.ToString() ||
                JsonSerializer.Serialize(receipt) != json ||
                !PurgeFingerprint(receipt).SequenceEqual((byte[])rows[2]) ||
                receipt.PurgedResources.Length != receipt.ResourceVersions.Length ||
                receipt.ResourceVersions.Any(v=>v<1) ||
                receipt.PurgedResources.Length + receipt.PurgedCollections.Length + receipt.PurgedTags.Length == 0)
                throw new InvalidDataException();
            void CheckIds(string type, string[] ids)
            {
                foreach (var id in ids)
                    if (string.IsNullOrEmpty(id) || !identities.Add((type,id))) throw new InvalidDataException();
            }
            CheckIds("resource",receipt.PurgedResources);
            CheckIds("collection",receipt.PurgedCollections);
            CheckIds("tag",receipt.PurgedTags);
            for (int i=0; i<receipt.PurgedResources.Length; i++)
                resources.Add(receipt.PurgedResources[i],(rows.GetInt64(0),receipt.ResourceVersions[i]));
        }
        return resources;
    }

    static Organization ReplayPurge(PurgeReceipt receipt, Organization state, Dictionary<string,int> versions,
        Dictionary<(string Type,string Id),(int Version,Guid Op)> deleted)
    {
        var resources = receipt.PurgedResources.ToHashSet();
        var collections = receipt.PurgedCollections.ToHashSet();
        var tags = receipt.PurgedTags.ToHashSet();
        for (int i=0; i<receipt.PurgedResources.Length; i++)
        {
            var id = receipt.PurgedResources[i];
            if (!deleted.Remove(("resource",id),out var marker) || marker.Version != receipt.ResourceVersions[i] ||
                !versions.Remove(id,out var version) || marker.Version != version) throw new InvalidDataException();
        }
        foreach (var id in collections)
            if (!deleted.Remove(("collection",id)) || !state.Collections.ContainsKey(id)) throw new InvalidDataException();
        foreach (var id in tags)
            if (!deleted.Remove(("tag",id)) || !state.Tags.ContainsKey(id)) throw new InvalidDataException();

        // Dictionary.Remove recycles slots on the next insertion. Preserve SQLite row order
        // for later collection creation, batch deletion and relation previews.
        var next = new Organization();
        foreach (var (id,item) in state.Collections) if (!collections.Contains(id)) next.Collections.Add(id,item);
        foreach (var (id,item) in state.Tags) if (!tags.Contains(id)) next.Tags.Add(id,item);
        foreach (var (id,item) in state.Inbox) if (!resources.Contains(id)) next.Inbox.Add(id,item);
        foreach (var (id,item) in state.Pins) if (!resources.Contains(id)) next.Pins.Add(id,item);
        foreach (var (key,item) in state.Memberships)
            if (!resources.Contains(key.Resource) && !collections.Contains(key.Collection)) next.Memberships.Add(key,item);
        foreach (var (key,item) in state.ResourceTags)
            if (!resources.Contains(key.Resource) && !tags.Contains(key.Tag)) next.ResourceTags.Add(key,item);
        return next;
    }

    static void InsertReceipt<T>(SqliteCommand query, Guid op, byte[] hash, T receipt, JsonSerializerOptions? options = null)
    {
        query.Parameters.Clear();
        query.CommandText = "INSERT INTO receipts(op,fingerprint,result) VALUES($op,$hash,$result)";
        query.Parameters.AddWithValue("$op",op.ToString());
        query.Parameters.AddWithValue("$hash",hash);
        query.Parameters.AddWithValue("$result",JsonSerializer.Serialize(receipt,options));
        query.ExecuteNonQuery();
    }

    static void PurgeRows(SqliteCommand query, List<PurgeTarget> targets)
    {
        foreach (var target in targets)
        {
            query.Parameters.Clear();
            query.Parameters.AddWithValue("$id",target.Id);
            query.Parameters.AddWithValue("$type",target.ObjectType);
            query.Parameters.AddWithValue("$op",target.OriginalId.ToString());
            query.Parameters.AddWithValue("$version",target.Version);
            query.CommandText = "DELETE FROM deleted_objects WHERE object_type=$type AND id=$id AND operation=$op AND version=$version";
            if (query.ExecuteNonQuery()!=1) throw new InvalidDataException();
            query.CommandText = target.ObjectType switch {
                "resource" => """
                    DELETE FROM memberships WHERE resource_id=$id;
                    DELETE FROM resource_tags WHERE resource_id=$id;
                    DELETE FROM pins WHERE resource_id=$id;
                    DELETE FROM inbox WHERE resource_id=$id;
                    DELETE FROM resources WHERE id=$id;
                    """,
                "collection" => "DELETE FROM memberships WHERE collection_id=$id; DELETE FROM collections WHERE id=$id;",
                "tag" => "DELETE FROM resource_tags WHERE tag_id=$id; DELETE FROM tags WHERE id=$id;",
                _ => throw new InvalidDataException()
            };
            query.ExecuteNonQuery();
        }
        var receipt = new PurgeReceipt(Guid.NewGuid(),
            targets.Where(x=>x.ObjectType=="resource").Select(x=>x.Id).ToArray(),
            targets.Where(x=>x.ObjectType=="collection").Select(x=>x.Id).ToArray(),
            targets.Where(x=>x.ObjectType=="tag").Select(x=>x.Id).ToArray(),
            targets.Where(x=>x.ObjectType=="resource").Select(x=>x.Version).ToArray());
        InsertReceipt(query,receipt.Op,PurgeFingerprint(receipt),receipt);
    }

    static List<PurgeTarget>? PurgeTargets(SqliteCommand query, PurgeRequest request)
    {
        var selected = request.TargetIds?.Select((id,i)=>(id,i)).ToDictionary(x=>x.id,x=>x.i);
        var cutoff = DateTimeOffset.UtcNow.AddDays(-(request.RetentionDays ?? 0));
        var targets = new List<PurgeTarget>();
        query.CommandText = """
            SELECT d.object_type,d.id,d.version,d.operation,d.deleted_at,
                   COALESCE(r.title,c.name,t.name),r.url,COALESCE(r.version,c.version,t.version)
            FROM deleted_objects d
            LEFT JOIN resources r ON d.object_type='resource' AND r.id=d.id
            LEFT JOIN collections c ON d.object_type='collection' AND c.id=d.id
            LEFT JOIN tags t ON d.object_type='tag' AND t.id=d.id
            ORDER BY d.rowid
            """;
        using var rows = query.ExecuteReader();
        while (rows.Read())
        {
            var type = rows.GetString(0);
            var id = rows.GetString(1);
            var version = rows.GetInt32(2);
            var deletedAt = rows.GetString(4);
            if (rows.IsDBNull(7) || version != rows.GetInt32(7) ||
                !Guid.TryParseExact(rows.GetString(3),"D",out var op) || op==Guid.Empty) return null;
            if (selected != null)
            {
                if (request.ObjectType!=type || !selected.TryGetValue(id,out var index)) continue;
                if (request.TargetVersions![index]!=version || request.OriginalIds![index]!=op) return null;
            }
            if (request.Mode=="expired")
            {
                if (!DateTimeOffset.TryParse(deletedAt,CultureInfo.InvariantCulture,
                    DateTimeStyles.AssumeUniversal,out var time)) return null;
                if (time>cutoff) continue;
            }
            targets.Add(new(type,id,version,op,rows.GetString(5),rows.IsDBNull(6)?null:rows.GetString(6),deletedAt));
        }
        return selected!=null && targets.Count!=selected.Count ? null : targets;
    }

    public IResult Purge(PurgeRequest request, bool apply)
    {
        if (apply ? !request.Confirm || string.IsNullOrWhiteSpace(request.Preview) :
            request.Confirm || request.Preview!=null)
            return Results.BadRequest(new {error="请核对永久删除的预览和确认。",errorCode="purge.invalid_confirmation"});
        var allTypes = request.ObjectType==null && request.TargetIds==null &&
            request.TargetVersions==null && request.OriginalIds==null;
        var valid = request.Mode switch {
            "selected" => request.ObjectType is "resource" or "collection" or "tag" &&
                request.TargetIds is {Length:>0} ids && !ids.Any(string.IsNullOrWhiteSpace) &&
                ids.Distinct().Count()==ids.Length && request.RetentionDays==null &&
                request.TargetVersions is {} versions && versions.Length==ids.Length && versions.All(v=>v>0) &&
                request.OriginalIds is {} ops && ops.Length==ids.Length && !ops.Contains(Guid.Empty),
            "empty" => allTypes && request.RetentionDays == null,
            "expired" => allTypes && request.RetentionDays is >= 1 and <= 3650,
            _ => false
        };
        if (!valid) return Results.BadRequest(new {error="请核对清理目标和保留天数。",errorCode="purge.invalid_scope_or_retention"});
        lock (gate)
        {
            // Changing the preference may be previewed, but only the saved policy authorizes cleanup.
            var retention = request.Mode=="expired" ? VerifiedPreferences().RecycleRetention ?? "30" : null;
            if (apply && retention!=null && retention!=request.RetentionDays.ToString()) return Stale();
            using var query = db.CreateCommand();
            var targets = PurgeTargets(query,request);
            if (targets==null) return Stale();
            var preview = PlanDigest(new {request.Mode,request.ObjectType,request.RetentionDays,retention,targets});
            var report = new {preview,targets,total=targets.Count,resources=targets.Count(x=>x.ObjectType=="resource"),
                collections=targets.Count(x=>x.ObjectType=="collection"),tags=targets.Count(x=>x.ObjectType=="tag")};
            if (!apply) return Results.Ok(report);
            if (request.Preview!=preview || targets.Count==0) return Stale();
            Protect("pre-purge");
            using var tx = db.BeginTransaction();
            query.Transaction = tx;
            if (retention!=null && retention!=(VerifiedPreferences().RecycleRetention ?? "30")) return Stale();
            if (PurgeTargets(query,request)?.SequenceEqual(targets)!=true) return Stale();
            PurgeRows(query,targets);
            query.Parameters.Clear();
            Verify(query,3);
            Commit(tx);
            foreach (var target in targets) undoableDeletes.Remove(target.OriginalId);
            return Results.Ok(new {report.preview,report.total,report.resources,report.collections,report.tags,
                purgedResources=targets.Where(x=>x.ObjectType=="resource").Select(x=>x.Id).ToArray(),
                purgedCollections=targets.Where(x=>x.ObjectType=="collection").Select(x=>x.Id).ToArray(),
                purgedTags=targets.Where(x=>x.ObjectType=="tag").Select(x=>x.Id).ToArray()});
        }
    }
}
