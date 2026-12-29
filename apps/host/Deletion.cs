using Microsoft.Data.Sqlite;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record DeleteCommand(Guid Op, string Kind, string ObjectType, string[]? TargetIds,
    int[]? TargetVersions, string? Preview = null, Guid? OriginalId = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] Guid[]? OriginalIds = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string[]? SkipConflicts = null);

record DeleteObject(string ObjectType, string Id, string State, int Version);
record DeleteChange(string RelationType, string ResourceId, string? CollectionId, string? TagId,
    [property: JsonRequired] bool Active, int Version,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? Position = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] int? PreviousPosition = null);
record DeletePreview(string Preview, string Kind, string ObjectType, string[] TargetIds,
    int[] TargetVersions, DeleteObject[] Objects, DeleteChange[] Changes, int Changed,
    bool AddressOccupied = false);
record DeleteReceipt(Guid Op, string Kind, DeleteCommand Command, DeleteObject[] Objects,
    DeleteChange[] Changes, int Changed, string[]? MissingRelations = null);
record RestorePreview(string Preview, string Kind, string ObjectType, string[] TargetIds,
    int[] TargetVersions, DeleteObject[] Objects, DeleteChange[] Changes, int Changed,
    string[] MissingRelations, string[] Conflicts, RestoreObjectDetail[] ObjectDetails,
    RestoreRelationDetail[] RelationDetails, RestoreMissingDetail[] MissingDetails, RestoreConflict[] ConflictDetails)
{
    [JsonIgnore] public DeleteChange[] Candidates { get; init; } = [];
}

record RestoreObjectDetail(string ObjectType, string Id, string Name, string? Url, int Version, Guid OriginalId);
record RestoreRelationDetail(string RelationType, string ResourceId, string ResourceTitle, string? TargetId, string? TargetName, int? Position);
record RestoreMissingDetail(string Key, string RelationType, string ResourceId, string ResourceTitle, string? TargetId, string? TargetName, string Reason);
record RestoreConflict(string Key, string Category, string Reason, bool Resolvable,
    string ObjectType, string ObjectId, string ObjectName, string? TargetId = null, string? TargetName = null,
    int? ExpectedVersion = null, int? CurrentVersion = null, int? Position = null,
    string? OccupantId = null, string? OccupantName = null, string? OccupantUrl = null,
    string[]? PeerIds = null, string[]? PeerNames = null);

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record RecycleBinOptions();

