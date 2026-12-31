using Microsoft.Data.Sqlite;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record SnapshotRequest(string Id, string? Preview = null);
record Snapshot(string Id, DateTime CreatedAt, string Reason, long SizeBytes);
record LibraryCounts(int Resources, int Collections, int Tags, int RecycleBin);

sealed partial class Library
{
    // Web recovery records belong to one live library, even when the host survives a restore.
    string generation = "";
    long revision;
    readonly byte[] planKey = RandomNumberGenerator.GetBytes(32);

    string PlanDigest<T>(T plan) => Convert.ToHexStringLower(HMACSHA256.HashData(planKey,
        JsonSerializer.SerializeToUtf8Bytes(new {generation,plan})));

    public IResult LibraryGeneration()
    {
        lock (gate) return Results.Ok(new {generation});
    }

    // Called under gate. Receipt-only commits do not change either library view.
    void Commit(SqliteTransaction transaction, bool changed = true)
    {
        transaction.Commit();
        if (changed) revision++;
    }

    public IResult LibraryChanges()
    {
        lock (gate)
        {
            var (iconRevision,iconChanges) = SiteIcons.Changes();
            return Results.Ok(new {generation,revision,iconRevision,iconChanges});
        }
    }

    // Bind each materialized list to its own read, even when another client
    // commits between the active list and the recycle bin requests.
    public IResult ReadVersioned(HttpResponse response, Func<IResult> read)
    {
        lock (gate)
        {
            var result = read();
            if (generation.Length!=0) response.Headers["Foltide-Generation"] = generation;
            response.Headers["Foltide-Revision"] = revision.ToString(System.Globalization.CultureInfo.InvariantCulture);
            response.Headers["Foltide-Icon-Revision"] = SiteIcons.Revision.ToString(System.Globalization.CultureInfo.InvariantCulture);
            return result;
        }
    }

    public IResult InGeneration(HttpRequest request, Func<IResult> execute)
    {
        lock (gate)
        {
            if (request.Headers["Foltide-Generation"].ToString()!=generation)
                return Results.Conflict(new {state="library-replaced"});
            return execute();
        }
    }

    string DataDirectory => Path.GetDirectoryName(instance.Name)!;
    string SnapshotDirectory => CheckedDirectory(Path.Combine(DataDirectory, "snapshots"));
    string StagingPath() => Path.Combine(DataDirectory, Guid.NewGuid().ToString("N") + ".new");

