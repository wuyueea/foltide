using System.Globalization;
using Microsoft.Data.Sqlite;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

sealed partial class Library : IDisposable
{
    readonly FileStream instance;
    SqliteConnection db;
    readonly object gate = new();
    public SiteIcons SiteIcons { get; }

    static string DevelopmentDirectory(string name)
    {
        var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Foltide.Dev");
        var folder = name == "development" ? "data" : Path.Combine("tests", Guid.ParseExact(name, "D").ToString());
        var directory = CheckedDirectory(root);
        foreach (var part in folder.Split(Path.DirectorySeparatorChar))
            directory = CheckedDirectory(Path.Combine(directory,part));

        return directory;
    }

    static string CustomDirectory(string path)
    {
        if (!Path.IsPathFullyQualified(path)) throw new ArgumentException();
        var directory = new DirectoryInfo(path);
        if (directory.Parent == null) throw new ArgumentException();
        var parts = new Stack<string>();
        for (var part = directory; part.Parent != null; part = part.Parent)
            parts.Push(part.FullName);
        foreach (var part in parts) CheckedDirectory(part);
        return directory.FullName;
    }

    public Library(string name, bool create, bool custom = false)
    {
        var directory = custom ? CustomDirectory(name) : DevelopmentDirectory(name);
        var path = Path.Combine(directory, "library.sqlite3");
        instance = File.Open(Path.Combine(directory, "instance.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
        if (create)
        {
            if (File.Exists(path)) throw new IOException();
            Initialize(path);
        }
        if (File.GetAttributes(path).HasFlag(FileAttributes.ReparsePoint)) throw new IOException();
        db = Open(path);
        EnsureSchema(db, path);
        SiteIcons = new(directory,new SiteIconDownload(IconProxyMode),TimeProvider.System);
    }

    SiteIconProxyMode IconProxyMode()
    {
        // An unreadable preference must not silently change a direct-only request to system proxy.
        lock (gate)
        {
            try { return VerifiedPreferences().EffectiveSiteIconProxy()=="direct" ? SiteIconProxyMode.Direct : SiteIconProxyMode.System; }
            catch (Exception e) when (e is JsonException or UnauthorizedAccessException)
            {
                throw new InvalidDataException("无法读取站标获取网络设置。",e);
            }
        }
    }

    const string Columns = """
        id TEXT PRIMARY KEY NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL,
        created TEXT NOT NULL, version INTEGER NOT NULL, address_key TEXT NOT NULL UNIQUE
        """;
    const string Resources = "CREATE TABLE resources (" + Columns + ") STRICT";
    const string Receipts = """
        CREATE TABLE receipts (
            op TEXT PRIMARY KEY NOT NULL, fingerprint BLOB NOT NULL, result TEXT NOT NULL
        ) STRICT
        """;
    static readonly string[] Extras = [
        "description TEXT NOT NULL DEFAULT ''", "note TEXT NOT NULL DEFAULT ''",
        "source_name TEXT NOT NULL DEFAULT ''", "source_url TEXT NOT NULL DEFAULT ''",
        "title_v INTEGER NOT NULL DEFAULT 1", "url_v INTEGER NOT NULL DEFAULT 1",
        "description_v INTEGER NOT NULL DEFAULT 1", "note_v INTEGER NOT NULL DEFAULT 1",
        "source_name_v INTEGER NOT NULL DEFAULT 1", "source_url_v INTEGER NOT NULL DEFAULT 1"
    ];
    static readonly string AddEditingFields = string.Concat(Extras.Select(column =>
        $"ALTER TABLE resources ADD COLUMN {column};"));

    static void ValidateLegacyDeletedObjects(SqliteCommand check)
    {
        check.CommandText = "PRAGMA table_info(deleted_objects)";
        var columns = new HashSet<string>(StringComparer.Ordinal);
        using (var rows = check.ExecuteReader())
        {
            while (rows.Read()) columns.Add(rows.GetString(1));
        }
        if (!new[] { "object_type", "id", "version", "deleted_at", "operation" }
            .All(columns.Contains)) throw new InvalidDataException();

        check.CommandText = "SELECT object_type,id,version,deleted_at,operation FROM deleted_objects";
        var identities = new HashSet<(string Type,string Id)>();
        using var markers = check.ExecuteReader();
        while (markers.Read())
        {
            var type = markers.GetString(0);
            var id = markers.GetString(1);
            var version = markers.GetInt32(2);
            var deletedAt = markers.GetString(3);
            var operation = markers.GetString(4);
            if (type is not ("resource" or "collection" or "tag") ||
                string.IsNullOrEmpty(id) || version < 1 || string.IsNullOrEmpty(deletedAt) ||
                !Guid.TryParseExact(operation,"D",out var op) || op == Guid.Empty ||
                operation != op.ToString() ||
                !identities.Add((type,id))) throw new InvalidDataException();
        }
    }

    static string SchemaTokens(string sql) => string.Join(" ",
        System.Text.RegularExpressions.Regex.Matches(sql, @"\w+|'[^']*'|\S").Select(m => m.Value));

    static bool IsCanonicalDeletedObjects(SqliteCommand check)
    {
        check.Parameters.Clear();
        check.CommandText = "SELECT sql FROM sqlite_schema WHERE type='table' AND name='deleted_objects'";
        return check.ExecuteScalar() is string sql &&
            SchemaTokens(sql) == SchemaTokens(OrganizationTables[0]);
    }

    static void EnsureSchema(SqliteConnection connection, string path)
    {
        using var tx = connection.BeginTransaction();
        using var check = connection.CreateCommand();
        check.Transaction = tx;
        check.CommandText = "PRAGMA user_version";
        var version = Convert.ToInt32(check.ExecuteScalar());
        if (version is not (1 or 2 or 3)) throw new InvalidDataException();
        check.CommandText = "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='deleted_objects'";
        var hasDeletedObjects = check.ExecuteScalar() is not null;
        if (version == 3)
        {
            if (!hasDeletedObjects)
            {
                check.CommandText = OrganizationTables[0];
                check.ExecuteNonQuery();
            }
            foreach (var index in OrganizationIndexes)
            {
                var name = index.Split(' ',StringSplitOptions.RemoveEmptyEntries)[2];
                check.Parameters.Clear();
                check.CommandText = "SELECT 1 FROM sqlite_schema WHERE type='index' AND name=$name";
                check.Parameters.AddWithValue("$name",name);
                if (check.ExecuteScalar() is null)
                {
                    check.Parameters.Clear();
                    check.CommandText = index;
                    check.ExecuteNonQuery();
                }
            }
            if (hasDeletedObjects && !IsCanonicalDeletedObjects(check))
            {
                ValidateLegacyDeletedObjects(check);
                Verify(check,3,true);
                check.CommandText = RebuildDeletedObjects;
                check.ExecuteNonQuery();
            }
        }
        if (version < 3 && hasDeletedObjects) ValidateLegacyDeletedObjects(check);
        Verify(check, version, version < 3 && hasDeletedObjects);
        if (version < 3)
        {
            // Hold the writer reservation throughout. Read through a separate connection
            // so the online backup includes committed WAL pages and no pending changes.
            var directory = CheckedDirectory(path + ".protection");
            var copy = Path.Combine(directory, $"{Guid.NewGuid()}.v{version}.sqlite3");
            var staging = copy + ".new";
            File.Open(staging, FileMode.CreateNew).Dispose();
            using (var source = Open(path))
            using (var backup = Open(staging))
                source.BackupDatabase(backup);
            using (var backup = Open(staging))
            using (var verify = backup.CreateCommand())
                Verify(verify, version, hasDeletedObjects);
            File.Move(staging, copy);
            var organization = hasDeletedObjects
                ? RebuildDeletedObjects + OrganizationTablesWithoutMarker
                : OrganizationTablesAndIndexes;
            check.CommandText = (version == 1 ? AddEditingFields : "") + organization + ";PRAGMA user_version=3;";
            check.ExecuteNonQuery();
            Verify(check, 3);
        }
        tx.Commit();
    }

    static void Verify(SqliteCommand check, int version, bool allowLegacyMarker = false)
    {
        check.CommandText = "PRAGMA application_id";
        if (Convert.ToInt32(check.ExecuteScalar()) != 0x464F4C54) throw new InvalidDataException();
        check.CommandText = "PRAGMA user_version";
        if (Convert.ToInt32(check.ExecuteScalar()) != version) throw new InvalidDataException();
        // Only accept the shipped definitions, including UNIQUE, STRICT, defaults
        // and collation. Do not execute migrations against extra triggers or views.
        var expected = new HashSet<string> { SchemaTokens(Receipts),
            SchemaTokens(version == 1 ? Resources : CurrentResources) };
        if (version == 3)
        {
            expected.UnionWith(OrganizationTables.Concat(OrganizationIndexes).Select(SchemaTokens));
            if (allowLegacyMarker) expected.Remove(SchemaTokens(OrganizationTables[0]));
        }
        check.CommandText = "SELECT type,name,sql FROM sqlite_schema WHERE sql IS NOT NULL";
        using (var schema = check.ExecuteReader())
        {
            while (schema.Read())
            {
                var type = schema.GetString(0);
                var name = schema.GetString(1);
                var tokens = SchemaTokens(schema.GetString(2));
                // B4 may have created its marker table with an older definition.
                // It is rebuilt in the same transaction, so accept only that
                // table during the validation pass. Its schema is validated separately.
                if (allowLegacyMarker && type == "table" && name == "deleted_objects") continue;
                if (!expected.Remove(tokens)) throw new InvalidDataException();
            }
            if (expected.Count != 0) throw new InvalidDataException();
        }
        check.CommandText = "PRAGMA integrity_check";
        if (check.ExecuteScalar() as string != "ok") throw new InvalidDataException();
        check.CommandText = "PRAGMA foreign_key_check";
        if (check.ExecuteScalar() != null) throw new InvalidDataException();
        var purged = VerifyHistory(check, version);
        if (version == 3) VerifyGrouping(check,purged);
    }

    static Dictionary<string,(long Row,int Version)> VerifyHistory(SqliteCommand check, int version)
    {
        Dictionary<string,(long Row,int Version)> purged = version == 3 ? VerifyPurges(check) : new();
        // A structurally intact database can still contain unreadable snapshots.
        // Preserve legacy address spelling, including addresses now rejected on input.
        var items = new Dictionary<string,Resource>();
        check.CommandText = version == 1 ? "SELECT id,url,title,created,version,address_key FROM resources" : Projection;
        using (var rows = check.ExecuteReader())
        {
            while (rows.Read())
            {
                Resource item = version == 1
                    ? new(rows.GetString(0),rows.GetString(1),rows.GetString(2),rows.GetString(3),rows.GetInt32(4))
                    : Read(rows);
                if (string.IsNullOrWhiteSpace((string)rows["address_key"]) ||
                    string.IsNullOrEmpty(item.Id) || string.IsNullOrEmpty(item.Url) ||
                    string.IsNullOrEmpty(item.Title) || !DateTimeOffset.TryParse(item.Created,CultureInfo.InvariantCulture,
                        DateTimeStyles.None,out _) || item.Version < 1 ||
                    item.Versions?.Values.Any(v => v < 1 || v > item.Version) == true)
                    throw new InvalidDataException();
                if (purged.ContainsKey(item.Id)) throw new InvalidDataException();
                items.Add(item.Id,item);
            }
        }
        // Retain one value per superseded field version only during this check.
        var history = new Dictionary<(string Id,string Field,int Version),string>();
        var firstSaves = new HashSet<string>();
        // For purged IDs use the last recorded snapshot as the historical comparison
        // point. Still check the fingerprint, field versions and edit on every receipt.
        check.CommandText = "SELECT op,fingerprint,result,rowid FROM receipts ORDER BY rowid DESC";
        using var records = check.ExecuteReader();
        while (records.Read())
        {
            // All commands look up the canonical text using SQLite's binary comparison.
            var key = records.GetString(0);
            var op = Guid.ParseExact(key,"D");
            if (op == Guid.Empty || key != op.ToString()) throw new InvalidDataException();
            var hash = (byte[])records[1];
            var json = records.GetString(2);
            if (version == 3 && hash.Length == 33 && hash[0] == 4) continue;
            if (version == 3 && hash.Length == 33 && hash[0] == 5)
            {
                VerifyTagMergeReceipt(op,hash,json);
                continue;
            }
            if (version == 3 && hash.Length == 33 && hash[0] == 2)
            {
                VerifyGroupingReceipt(op,hash,json);
                continue;
            }
            if (hash.Length == 33 && hash[0] == 3)
            {
                VerifyDeletionReceipt(op,hash,json);
                continue;
            }
            if (hash.Length == 33 && hash[0] >= 2) throw new InvalidDataException();
            Resource prior;
            EditReceipt? edit = null;
            if (hash.Length == 32)
            {
                var capture = JsonSerializer.Deserialize<Receipt>(json)!;
                prior = capture.Item;
                if (capture.Op != op || capture.Changed is not (0 or 1) ||
                    string.IsNullOrEmpty(prior.Title) || string.IsNullOrEmpty(prior.Url) ||
                    (capture.Changed == 1 && (prior.Version != 1 || !firstSaves.Add(prior.Id) ||
                        !hash.SequenceEqual(SHA256.HashData(Encoding.UTF8.GetBytes(prior.Url))))))
                    throw new InvalidDataException();
                if (version == 1 || prior.Versions is null)
                {
                    // Missing and explicit null deserialize alike. Only the original
                    // five-field capture may omit the entire set of counters.
                    using var document = JsonDocument.Parse(json);
                    var names = document.RootElement.GetProperty("Item").EnumerateObject().Select(p => p.Name);
                    if (!names.Order(StringComparer.Ordinal).SequenceEqual(["Created","Id","Title","Url","Version"]))
                        throw new InvalidDataException();
                }
            }
            else
            {
                edit = JsonSerializer.Deserialize<EditReceipt>(json)!;
                prior = edit.Item;
                if (version == 1 || edit.Op != op || edit.Command.Op != op || edit.Command.Id != prior.Id ||
                    edit.Command.Links is { } links && (version != 3 || !ValidLinks(links)) ||
                    !hash.SequenceEqual(EditFingerprint(edit.Command))) throw new InvalidDataException();
            }
            if (purged.TryGetValue(prior.Id,out var purge))
            {
                if (records.GetInt64(3) >= purge.Row || prior.Version > purge.Version) throw new InvalidDataException();
                if (!items.ContainsKey(prior.Id))
                {
                    if (prior.Version != purge.Version) throw new InvalidDataException();
                    items.Add(prior.Id,prior.Versions != null ? prior :
                        prior with {Versions=Fields.Keys.ToDictionary(field=>field,_=>1)});
                }
            }
            if (!items.TryGetValue(prior.Id,out var current) || prior.Created != current.Created ||
                prior.Version < 1 || prior.Version > current.Version ||
                ((version == 1 || prior.Version == current.Version) &&
                 (prior.Url != current.Url || prior.Title != current.Title || prior.Version != current.Version)))
                throw new InvalidDataException();
            if (version >= 2) VerifySnapshot(prior,current,history,edit == null);
            if (edit != null) VerifyEdit(edit);
        }
        return purged;
    }

    static string? FieldValue(Resource item, string field) => field switch {
        "title" => item.Title, "url" => item.Url, "description" => item.Description,
        "note" => item.Note, "sourceName" => item.SourceName, "sourceUrl" => item.SourceUrl,
        _ => throw new InvalidDataException()
    };

    static string EditValue(string field, string raw) => field == "title" ? raw.Trim() : raw;

    static void VerifySnapshot(Resource prior, Resource current,
        Dictionary<(string Id,string Field,int Version),string> history, bool capture)
    {
        // Only a five-field v1 capture can omit counters. Upgrading that record
        // initialized title and URL to field version 1, independent of later edits.
        var legacy = capture && prior.Versions == null;
        if (!legacy && prior.Versions?.Count != Fields.Count) throw new InvalidDataException();
        foreach (var field in Fields.Keys)
        {
            if (legacy && field is not ("title" or "url")) continue;
            var version = legacy ? 1 : prior.Versions!.GetValueOrDefault(field);
            if (version < 1 || version > prior.Version)
                throw new InvalidDataException();
            var latest = current.Versions![field];
            if (latest < version || latest - version > current.Version - prior.Version)
                throw new InvalidDataException();
            var value = FieldValue(prior,field) ?? throw new InvalidDataException();
            if (latest == version)
            {
                if (value != FieldValue(current,field)) throw new InvalidDataException();
                continue;
            }
            var key = (current.Id,field,version);
            if (!history.TryAdd(key,value) && history[key] != value) throw new InvalidDataException();
        }
    }

    static void VerifyEdit(EditReceipt edit)
    {
        var command = edit.Command;
        var versions = edit.Item.Versions!;
        // A superseded field may differ from today's value, but the original
        // command still fixes its result. Read-only conflict choices never advance.
        foreach (var (field,raw) in command.Values)
            if (!command.Versions.ContainsKey(field) || EditValue(field,raw) != FieldValue(edit.Item,field))
                throw new InvalidDataException();
        var changed = 0;
        foreach (var (field,before) in command.Versions)
        {
            if (before < 1 || !versions.TryGetValue(field,out var after)) throw new InvalidDataException();
            if (before == after) continue;
            if (!command.Values.ContainsKey(field) || after - before != 1) throw new InvalidDataException();
            changed++;
        }
        if (edit.Changed != changed) throw new InvalidDataException();
    }

    static string CheckedDirectory(string path)
    {
        if (Directory.CreateDirectory(path).Attributes.HasFlag(FileAttributes.ReparsePoint)) throw new IOException();
        return path;
    }

    static SqliteConnection Open(string path)
    {
        var connection = new SqliteConnection(new SqliteConnectionStringBuilder {
            DataSource = path, Mode = SqliteOpenMode.ReadWrite, Pooling = false, DefaultTimeout = 2, ForeignKeys = true
        }.ToString());
        connection.Open();
        return connection;
    }

    static readonly string CurrentResources =
        $"CREATE TABLE resources ({Columns}, {string.Join(", ", Extras)}) STRICT";

    // Publish the verified database last. A failed preference write must not
    // leave a new library that the next open would mistake for a legacy one.
    void Initialize(string path)
    {
        var staging = path + "." + Guid.NewGuid() + ".new";
        File.Open(staging, FileMode.CreateNew).Dispose();
        try
        {
            using (var connection = Open(staging))
            {
                using var command = connection.CreateCommand();
                command.CommandText = $"BEGIN; {CurrentResources}; {Receipts}; PRAGMA application_id=0x464F4C54; {UpgradeToV3} COMMIT;";
                command.ExecuteNonQuery();
                EnsureSchema(connection,staging);
            }
            WritePreferences(Preferences.NewLibraryDefaults,overwrite:false);
            try { File.Move(staging,path); }
            catch
            {
                RemoveTemporary(PreferencesPath);
                throw;
            }
        }
        finally { RemoveStaging(staging); }
    }

    const string Projection = """
        SELECT id,url,title,created,version,description,note,source_name,source_url,
          title_v,url_v,description_v,note_v,source_name_v,source_url_v,address_key FROM resources
        """;
    static readonly Dictionary<string,string> Fields = new() {
        ["title"]="title", ["url"]="url", ["description"]="description", ["note"]="note",
        ["sourceName"]="source_name", ["sourceUrl"]="source_url"
    };
    static Resource Read(SqliteDataReader row) => new(row.GetString(0),row.GetString(1),row.GetString(2),
        row.GetString(3),row.GetInt32(4),row.GetString(5),row.GetString(6),row.GetString(7),row.GetString(8),
        Fields.Keys.Select((key,i) => (key,version:row.GetInt32(9+i))).ToDictionary(x => x.key,x => x.version));

    static Resource? Find(SqliteCommand command, string condition)
    {
        command.CommandText = Projection + " WHERE " + condition;
        using var rows = command.ExecuteReader();
        return rows.Read() ? Read(rows) : null;
    }

    static bool Visible(Rune rune) =>
        !Rune.IsWhiteSpace(rune) && Rune.GetUnicodeCategory(rune) is not
            (UnicodeCategory.Control or UnicodeCategory.Format or UnicodeCategory.NonSpacingMark or UnicodeCategory.EnclosingMark)
        && rune.Value is not (0x115F or 0x1160 or 0x3164 or 0xFFA0 or 0x2800);

    // Keep the command tag disjoint from v1's 32-byte capture fingerprints.
    static byte[] EditFingerprint(EditCommand edit) =>
        [1, ..SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(new {
            id = edit.Id, versions = edit.Versions.OrderBy(p => p.Key,StringComparer.Ordinal),
            values = edit.Values.OrderBy(p => p.Key,StringComparer.Ordinal), links = edit.Links
        },OrganizationJson))];

    public IResult Edit(EditCommand edit, bool checkOnly = false)
    {
        var (op,id,versions,values,links) = edit;
        if (op == Guid.Empty || string.IsNullOrEmpty(id) || versions is null || values is null ||
            (links == null ? versions.Count == 0 : !ValidLinks(links)) ||
            versions.Any(p => !Fields.ContainsKey(p.Key) || p.Value < 1) ||
            values.Any(p => !versions.ContainsKey(p.Key) || p.Value is null)) return Results.BadRequest();
        lock (gate)
        {
            using var tx = db.BeginTransaction(deferred: true);
            using var command = db.CreateCommand();
            command.Transaction = tx;
            var fingerprint = EditFingerprint(edit);
            command.Parameters.AddWithValue("$op",op.ToString());
            command.CommandText = "SELECT fingerprint,result FROM receipts WHERE op=$op";
            using (var prior = command.ExecuteReader())
            {
                if (prior.Read())
                {
                    if (!fingerprint.SequenceEqual((byte[])prior[0])) return Results.Conflict();
                    return Results.Ok(JsonSerializer.Deserialize<EditReceipt>(prior.GetString(1)));
                }
            }
            command.Parameters.AddWithValue("$id",id);
            var item = Find(command,"id=$id");
            if (item is null) return Results.NotFound();
            command.CommandText = "SELECT 1 FROM deleted_objects WHERE object_type='resource' AND id=$id";
            if (command.ExecuteScalar() != null)
                return Results.Conflict(new {state="deleted",op,command=edit,item});
            if (checkOnly) return Results.NotFound();
            if (versions.Any(p => item.Versions![p.Key] != p.Value))
                return Results.Conflict(new {state="conflict",op,command=edit,item});
            var changed = 0;
            var assignments = new List<string>();
            foreach (var (key,raw) in values)
            {
                var value = EditValue(key,raw);
                IResult Invalid() => Results.BadRequest(new {state="invalid",op,command=edit,field=key});
                if (value.Contains('\0') || (key == "title" && !value.EnumerateRunes().Any(Visible)) ||
                    (key == "sourceUrl" && value != "" && Address(value) is null)) return Invalid();
                if (value == FieldValue(item,key)) continue;
                changed++;
                var column = Fields[key];
                assignments.Add($"{column}=${column}, {column}_v={column}_v+1");
                command.Parameters.AddWithValue("$"+column,value);
                if (key == "url")
                {
                    if (Address(value) is not { } address) return Invalid();
                    command.Parameters.AddWithValue("$key",address.Key);
                    var duplicate = FindAddress(command,address.Key,out var ambiguous);
                    if (ambiguous) return Results.Conflict(new {state="ambiguous-address",op,command=edit});
                    if (duplicate != null && duplicate.Id != id)
                        return Results.Conflict(new {state="duplicate",op,command=edit,item=duplicate});
                    assignments.Add("address_key=$key");
                }
            }
            if (links != null)
            {
                using var query = db.CreateCommand();
                query.Transaction = tx;
                var tags = links.Tags.Where(t=>t.Version==0).Select(t=>new Tag(t.Id,t.Name,0)).ToArray();
                if (TagConflict(query,tags) != null || PlanLinks(ReadOrganization(query),id,links) is not { } changes)
                    return Results.Conflict(new {state="stale",op,command=edit,item});
                foreach (var tag in tags) WriteTag(query,tag with {Version=1});
                foreach (var group in changes.GroupBy(change=>(change.Scope,change.TagId != null)))
                    WriteMemberships(query,[..group]);
            }
            if (changed != 0)
            {
                command.CommandText = $"UPDATE resources SET {string.Join(",",assignments)},version=version+1 WHERE id=$id";
                command.ExecuteNonQuery();
                item = Find(command,"id=$id")!;
            }
            var receipt = new EditReceipt(op,edit,item,changed);
            command.CommandText = "INSERT INTO receipts(op,fingerprint,result) VALUES($op,$hash,$result)";
            command.Parameters.AddWithValue("$hash",fingerprint);
            command.Parameters.AddWithValue("$result",JsonSerializer.Serialize(receipt));
            command.ExecuteNonQuery();
            // Valid links always change at least one edge, independently of the field count.
            Commit(tx,changed!=0 || links!=null);
            return Results.Ok(receipt);
        }
    }

    public List<Resource> List()
    {
        lock (gate)
        {
            using var command = db.CreateCommand();
            command.CommandText = Projection +
                " WHERE NOT EXISTS (SELECT 1 FROM deleted_objects d WHERE d.object_type='resource' AND d.id=resources.id)" +
                " ORDER BY created DESC,id";
            using var rows = command.ExecuteReader();
            var items = new List<Resource>();
            while (rows.Read()) items.Add(Read(rows));
            return items;
        }
    }

    static (string Key, string Title)? Address(string url) => ResourceAddress.Parse(url);

    public IResult Save(Capture capture, bool checkOnly = false)
    {
        var (op, url) = capture;
        if (op == Guid.Empty || string.IsNullOrEmpty(url)) return Results.BadRequest();
        var fingerprint = SHA256.HashData(Encoding.UTF8.GetBytes(url));
        lock (gate)
        {
            using var tx = db.BeginTransaction(deferred: true);
            using var command = db.CreateCommand();
            command.Transaction = tx;
            command.Parameters.AddWithValue("$op",op.ToString());
            command.CommandText = "SELECT fingerprint,result FROM receipts WHERE op=$op";
            using (var prior = command.ExecuteReader())
            {
                if (prior.Read())
                {
                    if (!fingerprint.SequenceEqual((byte[])prior[0])) return Results.Conflict();
                    var original = JsonSerializer.Deserialize<Receipt>(prior.GetString(1))!;
                    if (original.Extension != null) return Results.Conflict();
                    if (!checkOnly) return Results.Ok(original);
                    prior.Close();
                    command.Parameters.AddWithValue("$id",original.Item.Id);
                    return Results.Ok(new {receipt=original,current=Find(command,"id=$id")});
                }
            }
            if (checkOnly) return Results.NotFound();
            // Stricter validation applies to new writes, never to an existing receipt.
            if (Address(url) is not { } address)
                return Results.BadRequest(new { state = "invalid-address", op, fingerprint = Convert.ToHexString(fingerprint) });
            var existing = FindAddress(command,address.Key,out var ambiguous);
            if (ambiguous)
                return Results.Conflict(new {state="ambiguous-address",op,fingerprint=Convert.ToHexString(fingerprint)});
            var changed = existing == null ? 1 : 0;
            var item = existing ?? InsertResource(command,url,address.Key,address.Title);
            command.Parameters.Clear();
            command.Parameters.AddWithValue("$op",op.ToString());
            command.Parameters.AddWithValue("$deletedId",item.Id);
            command.CommandText = "SELECT 1 FROM deleted_objects WHERE object_type='resource' AND id=$deletedId";
            if (command.ExecuteScalar() != null)
                return Results.Ok(new { state = "deleted", item, changed = 0 });
            var receipt = new Receipt(op,item,changed);
            command.CommandText = "INSERT INTO receipts(op,fingerprint,result) VALUES($op,$hash,$result)";
            command.Parameters.AddWithValue("$hash",fingerprint);
            command.Parameters.AddWithValue("$result",JsonSerializer.Serialize(receipt));
            command.ExecuteNonQuery();
            Commit(tx,changed!=0);
            return Results.Ok(receipt);
        }
    }

    public void Dispose()
    {
        db.Dispose();
        instance.Dispose();
    }
}

record Resource(string Id, string Url, string Title, string Created, int Version,
    string? Description = null, string? Note = null, string? SourceName = null, string? SourceUrl = null,
    Dictionary<string,int>? Versions = null);
record EditReceipt(Guid Op, EditCommand Command, Resource Item, [property: System.Text.Json.Serialization.JsonRequired] int Changed);
record EditCommand(Guid Op, string Id, Dictionary<string,int> Versions, Dictionary<string,string> Values,
    [property: JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] EditLinks? Links = null);
record Capture(Guid Op, string Url);
record Receipt(Guid Op, Resource Item, [property: System.Text.Json.Serialization.JsonRequired] int Changed,
    [property: System.Text.Json.Serialization.JsonIgnore(Condition=System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    ExtensionReplay? Extension = null);