sealed partial class Library
{
    readonly Dictionary<Guid,DateTime> undoableDeletes = new();
    static readonly JsonSerializerOptions DeletionJson = new() {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    public IResult RecycleBin(RecycleBinOptions _)
    {
        lock (gate)
        {
            using var query = db.CreateCommand();
            var resources = new List<object>();
            var collections = new List<object>();
            var tags = new List<object>();
            using var relation = db.CreateCommand();
            var operations = new Dictionary<Guid, ILookup<(string Type, string? Id), DeleteChange>?>();
            IEnumerable<DeleteChange> Changes(string operation, string type, string id)
            {
                if (!Guid.TryParse(operation, out var op)) return [];
                if (!operations.TryGetValue(op, out var changes))
                    operations[op] = changes = ReadDeleteReceipt(relation, op)?.Changes?.SelectMany(change =>
                        change.RelationType is "collection" or "tag"
                            ? new[] { ((Type:"resource", Id:(string?)change.ResourceId), change),
                                      ((change.RelationType, change.CollectionId ?? change.TagId), change) }
                            : [ (("resource", (string?)change.ResourceId), change) ])
                        .ToLookup(entry => entry.Item1, entry => entry.change);
                return changes?[(type, id)] ?? [];
            }

            var deleted = new HashSet<(string Type, string Id)>();
            query.CommandText = "SELECT id FROM resources";
            var liveResources = new HashSet<string>();
            using (var rows = query.ExecuteReader())
                while (rows.Read()) liveResources.Add(rows.GetString(0));
            query.CommandText = "SELECT object_type,id FROM deleted_objects";
            using (var rows = query.ExecuteReader())
                while (rows.Read()) deleted.Add((rows.GetString(0), rows.GetString(1)));
            string Lifecycle(string type, string id) => deleted.Contains((type, id)) ? "deleted" : "active";
            var collectionDetails = new Dictionary<string, object>();
            query.CommandText = "SELECT id,name,icon,color FROM collections";
            using (var rows = query.ExecuteReader())
                while (rows.Read())
                {
                    var id = rows.GetString(0);
                    collectionDetails.Add(id, new { id, name=rows.GetString(1), icon=rows.GetString(2),
                        color=rows.GetString(3), lifecycle=Lifecycle("collection", id) });
                }
            var tagDetails = new Dictionary<string, object>();
            query.CommandText = "SELECT id,name FROM tags";
            using (var rows = query.ExecuteReader())
                while (rows.Read())
                {
                    var id = rows.GetString(0);
                    tagDetails.Add(id, new { id, name=rows.GetString(1), lifecycle=Lifecycle("tag", id) });
                }

            query.CommandText = """
                SELECT d.id,r.url,r.title,r.created,r.version,r.description,r.note,r.source_name,r.source_url,
                       r.title_v,r.url_v,r.description_v,r.note_v,r.source_name_v,r.source_url_v,d.deleted_at,d.operation
                FROM deleted_objects d JOIN resources r ON d.object_type='resource' AND d.id=r.id
                ORDER BY d.deleted_at DESC,d.rowid DESC
                """;
            using (var rows = query.ExecuteReader())
            {
                while (rows.Read())
                {
                    var id = rows.GetString(0);
                    var operation = rows.GetString(16);
                    var changes = Changes(operation, "resource", id);
                    var versions = new Dictionary<string,int> {
                        ["title"] = rows.GetInt32(9), ["url"] = rows.GetInt32(10),
                        ["description"] = rows.GetInt32(11), ["note"] = rows.GetInt32(12),
                        ["sourceName"] = rows.GetInt32(13), ["sourceUrl"] = rows.GetInt32(14)
                    };
                    var relationCollections = changes.Where(change => change.RelationType == "collection" && change.CollectionId is not null)
                        .Select(change => collectionDetails.GetValueOrDefault(change.CollectionId!)).OfType<object>().ToArray();
                    var relationTags = changes.Where(change => change.RelationType == "tag" && change.TagId is not null)
                        .Select(change => tagDetails.GetValueOrDefault(change.TagId!)).OfType<object>().ToArray();
                    var inbox = changes.Any(change => change.RelationType == "inbox");
                    var pin = changes.FirstOrDefault(change => change.RelationType == "pin");
                    var pinned = pin?.PreviousPosition is > 0;
                    resources.Add(new {
                        id, url=rows.GetString(1), title=rows.GetString(2), created=rows.GetString(3), version=rows.GetInt32(4),
                        description=rows.GetString(5), note=rows.GetString(6), sourceName=rows.GetString(7), sourceUrl=rows.GetString(8),
                        versions, lifecycle="deleted", deletedAt=rows.GetString(15), deleteOperationId=operation, addressOccupied=true,
                        relations=new { collections=relationCollections, tags=relationTags, inbox, pinned,
                            pinPosition=pinned ? pin!.PreviousPosition : (int?)null }
                    });
                }
            }
            query.CommandText = """
                SELECT d.id,c.name,c.icon,c.color,c.version,d.deleted_at,d.operation
                FROM deleted_objects d JOIN collections c ON d.object_type='collection' AND d.id=c.id
                ORDER BY d.deleted_at DESC,d.rowid DESC
                """;
            using (var rows = query.ExecuteReader())
                while (rows.Read())
                {
                    var resourceIds = Changes(rows.GetString(6), "collection", rows.GetString(0))
                        .Select(x=>x.ResourceId).Where(liveResources.Contains).ToArray();
                    collections.Add(new {
                        id=rows.GetString(0), name=rows.GetString(1), icon=rows.GetString(2), color=rows.GetString(3),
                        version=rows.GetInt32(4), lifecycle="deleted", deletedAt=rows.GetString(5), deleteOperationId=rows.GetString(6),
                        resources=resourceIds, resourceCount=resourceIds.LongLength,
                        activeResourceCount=resourceIds.LongCount(id=>!deleted.Contains(("resource", id)))
                    });
                }
            query.CommandText = """
                SELECT d.id,t.name,t.version,d.deleted_at,d.operation
                FROM deleted_objects d JOIN tags t ON d.object_type='tag' AND d.id=t.id
                ORDER BY d.deleted_at DESC,d.rowid DESC
                """;
            using (var rows = query.ExecuteReader())
                while (rows.Read())
                {
                    var resourceIds = Changes(rows.GetString(4), "tag", rows.GetString(0))
                        .Select(x=>x.ResourceId).Where(liveResources.Contains).ToArray();
                    tags.Add(new {
                        id=rows.GetString(0), name=rows.GetString(1), version=rows.GetInt32(2), lifecycle="deleted",
                        deletedAt=rows.GetString(3), deleteOperationId=rows.GetString(4), resources=resourceIds,
                        resourceCount=resourceIds.LongLength, activeResourceCount=resourceIds.LongCount(id=>!deleted.Contains(("resource", id)))
                    });
                }
            return Results.Ok(new { resources, collections, tags,
                counts=new { resources=resources.Count, collections=collections.Count, tags=tags.Count,
                    total=resources.Count+collections.Count+tags.Count } });
        }
    }

    static byte[] DeletionFingerprint(DeleteCommand command) =>
        [3, .. SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(command, DeletionJson))];