    static void RemoveTemporary(string path)
    {
        try { File.Delete(path); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    }

    static void RemoveStaging(string path)
    {
        foreach (var suffix in new[] { "", "-wal", "-shm", "-journal" }) RemoveTemporary(path + suffix);
    }

    static LibraryCounts Counts(SqliteConnection connection)
    {
        using var query = connection.CreateCommand();
        query.CommandText = """
            SELECT (SELECT count(*) FROM resources)-(SELECT count(*) FROM deleted_objects WHERE object_type='resource'),
                   (SELECT count(*) FROM collections)-(SELECT count(*) FROM deleted_objects WHERE object_type='collection'),
                   (SELECT count(*) FROM tags)-(SELECT count(*) FROM deleted_objects WHERE object_type='tag'),
                   (SELECT count(*) FROM deleted_objects)
            """;
        using var row = query.ExecuteReader();
        if (!row.Read()) throw new InvalidDataException();
        return new(row.GetInt32(0),row.GetInt32(1),row.GetInt32(2),row.GetInt32(3));
    }

    static void Standalone(SqliteConnection connection)
    {
        // SQLite must checkpoint successfully before any sidecar can be discarded.
        using var command = connection.CreateCommand();
        command.CommandText = "PRAGMA journal_mode=DELETE";
        if (command.ExecuteScalar() as string != "delete") throw new IOException();
    }

    static LibraryCounts VerifyCopy(string path)
    {
        using var copy = Open(path);
        using var check = copy.CreateCommand();
        check.CommandText = "PRAGMA trusted_schema=OFF";
        check.ExecuteNonQuery();
        // Reject non-v3 and noncanonical files before EnsureSchema could migrate them.
        Verify(check,3);
        EnsureSchema(copy,path);
        Standalone(copy);
        return Counts(copy);
    }

    LibraryCounts OnlineCopy(string path)
    {
        File.Open(path,FileMode.CreateNew).Dispose();
        using (var target = Open(path)) db.BackupDatabase(target);
        return VerifyCopy(path);
    }

    Snapshot Protect(string reason)
    {
        var id = Guid.NewGuid().ToString("N");
        var path = Path.Combine(SnapshotDirectory, $"{id}.{reason}.sqlite3");
        var temp = path + ".new";
        try
        {
            OnlineCopy(temp);
            File.Move(temp,path);
            var file = new FileInfo(path);
            return new(id,file.CreationTimeUtc,reason,file.Length);
        }
        finally { RemoveStaging(temp); }
    }

    IEnumerable<Snapshot> SnapshotList()
    {
        foreach (var file in new DirectoryInfo(SnapshotDirectory).EnumerateFiles("*.sqlite3"))
        {
            var parts = file.Name.Split('.');
            if (parts.Length != 3 || !Guid.TryParseExact(parts[0],"N",out _) ||
                parts[1] is not ("manual" or "pre-import" or "pre-restore" or "pre-purge" or "pre-mcp") ||
                file.Attributes.HasFlag(FileAttributes.ReparsePoint)) continue;
            yield return new(parts[0],file.CreationTimeUtc,parts[1],file.Length);
        }
    }

    public IResult Snapshots()
    {
        lock (gate) return Results.Ok(SnapshotList().OrderByDescending(x=>x.CreatedAt).ToArray());
    }

    public IResult ManualSnapshot()
    {
        lock (gate) return Results.Ok(Protect("manual"));
    }

    record ActiveEntry(string Address, string Name, string Signature);
    record RestoreChanges(List<string> Removed, List<string> Reverted, List<string> Restored);

    static Dictionary<string,ActiveEntry> ActiveEntries(SqliteConnection connection)
    {
        using var query = connection.CreateCommand();
        var state = ReadOrganization(query);
        var collections = state.Memberships.Values.Where(x=>x.Active)
            .ToLookup(x=>x.ResourceId,x=>state.Collections[x.CollectionId!]);
        var tags = state.ResourceTags.Values.Where(x=>x.Active)
            .ToLookup(x=>x.ResourceId,x=>state.Tags[x.TagId!]);
        query.CommandText = Projection +
            " WHERE NOT EXISTS (SELECT 1 FROM deleted_objects d WHERE d.object_type='resource' AND d.id=resources.id)" +
            " ORDER BY created DESC,id";
        var entries = new Dictionary<string,ActiveEntry>();
        using var rows = query.ExecuteReader();
        while (rows.Read())
        {
            var item = Read(rows);
            var id = item.Id;
            var key = ResourceAddress.ComparisonKey(rows.GetString(15));
            var name = item.Title.EnumerateRunes().Any(Visible) ? item.Title : item.Url;
            // Compare visible values, excluding timestamps, revision counters and inactive edges.
            var signature = Digest(JsonSerializer.SerializeToUtf8Bytes(new {
                item.Title,item.Url,item.Description,item.Note,item.SourceName,item.SourceUrl,
                collections=collections[id].OrderBy(c=>c.Id,StringComparer.Ordinal)
                    .Select(c=>new {c.Id,c.Name,c.Icon,c.Color}),
                tags=tags[id].OrderBy(t=>t.Id,StringComparer.Ordinal).Select(t=>new {t.Id,t.Name}),
                pin=state.Pins.GetValueOrDefault(id)?.Position,
                inbox=state.Inbox.GetValueOrDefault(id)?.Active==true
            }));
            entries.Add(id,new(key,name,signature));
        }
        return entries;
    }

    RestoreChanges CompareActive(string verifiedPath)
    {
        using var copy = Open(verifiedPath);
        var before = ActiveEntries(db);
        var after = ActiveEntries(copy);
        var changes = new RestoreChanges([],[],[]);
        // Match stable IDs first, even when edited addresses have moved. A fallback
        // match must be unique in both libraries. Never collapse ambiguous legacy keys.
        var byAddress = before.ToLookup(x=>x.Value.Address);
        var incoming = after.Values.ToLookup(x=>x.Address);
        var paired = new HashSet<string>();
        foreach (var (id,item) in after)
        {
            var prior = id;
            if (!before.ContainsKey(id))
            {
                var matches = byAddress[item.Address];
                if (matches.Count()!=1 || incoming[item.Address].Count()!=1 || after.ContainsKey(matches.First().Key))
                {
                    changes.Restored.Add(item.Name);
                    continue;
                }
                prior = matches.First().Key;
            }
            paired.Add(prior);
            if (before[prior].Signature!=item.Signature || prior!=id) changes.Reverted.Add(item.Name);
        }
        foreach (var (id,item) in before)
            if (!paired.Contains(id)) changes.Removed.Add(item.Name);
        return changes;
    }

    // All library writes append a receipt. Counts alone miss edits or a swap of equal-sized sets.
    string ReplacementPlan(string source, string digest, LibraryCounts currentCounts)
    {
        using var query = db.CreateCommand();
        query.CommandText = "SELECT op FROM receipts ORDER BY rowid DESC LIMIT 1";
        var latest = query.ExecuteScalar() as string;
        return PlanDigest(new {source,digest,currentCounts,latest});
    }

    public IResult RestoreSnapshot(SnapshotRequest request, bool restore)
    {
        if (restore && string.IsNullOrWhiteSpace(request.Preview)) return Results.BadRequest();
        lock (gate)
        {
            var snapshot = SnapshotList().SingleOrDefault(x=>x.Id==request.Id);
            if (snapshot == null) return Results.BadRequest(new {error="找不到本地快照。",errorCode="snapshots.not_found"});
            var temp = StagingPath();
            try
            {
                File.Copy(Path.Combine(SnapshotDirectory,$"{snapshot.Id}.{snapshot.Reason}.sqlite3"),temp);
                string digest;
                using (var input = File.OpenRead(temp)) digest = Convert.ToHexStringLower(SHA256.HashData(input));
                LibraryCounts counts;
                try { counts = VerifyCopy(temp); }
                catch (Exception e) when (InvalidCopy(e))
                {
                    return Results.BadRequest(new {error="快照完整性校验失败。",errorCode="snapshots.integrity_failed"});
                }
                var currentCounts = Counts(db);
                var preview = ReplacementPlan(snapshot.Id,digest,currentCounts);
                if (!restore) return Results.Ok(new {snapshot.CreatedAt,counts,currentCounts,includePreferences=false,
                    preview,changes=CompareActive(temp)});
                return request.Preview!=preview ? Stale() : ReplaceLibrary(temp,null);
            }
            finally { RemoveStaging(temp); }
        }
    }

    static bool InvalidCopy(Exception error) => error is not (OutOfMemoryException or UnauthorizedAccessException or IOException)
        || error is EndOfStreamException;

    SqliteConnection Reopen(string path)
    {
        var opened = Open(path);
        try
        {
            EnsureSchema(opened,path);
            return opened;
        }
        catch { opened.Dispose(); throw; }
    }

    // Call only under gate, with a closed and independently verified staging file.
    IResult ReplaceLibrary(string temp, Preferences? preferences)
    {
        var protection = Protect("pre-restore");
        var live = Path.Combine(DataDirectory,"library.sqlite3");
        var rollback = StagingPath();
        // Invalidate pending extension writes before the replacement can become
        // visible. A later rollback may require review but cannot replay into another library.
        RotateExtensionScope();
        Standalone(db);
        db.Dispose();
        var replaced = false;
        try
        {
            File.Delete(live + "-wal");
            File.Delete(live + "-shm");
            File.Replace(temp,live,rollback);
            replaced = true;
            db = Reopen(live);
            if (preferences != null) WritePreferences(preferences);
        }
        catch
        {
            db.Dispose();
            if (replaced) File.Move(rollback,live,overwrite:true);
            db = Reopen(live);
            throw;
        }
        undoableDeletes.Clear();
        generation = Guid.NewGuid().ToString();
        revision++;
        RemoveTemporary(rollback);
        return Results.Ok(new { restored=true, protection });
    }
}