    static void VerifyDeletionReceipt(Guid op, byte[] hash, string json)
    {
        var receipt = JsonSerializer.Deserialize<DeleteReceipt>(json)!;
        var command = receipt.Command;
        var validCommand = command.Op == op && command.Kind == receipt.Kind &&
            command.ObjectType is "resource" or "collection" or "tag" &&
            command.TargetIds is { Length: > 0 } ids && ids.All(id => !string.IsNullOrEmpty(id)) &&
            ids.Distinct(StringComparer.Ordinal).Count() == ids.Length &&
            command.TargetVersions is { Length: > 0 } versions && versions.Length == ids.Length && versions.All(v => v > 0) &&
            (receipt.Kind switch {
                "delete" => command.OriginalId == null && command.OriginalIds == null && command.SkipConflicts == null && !string.IsNullOrEmpty(command.Preview),
                "undo-delete" => command.OriginalIds == null && command.SkipConflicts == null && ValidOriginals(command, ids.Length) && command.Preview == null,
                "restore" => ValidOriginals(command, ids.Length) && ValidSkips(command.SkipConflicts) && !string.IsNullOrEmpty(command.Preview),
                _ => false
            });
        var objectsBound = validCommand && receipt.Objects is { } boundObjects &&
            boundObjects.Length == command.TargetIds!.Length &&
            boundObjects.Select((item,index) =>
                item.ObjectType == command.ObjectType && item.Id == command.TargetIds[index] &&
                item.Version == command.TargetVersions![index] &&
                item.State == (receipt.Kind == "delete" ? "deleted" : "active")).All(value => value);
        if (receipt.Op != op || receipt.Command.Op != op || receipt.Kind != receipt.Command.Kind ||
            !validCommand ||
            !objectsBound ||
            !hash.SequenceEqual(DeletionFingerprint(receipt.Command)) || receipt.Changed < 0 ||
            receipt.Objects is null || receipt.Changes is null ||
            receipt.Changed != receipt.Objects.Length + receipt.Changes.Length ||
            receipt.Objects.GroupBy(item => (item.ObjectType,item.Id)).Any(group => group.Count() != 1) ||
            receipt.Objects.Any(item => item.ObjectType is not ("resource" or "collection" or "tag") ||
                string.IsNullOrEmpty(item.Id) || item.State is not ("active" or "deleted") || item.Version < 1) ||
            receipt.Kind is not ("delete" or "undo-delete" or "restore") ||
            (receipt.Kind == "delete" && (receipt.Objects.Any(item => item.State != "deleted") || receipt.Changes.Any(change => change.Active))) ||
            (receipt.Kind is "undo-delete" or "restore" && (receipt.Objects.Any(item => item.State != "active") || receipt.Changes.Any(change => !change.Active))) ||
            receipt.Changes.Any(change => change.RelationType is not ("collection" or "tag" or "inbox" or "pin") ||
                string.IsNullOrEmpty(change.ResourceId) ||
                (change.RelationType == "collection" && (string.IsNullOrEmpty(change.CollectionId) || change.TagId != null)) ||
                (change.RelationType == "tag" && (string.IsNullOrEmpty(change.TagId) || change.CollectionId != null)) ||
                (change.RelationType is "inbox" or "pin" && (change.CollectionId != null || change.TagId != null)) ||
                (change.RelationType == "pin" && ((receipt.Kind == "delete" && (change.Position != null || change.PreviousPosition is not > 0)) ||
                    (receipt.Kind is "undo-delete" or "restore" && (change.Position is not > 0 || change.PreviousPosition != null)))) ||
                (change.RelationType != "pin" && (change.Position != null || change.PreviousPosition != null)) || change.Version < 1) ||
            receipt.Changes.GroupBy(change => (change.RelationType,change.ResourceId,change.CollectionId,change.TagId)).Any(group => group.Count() != 1) ||
            receipt.MissingRelations?.Any(string.IsNullOrEmpty) == true ||
            receipt.Kind is "delete" or "undo-delete" && receipt.MissingRelations is { Length: > 0 })
            throw new InvalidDataException();
    }

    static bool ValidDelete(DeleteCommand command, bool preview, string kind)
    {
        if (command.Kind != kind || command.ObjectType is not ("resource" or "collection" or "tag")) return false;
        if (command.Op == Guid.Empty && !preview || command.Op != Guid.Empty && preview) return false;
        if (command.TargetIds is not { Length: > 0 } ids || ids.Any(string.IsNullOrEmpty) ||
            ids.Distinct(StringComparer.Ordinal).Count() != ids.Length) return false;
        if (command.TargetVersions is not { Length: > 0 } versions || versions.Length != ids.Length ||
            versions.Any(v => v < 1)) return false;
        if (preview && command.Preview != null) return false;
        if (!preview && string.IsNullOrEmpty(command.Preview)) return false;
        return command.OriginalId == null && command.OriginalIds == null && command.SkipConflicts == null;
    }

    static IResult InvalidDelete() => Results.BadRequest(new { state = "invalid" });

    static DeletePreview? BuildDeletePreview(SqliteCommand query, DeleteCommand command)
    {
        var ids = command.TargetIds!;
        var versions = command.TargetVersions!;
        var objects = new List<DeleteObject>();
        var changes = new List<DeleteChange>();
        for (var i = 0; i < ids.Length; i++)
        {
            query.Parameters.Clear();
            query.Parameters.AddWithValue("$id", ids[i]);
            query.Parameters.AddWithValue("$type", command.ObjectType);
            query.CommandText = command.ObjectType == "resource"
                ? "SELECT version FROM resources WHERE id=$id AND NOT EXISTS " +
                  "(SELECT 1 FROM deleted_objects WHERE object_type=$type AND id=resources.id)"
                : command.ObjectType == "collection"
                    ? "SELECT version FROM collections WHERE id=$id AND NOT EXISTS " +
                      "(SELECT 1 FROM deleted_objects WHERE object_type=$type AND id=collections.id)"
                    : "SELECT version FROM tags WHERE id=$id AND NOT EXISTS " +
                      "(SELECT 1 FROM deleted_objects WHERE object_type=$type AND id=tags.id)";
            var value = query.ExecuteScalar();
            if (value is not long version || version != versions[i]) return null;
            objects.Add(new DeleteObject(command.ObjectType, ids[i], "deleted", (int)version));
            if (command.ObjectType == "collection")
            {
                query.CommandText = "SELECT resource_id,version FROM memberships WHERE collection_id=$id AND active=1 ORDER BY rowid";
                using var rows = query.ExecuteReader();
                while (rows.Read())
                    changes.Add(new DeleteChange("collection", rows.GetString(0), ids[i], null,
                        false, rows.GetInt32(1) + 1));
            }
            else if (command.ObjectType == "tag")
            {
                query.CommandText = "SELECT resource_id,version FROM resource_tags WHERE tag_id=$id AND active=1 ORDER BY rowid";
                using var rows = query.ExecuteReader();
                while (rows.Read())
                    changes.Add(new DeleteChange("tag", rows.GetString(0), null, ids[i],
                        false, rows.GetInt32(1) + 1));
            }
            else
            {
                query.CommandText = "SELECT collection_id,version FROM memberships WHERE resource_id=$id AND active=1 ORDER BY rowid";
                using (var rows = query.ExecuteReader())
                    while (rows.Read()) changes.Add(new DeleteChange("collection", ids[i], rows.GetString(0), null, false, rows.GetInt32(1) + 1));
                query.CommandText = "SELECT tag_id,version FROM resource_tags WHERE resource_id=$id AND active=1 ORDER BY rowid";
                using (var rows = query.ExecuteReader())
                    while (rows.Read()) changes.Add(new DeleteChange("tag", ids[i], null, rows.GetString(0), false, rows.GetInt32(1) + 1));
                query.CommandText = "SELECT version FROM inbox WHERE resource_id=$id AND active=1 ORDER BY rowid";
                using (var rows = query.ExecuteReader())
                    while (rows.Read()) changes.Add(new DeleteChange("inbox", ids[i], null, null, false, rows.GetInt32(0) + 1));
                query.CommandText = "SELECT position,version FROM pins WHERE resource_id=$id AND position IS NOT NULL ORDER BY rowid";
                using (var rows = query.ExecuteReader())
                    while (rows.Read()) changes.Add(new DeleteChange("pin", ids[i], null, null, false, rows.GetInt32(1) + 1, null, rows.GetInt32(0)));
            }
        }
        var payload = JsonSerializer.SerializeToUtf8Bytes(new {
            command.Kind, command.ObjectType, command.TargetIds, command.TargetVersions, objects, changes
        }, DeletionJson);
        var preview = Convert.ToHexString(SHA256.HashData(payload));
        return new DeletePreview(preview, "delete", command.ObjectType, ids,
            versions, [.. objects], [.. changes], objects.Count + changes.Count,
            command.ObjectType == "resource");
    }

    public IResult PreviewDelete(DeleteCommand command)
    {
        if (!ValidDelete(command, true, "delete")) return InvalidDelete();
        lock (gate)
        {
            using var query = db.CreateCommand();
            var plan = BuildDeletePreview(query, command);
            return plan == null ? Results.Conflict(new { state = "stale" }) : Results.Ok(plan);
        }
    }

    static void ApplyDelete(SqliteCommand query, Guid op, DeleteObject[] objects, DeleteChange[] changes)
    {
        foreach (var item in objects)
        {
            query.Parameters.Clear();
            query.CommandText = "INSERT INTO deleted_objects(object_type,id,version,deleted_at,operation) " +
                "VALUES($type,$id,$version,$at,$op)";
            query.Parameters.AddWithValue("$type", item.ObjectType);
            query.Parameters.AddWithValue("$id", item.Id);
            query.Parameters.AddWithValue("$version", item.Version);
            query.Parameters.AddWithValue("$at", DateTime.UtcNow.ToString("O"));
            query.Parameters.AddWithValue("$op", op.ToString());
            query.ExecuteNonQuery();
        }
        foreach (var change in changes)
        {
            query.Parameters.Clear();
            if (change.RelationType == "collection")
            {
                query.CommandText = "UPDATE memberships SET active=0,version=$version " +
                    "WHERE resource_id=$resource AND collection_id=$collection AND active=1";
                query.Parameters.AddWithValue("$collection", change.CollectionId!);
            }
            else
            {
                if (change.RelationType == "tag")
                {
                    query.CommandText = "UPDATE resource_tags SET active=0,version=$version WHERE resource_id=$resource AND tag_id=$tag AND active=1";
                    query.Parameters.AddWithValue("$tag", change.TagId!);
                }
                else if (change.RelationType == "inbox") query.CommandText = "UPDATE inbox SET active=0,version=$version WHERE resource_id=$resource AND active=1";
                else query.CommandText = "UPDATE pins SET position=NULL,version=$version WHERE resource_id=$resource AND position IS NOT NULL";
            }
            query.Parameters.AddWithValue("$resource", change.ResourceId);
            query.Parameters.AddWithValue("$version", change.Version);
            if (query.ExecuteNonQuery() != 1) throw new InvalidDataException();
        }
    }

    public IResult Delete(DeleteCommand command, bool checkOnly = false)
    {
        if (command.Op == Guid.Empty) return InvalidDelete();
        lock (gate)
        {
            using var tx = db.BeginTransaction(deferred: true);
            using var query = db.CreateCommand();
            query.Transaction = tx;
            var fingerprint = DeletionFingerprint(command);
            query.Parameters.AddWithValue("$op", command.Op.ToString());
            query.CommandText = "SELECT fingerprint,result FROM receipts WHERE op=$op";
            using (var prior = query.ExecuteReader())
            {
                if (prior.Read())
                {
                    if (!fingerprint.SequenceEqual((byte[])prior[0]))
                        return Results.Conflict(new { state = "mismatch" });
                    return Results.Ok(JsonSerializer.Deserialize<DeleteReceipt>(prior.GetString(1)));
                }
            }
            if (checkOnly) return Results.NotFound();
            if (!ValidDelete(command, false, "delete")) return InvalidDelete();
            var plan = BuildDeletePreview(query, command);
            if (plan == null || plan.Preview != command.Preview)
                return Results.Conflict(new { state = "stale" });
            ApplyDelete(query, command.Op, plan.Objects, plan.Changes);
            var receipt = new DeleteReceipt(command.Op, "delete", command, plan.Objects, plan.Changes, plan.Changed);
            query.Parameters.Clear();
            query.CommandText = "INSERT INTO receipts(op,fingerprint,result) VALUES($op,$hash,$result)";
            query.Parameters.AddWithValue("$op", command.Op.ToString());
            query.Parameters.AddWithValue("$hash", fingerprint);
            query.Parameters.AddWithValue("$result", JsonSerializer.Serialize(receipt, DeletionJson));
            query.ExecuteNonQuery();
            Commit(tx);
            undoableDeletes[command.Op] = DateTime.UtcNow;
            return Results.Ok(receipt);
        }
    }

    static DeleteReceipt? ReadDeleteReceipt(SqliteCommand query, Guid op)
    {
        query.Parameters.Clear();
        query.Parameters.AddWithValue("$op", op.ToString());
        query.CommandText = "SELECT substr(fingerprint,1,1),result FROM receipts WHERE op=$op AND length(fingerprint)=33 " +
            "AND substr(fingerprint,1,1) IN (x'03',x'05')";
        using var row = query.ExecuteReader();
        if (!row.Read()) return null;
        return ((byte[])row[0])[0] == 5
            ? MergeDeletion(JsonSerializer.Deserialize<TagMergeReceipt>(row.GetString(1))!)
            : JsonSerializer.Deserialize<DeleteReceipt>(row.GetString(1));
    }

    static bool ValidOriginals(DeleteCommand command, int count) => command.OriginalIds is { } originals
        ? command.OriginalId == null && originals.Length == count && originals.All(id => id != Guid.Empty)
        : command.OriginalId is Guid id && id != Guid.Empty;

    static Guid OriginalAt(DeleteCommand command, int index) =>
        command.OriginalIds?[index] ?? command.OriginalId!.Value;

    static bool OwnsChange(string type, string id, DeleteChange change) => type switch {
        "collection" => change.CollectionId == id,
        "tag" => change.TagId == id,
        _ => change.ResourceId == id
    };

    static bool ValidSkips(string[]? skips) => skips == null || skips.Length > 0 &&
        skips.Distinct(StringComparer.Ordinal).Count() == skips.Length && skips.All(key => {
            var parts = key?.Split(':');
            return parts is ["pin", { Length: > 0 }, { Length: > 0 }] &&
                parts[2].All(char.IsAsciiDigit) && int.TryParse(parts[2], out var position) && position > 0 &&
                parts[2] == position.ToString(System.Globalization.CultureInfo.InvariantCulture);
        });

    static string RestoreKey(DeleteChange change) => change.RelationType + ":" + change.ResourceId +
        (change.RelationType == "pin" ? ":" + (change.PreviousPosition ?? change.Position) :
            (change.CollectionId ?? change.TagId) is string target ? ":" + target : "");

    static Dictionary<string,string> PinConflicts(IEnumerable<DeleteChange> candidates, Func<int,bool> occupied)
    {
        var conflicts = new Dictionary<string,string>(StringComparer.Ordinal);
        foreach (var group in candidates.Where(change => change.RelationType == "pin").GroupBy(change => change.Position!.Value))
        {
            var category = occupied(group.Key) ? "pin-occupied" : group.Count() > 1 ? "pin-batch-duplicate" : null;
            if (category != null)
                foreach (var change in group) conflicts.Add(RestoreKey(change), category);
        }
        return conflicts;
    }

    static bool ResolveRestorePins(IEnumerable<DeleteChange> candidates, Dictionary<string,string> conflicts,
        string[]? skips, out DeleteChange[] changes, out HashSet<string> remaining)
    {
        var skipSet = (skips ?? []).ToHashSet(StringComparer.Ordinal);
        if (skipSet.Any(key => !conflicts.ContainsKey(key)))
        {
            changes = [];
            remaining = [];
            return false;
        }
        var selected = candidates.Where(change => !skipSet.Contains(RestoreKey(change))).ToArray();
        var duplicates = selected.Where(change => conflicts.GetValueOrDefault(RestoreKey(change)) == "pin-batch-duplicate")
            .GroupBy(change => change.Position).Where(group => group.Count() > 1).SelectMany(group => group);
        remaining = duplicates.Concat(selected.Where(change => conflicts.GetValueOrDefault(RestoreKey(change)) == "pin-occupied"))
            .Select(RestoreKey).ToHashSet(StringComparer.Ordinal);
        var blocked = remaining;
        changes = selected.Where(change => !blocked.Contains(RestoreKey(change))).ToArray();
        return true;
    }

    record RestoreIdentity(string Id, string Name, string? Url, int Version, string? DeleteOperation);

    static RestoreIdentity? ReadRestoreIdentity(SqliteCommand query, string type, string id)
    {
        var table = type == "resource" ? "resources" : type == "collection" ? "collections" : "tags";
        var title = type == "resource" ? "o.title,o.url" : "o.name,NULL";
        query.Parameters.Clear();
        query.Parameters.AddWithValue("$type", type);
        query.Parameters.AddWithValue("$id", id);
        query.CommandText = $"SELECT {title},o.version,d.operation FROM {table} o " +
            "LEFT JOIN deleted_objects d ON d.object_type=$type AND d.id=o.id WHERE o.id=$id";
        using var row = query.ExecuteReader();
        return row.Read() ? new(id, row.GetString(0), row.IsDBNull(1) ? null : row.GetString(1),
            row.GetInt32(2), row.IsDBNull(3) ? null : row.GetString(3)) : null;
    }

    static RestorePreview BuildRestorePreview(SqliteCommand query, DeleteCommand command, Dictionary<Guid,DeleteReceipt?> originals)
    {
        var type = command.ObjectType;
        var ids = command.TargetIds!;
        var versions = command.TargetVersions!;
        var objects = new List<DeleteObject>();
        var priorChanges = new List<DeleteChange>();
        var candidates = new List<DeleteChange>();
        var details = new List<RestoreObjectDetail>();
        var missing = new List<RestoreMissingDetail>();
        var conflicts = new List<RestoreConflict>();
        var identities = new Dictionary<(string,string),RestoreIdentity?>();
        RestoreIdentity? Identity(string objectType, string id)
        {
            if (!identities.TryGetValue((objectType,id), out var identity))
                identities[(objectType,id)] = identity = ReadRestoreIdentity(query, objectType, id);
            return identity;
        }

        for (var index = 0; index < ids.Length; index++)
        {
            var id = ids[index];
            var version = versions[index];
            var op = OriginalAt(command, index);
            var original = originals[op];
            var identity = Identity(type, id);
            var name = identity?.Name ?? id;
            details.Add(new(type, id, name, identity?.Url, version, op));
            query.Parameters.Clear();
            query.Parameters.AddWithValue("$type", type);
            query.Parameters.AddWithValue("$id", id);
            query.CommandText = "SELECT version FROM deleted_objects WHERE object_type=$type AND id=$id";
            var deletedVersion = query.ExecuteScalar() as long?;
            if (original?.Kind != "delete" || !original.Objects.Contains(new(type,id,"deleted",version)) ||
                identity?.Version != version || identity.DeleteOperation != op.ToString() || deletedVersion != version)
            {
                conflicts.Add(new(type + ":" + id, "object-conflict", "deleted-object-mismatch", false, type, id, name,
                    ExpectedVersion:version, CurrentVersion:identity?.Version));
                continue;
            }
            objects.Add(new(type, id, "active", version));
            priorChanges.AddRange(original.Changes.Where(change => OwnsChange(type, id, change)));
        }

        if (type is "collection" or "tag" && command.Kind == "restore")
        {
            var table = type == "collection" ? "collections" : "tags";
            var names = new List<(string Id,string Name)>();
            query.Parameters.Clear();
            query.Parameters.AddWithValue("$type",type);
            query.CommandText = $"SELECT o.id,o.name FROM {table} o WHERE NOT EXISTS " +
                "(SELECT 1 FROM deleted_objects d WHERE d.object_type=$type AND d.id=o.id) ORDER BY o.rowid";
            using (var rows = query.ExecuteReader())
                while (rows.Read()) names.Add((rows.GetString(0),rows.GetString(1)));
            names.AddRange(objects.Select(item => (item.Id, Identity(type,item.Id)!.Name)));
            foreach (var item in objects)
            {
                var name = Identity(type,item.Id)!.Name;
                var occupant = names.Find(other => other.Id != item.Id && SameName(other.Name,name,historical:false));
                if (occupant.Id != null)
                    conflicts.Add(new("name:" + type + ":" + item.Id, "name-conflict", "name-in-use", false,
                        type, item.Id, name, OccupantId:occupant.Id, OccupantName:occupant.Name));
            }
        }

        RestoreRelationDetail Relation(DeleteChange change)
        {
            var target = change.CollectionId ?? change.TagId;
            return new(change.RelationType, change.ResourceId, Identity("resource", change.ResourceId)?.Name ?? change.ResourceId,
                target, target == null ? null : Identity(change.RelationType, target)?.Name ?? target,
                change.Position ?? change.PreviousPosition);
        }

        foreach (var change in priorChanges)
        {
            var link = Relation(change);
            var key = RestoreKey(change);
            var position = change.PreviousPosition;
            query.Parameters.Clear();
            query.Parameters.AddWithValue("$resource", change.ResourceId);
            if (link.TargetId != null) query.Parameters.AddWithValue("$target", link.TargetId);
            query.CommandText = change.RelationType switch {
                "collection" => "SELECT active,version FROM memberships WHERE resource_id=$resource AND collection_id=$target",
                "tag" => "SELECT active,version FROM resource_tags WHERE resource_id=$resource AND tag_id=$target",
                "inbox" => "SELECT active,version FROM inbox WHERE resource_id=$resource",
                _ => "SELECT position,version FROM pins WHERE resource_id=$resource"
            };
            int? current;
            bool active;
            using (var row = query.ExecuteReader())
            {
                var found = row.Read();
                current = found ? row.GetInt32(1) : null;
                active = found && (change.RelationType == "pin" ? !row.IsDBNull(0) : row.GetBoolean(0));
            }

            if (change.RelationType != "pin" && current == null)
                missing.Add(new(key, link.RelationType, link.ResourceId, link.ResourceTitle, link.TargetId, link.TargetName, "relation-missing"));
            else if (current != change.Version || active || change.RelationType == "pin" && position is not > 0)
                conflicts.Add(new(key, change.RelationType == "pin" ? "pin-version" : "relation-version",
                    "relation-changed", false, "resource", link.ResourceId, link.ResourceTitle,
                    link.TargetId, link.TargetName, change.Version, current, position));
            else if (type != "resource" && Identity("resource", link.ResourceId)?.DeleteOperation != null ||
                link.TargetId != null && type != change.RelationType && Identity(change.RelationType, link.TargetId)?.DeleteOperation != null)
                missing.Add(new(key, link.RelationType, link.ResourceId, link.ResourceTitle, link.TargetId, link.TargetName, "endpoint-deleted"));
            else candidates.Add(change with { Active = true, Version = change.Version + 1, Position = position, PreviousPosition = null });
        }

        var occupied = new Dictionary<int,string>();
        if (candidates.Any(change => change.RelationType == "pin"))
        {
            query.Parameters.Clear();
            query.CommandText = "SELECT p.position,p.resource_id FROM pins p WHERE p.position IS NOT NULL " +
                "AND NOT EXISTS(SELECT 1 FROM deleted_objects d WHERE d.object_type='resource' AND d.id=p.resource_id)";
            using var rows = query.ExecuteReader();
            while (rows.Read()) occupied.Add(rows.GetInt32(0), rows.GetString(1));
        }
        var pinConflicts = PinConflicts(candidates, occupied.ContainsKey);
        var contenders = candidates.Where(change => change.RelationType == "pin").ToLookup(change => change.Position);
        foreach (var change in candidates)
        {
            var key = RestoreKey(change);
            if (!pinConflicts.TryGetValue(key, out var category)) continue;
            var position = change.Position!.Value;
            var occupantId = occupied.GetValueOrDefault(position);
            var occupant = occupantId == null ? null : Identity("resource", occupantId);
            var peers = occupantId == null ? contenders[position].Where(peer => peer.ResourceId != change.ResourceId).ToArray() : null;
            conflicts.Add(new(key, category, category == "pin-occupied" ? "position-occupied" : "position-contested",
                true, "resource", change.ResourceId, Identity("resource",change.ResourceId)?.Name ?? change.ResourceId,
                ExpectedVersion:change.Version - 1, CurrentVersion:change.Version - 1, Position:position,
                OccupantId:occupantId, OccupantName:occupant?.Name, OccupantUrl:occupant?.Url,
                PeerIds:peers?.Select(peer => peer.ResourceId).ToArray(),
                PeerNames:peers?.Select(peer => Identity("resource",peer.ResourceId)?.Name ?? peer.ResourceId).ToArray()));
        }
        var changes = candidates.Where(change => !pinConflicts.ContainsKey(RestoreKey(change))).ToArray();
        var payload = JsonSerializer.SerializeToUtf8Bytes(new {
            command.Kind, command.ObjectType, command.TargetIds, command.TargetVersions,
            command.OriginalId, command.OriginalIds, objects, changes, candidates, details, missing, conflicts
        }, DeletionJson);
        var preview = Convert.ToHexString(SHA256.HashData(payload));
        return new RestorePreview(preview, command.Kind, type, ids, versions, [.. objects],
            changes, objects.Count + changes.Length, missing.Select(item => item.Key).ToArray(),
            conflicts.Select(item => item.Key).ToArray(), [.. details], changes.Select(Relation).ToArray(),
            [.. missing], [.. conflicts]) { Candidates = [.. candidates] };
    }

    static void ApplyRestore(SqliteCommand query, DeleteCommand command, RestorePreview plan)
    {
        foreach (var item in plan.Objects)
        {
            query.Parameters.Clear();
            query.CommandText = "DELETE FROM deleted_objects WHERE object_type=$type AND id=$id";
            query.Parameters.AddWithValue("$type", item.ObjectType);
            query.Parameters.AddWithValue("$id", item.Id);
            if (query.ExecuteNonQuery() != 1) throw new InvalidDataException();
        }
        foreach (var change in plan.Changes)
        {
            query.Parameters.Clear();
            if (change.RelationType == "collection")
            {
                query.CommandText = "UPDATE memberships SET active=1,version=$version " +
                    "WHERE resource_id=$resource AND collection_id=$target AND active=0 AND version=$prior";
                query.Parameters.AddWithValue("$target", change.CollectionId!);
            }
            else if (change.RelationType == "tag")
            {
                query.CommandText = "UPDATE resource_tags SET active=1,version=$version " +
                    "WHERE resource_id=$resource AND tag_id=$target AND active=0 AND version=$prior";
                query.Parameters.AddWithValue("$target", change.TagId!);
            }
            else if (change.RelationType == "inbox")
            {
                query.CommandText = "UPDATE inbox SET active=1,version=$version WHERE resource_id=$resource AND active=0 AND version=$prior";
            }
            else
            {
                query.CommandText = "UPDATE pins SET position=$position,version=$version WHERE resource_id=$resource AND position IS NULL AND version=$prior";
                query.Parameters.AddWithValue("$position", change.Position!.Value);
            }
            query.Parameters.AddWithValue("$resource", change.ResourceId);
            query.Parameters.AddWithValue("$prior", change.Version - 1);
            query.Parameters.AddWithValue("$version", change.Version);
            if (query.ExecuteNonQuery() != 1) throw new InvalidDataException();
        }
    }

    static bool ValidUndo(DeleteCommand command, bool checkOnly, string kind)
    {
        if (command.Kind != kind || command.Op == Guid.Empty || command.OriginalId is not Guid original ||
            original == Guid.Empty || command.OriginalIds != null || command.SkipConflicts != null || command.ObjectType is not ("resource" or "collection" or "tag") ||
            command.TargetIds is not { Length: > 0 } ids || ids.Any(string.IsNullOrEmpty) ||
            ids.Distinct(StringComparer.Ordinal).Count() != ids.Length ||
            command.TargetVersions is not { Length: > 0 } versions || versions.Length != ids.Length ||
            versions.Any(v => v < 1)) return false;
        return checkOnly || command.Preview == null;
    }

    static bool ValidRestore(DeleteCommand command, bool preview)
    {
        if (command.Kind != "restore" || command.ObjectType is not ("resource" or "collection" or "tag") ||
            command.TargetIds is not { Length: > 0 } ids || ids.Any(string.IsNullOrEmpty) ||
            ids.Distinct(StringComparer.Ordinal).Count() != ids.Length ||
            command.TargetVersions is not { Length: > 0 } versions || versions.Length != ids.Length ||
            versions.Any(v => v < 1)) return false;
        if (!ValidOriginals(command, ids.Length) || !ValidSkips(command.SkipConflicts)) return false;
        return preview
            ? command.Op == Guid.Empty && command.Preview == null && command.SkipConflicts == null
            : command.Op != Guid.Empty && !string.IsNullOrEmpty(command.Preview);
    }

    public IResult UndoDelete(DeleteCommand command, bool checkOnly = false)
    {
        if (!ValidUndo(command, checkOnly, "undo-delete")) return InvalidDelete();
        lock (gate)
        {
            using var tx = db.BeginTransaction(deferred: true);
            using var query = db.CreateCommand();
            query.Transaction = tx;
            var fingerprint = DeletionFingerprint(command);
            query.Parameters.AddWithValue("$op", command.Op.ToString());
            query.CommandText = "SELECT fingerprint,result FROM receipts WHERE op=$op";
            using (var prior = query.ExecuteReader())
            {
                if (prior.Read())
                {
                    if (!fingerprint.SequenceEqual((byte[])prior[0])) return Results.Conflict(new { state = "mismatch" });
                    return Results.Ok(JsonSerializer.Deserialize<DeleteReceipt>(prior.GetString(1)));
                }
            }
            if (checkOnly) return Results.NotFound();
            if (!undoableDeletes.TryGetValue(command.OriginalId!.Value, out var created) ||
                DateTime.UtcNow - created > TimeSpan.FromMinutes(10))
                return Results.Conflict(new { state = "expired" });
            var original = ReadDeleteReceipt(query, command.OriginalId.Value);
            if (original == null || original.Kind != "delete" ||
                !command.TargetIds!.SequenceEqual(original.Command.TargetIds!) ||
                !command.TargetVersions!.SequenceEqual(original.Command.TargetVersions!)) return Results.Conflict(new { state = "conflict" });
            var plan = BuildRestorePreview(query, command, new() { [original.Op] = original });
            if (plan.Conflicts.Length != 0 || plan.MissingRelations.Length != 0)
                return Results.Conflict(new { state = "conflict" });
            ApplyRestore(query, command, plan);
            var objects = plan.Objects;
            var receipt = new DeleteReceipt(command.Op, "undo-delete", command, objects, plan.Changes, plan.Changed);
            query.Parameters.Clear();
            query.CommandText = "INSERT INTO receipts(op,fingerprint,result) VALUES($op,$hash,$result)";
            query.Parameters.AddWithValue("$op", command.Op.ToString());
            query.Parameters.AddWithValue("$hash", fingerprint);
            query.Parameters.AddWithValue("$result", JsonSerializer.Serialize(receipt, DeletionJson));
            query.ExecuteNonQuery();
            Commit(tx);
            undoableDeletes.Remove(command.OriginalId.Value);
            return Results.Ok(receipt);
        }
    }

    public IResult PreviewRestore(DeleteCommand command)
    {
        if (!ValidRestore(command, true))
            return InvalidDelete();
        lock (gate)
        {
            using var query = db.CreateCommand();
            var originals = ReadRestoreOriginals(query, command);
            if (command.OriginalId is Guid original)
            {
                if (originals[original] == null) return Results.NotFound();
                if (originals[original]!.Kind != "delete") return Results.Conflict(new { state = "conflict" });
            }
            return Results.Ok(BuildRestorePreview(query, command, originals));
        }
    }

    static Dictionary<Guid,DeleteReceipt?> ReadRestoreOriginals(SqliteCommand query, DeleteCommand command) =>
        (command.OriginalIds ?? [command.OriginalId!.Value]).Distinct().ToDictionary(op => op, op => ReadDeleteReceipt(query, op));

    public IResult Restore(DeleteCommand command, bool checkOnly = false)
    {
        if (!ValidRestore(command, false))
            return InvalidDelete();
        lock (gate)
        {
            using var tx = db.BeginTransaction(deferred: true);
            using var query = db.CreateCommand();
            query.Transaction = tx;
            var fingerprint = DeletionFingerprint(command);
            query.Parameters.AddWithValue("$op", command.Op.ToString());
            query.CommandText = "SELECT fingerprint,result FROM receipts WHERE op=$op";
            using (var prior = query.ExecuteReader())
            {
                if (prior.Read())
                {
                    if (!fingerprint.SequenceEqual((byte[])prior[0])) return Results.Conflict(new { state = "mismatch" });
                    return Results.Ok(JsonSerializer.Deserialize<DeleteReceipt>(prior.GetString(1)));
                }
            }
            if (checkOnly) return Results.NotFound();
            var originals = ReadRestoreOriginals(query, command);
            if (command.OriginalId is Guid original && originals[original] == null) return Results.NotFound();
            var plan = BuildRestorePreview(query, command, originals);
            if (plan.Preview != command.Preview)
                return Results.Conflict(new { state = "stale" });
            var pinConflicts = plan.ConflictDetails.Where(item => item.Resolvable).ToDictionary(item => item.Key, item => item.Category);
            if (!ResolveRestorePins(plan.Candidates, pinConflicts, command.SkipConflicts, out var changes, out var unresolved))
                return InvalidDelete();
            var remaining = plan.ConflictDetails.Where(item => !item.Resolvable || unresolved.Contains(item.Key)).Select(item => item.Key).ToArray();
            if (remaining.Length != 0) return Results.Conflict(new { state = "conflict", conflicts = remaining });
            plan = plan with { Changes = changes, Changed = plan.Objects.Length + changes.Length };
            ApplyRestore(query, command, plan);
            var receipt = new DeleteReceipt(command.Op, "restore", command, plan.Objects, plan.Changes,
                plan.Changed, plan.MissingRelations);
            query.Parameters.Clear();
            query.CommandText = "INSERT INTO receipts(op,fingerprint,result) VALUES($op,$hash,$result)";
            query.Parameters.AddWithValue("$op", command.Op.ToString());
            query.Parameters.AddWithValue("$hash", fingerprint);
            query.Parameters.AddWithValue("$result", JsonSerializer.Serialize(receipt, DeletionJson));
            query.ExecuteNonQuery();
            Commit(tx);
            foreach (var op in originals.Keys) undoableDeletes.Remove(op);
            return Results.Ok(receipt);
        }
    }

    public IResult CheckDelete(DeleteCommand command) => command.Kind switch {
        "delete" => Delete(command, true),
        "undo-delete" => UndoDelete(command, true),
        _ => Results.BadRequest(new { state = "invalid" })
    };

    public IResult CheckRestore(DeleteCommand command) => Restore(command, true);
}
