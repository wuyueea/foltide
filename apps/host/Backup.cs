using System.IO.Compression;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record ExportRequest(bool IncludePreferences = false);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record BackupRequest(string ZipBase64, bool RestorePreferences = false, string? Preview = null);
record BackupFile(long Bytes, string Sha256);
record BackupManifest(int FormatVersion, string App, DateTime CreatedAt, int SchemaVersion,
    LibraryCounts Counts, Dictionary<string,BackupFile> Files);

sealed partial class Library
{
    const int MaxDatabaseBytes = 128 * 1024 * 1024;
    const int MaxMetadataBytes = 64 * 1024;
    const string DatabaseEntry = "library.sqlite3", SettingsEntry = "preferences.json", ManifestEntry = "manifest.json";
    static readonly JsonSerializerOptions BackupJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        AllowDuplicateProperties = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        RespectRequiredConstructorParameters = true
    };
    static string Digest(byte[] data) => Convert.ToHexStringLower(SHA256.HashData(data));

    // ZipArchive exposes CRC-32 but does not check it when reading. The manifest
    // itself is not covered by its file hashes, so check the ZIP checksum too.
    static readonly uint[] ZipCrcTable = Enumerable.Range(0,256).Select(index =>
    {
        uint crc = (uint)index;
        for (int bit=0; bit<8; bit++) crc = (crc>>1) ^ ((crc & 1)==0 ? 0u : 0xedb88320u);
        return crc;
    }).ToArray();

    static uint ZipCrc(uint crc, ReadOnlySpan<byte> data)
    {
        foreach (byte b in data) crc = (crc>>8) ^ ZipCrcTable[(crc ^ b) & 255];
        return crc;
    }

    sealed class BackupFormatException(string code,string message) : Exception(message)
    {
        public string Code { get; } = code;
    }

    static BackupFile CopyEntry(ZipArchiveEntry entry, Stream output, int limit)
    {
        if (entry.Length <= 0 || entry.Length > limit)
            throw new BackupFormatException("backup.empty_or_too_large","ZIP 文件为空或超过大小限制。");
        using var opened = entry.Open();
        // .NET 10 caps ZipArchiveEntry's inflater at the advertised length. Inflate
        // the same compressed slice independently so a valid prefix cannot hide extra bytes.
        using var inflater = opened is DeflateStream deflate
            ? new DeflateStream(deflate.BaseStream,CompressionMode.Decompress,leaveOpen:true) : null;
        var input = inflater ?? opened;
        using var digest = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
        var buffer = new byte[32 * 1024];
        int total = 0;
        uint crc = uint.MaxValue;
        while (true)
        {
            int read = input.Read(buffer,0,Math.Min(buffer.Length,limit-total+1));
            if (read == 0) break;
            total += read;
            if (total > limit || total > entry.Length)
                throw new BackupFormatException("backup.unpacked_too_large","ZIP 解包内容超过大小限制或声明长度。");
            var chunk = buffer.AsSpan(0,read);
            crc = ZipCrc(crc,chunk);
            digest.AppendData(chunk);
            output.Write(chunk);
        }
        if (total != entry.Length || ~crc != entry.Crc32)
            throw new BackupFormatException("backup.corrupted","ZIP 内容损坏，长度或 CRC 校验不一致。");
        return new(total,Convert.ToHexStringLower(digest.GetHashAndReset()));
    }

    public IResult ExportBackup(ExportRequest request)
    {
        lock (gate)
        {
            var temp = StagingPath();
            try
            {
                var counts = OnlineCopy(temp);
                var createdAt = DateTime.UtcNow;
                var files = new Dictionary<string,BackupFile>();
                using var output = new MemoryStream();
                IResult TooLarge() => Results.BadRequest(new {
                    error="备份超过整库恢复的大小限制，请先使用本地快照。",errorCode="backup.export_too_large"});
                if (new FileInfo(temp).Length > MaxDatabaseBytes) return TooLarge();
                using (var zip = new ZipArchive(output,ZipArchiveMode.Create,leaveOpen:true))
                {
                    void Add(string name, byte[] bytes)
                    {
                        using var entry = zip.CreateEntry(name).Open();
                        entry.Write(bytes);
                        if (name != ManifestEntry) files.Add(name,new(bytes.Length,Digest(bytes)));
                    }
                    // Export only these entries. Browser and extension grants stay on this machine.
                    Add(DatabaseEntry,File.ReadAllBytes(temp));
                    if (request.IncludePreferences)
                        Add(SettingsEntry,JsonSerializer.SerializeToUtf8Bytes(ReadPreferences(),PreferencesJson));
                    Add(ManifestEntry,JsonSerializer.SerializeToUtf8Bytes(
                        new BackupManifest(1,"Foltide",createdAt,3,counts,files),BackupJson));
                }
                // Leave room for base64 expansion and the JSON envelope on restore.
                if (output.Length > 12 * 1024 * 1024 - 1024) return TooLarge();
                var bytes = output.ToArray();
                return Results.Ok(new {filename=$"Foltide-{createdAt:yyyyMMdd-HHmmss}.zip",
                    sha256=Digest(bytes),bytes=bytes.Length,counts,zipBase64=Convert.ToBase64String(bytes)});
            }
            finally { RemoveStaging(temp); }
        }
    }

    static (BackupManifest Manifest, Preferences? Preferences, string Digest) Unpack(string data, string temp)
    {
        var archiveBytes = Convert.FromBase64String(data);
        using var source = new MemoryStream(archiveBytes);
        using var archive = new ZipArchive(source,ZipArchiveMode.Read);
        var files = new Dictionary<string,BackupFile>(StringComparer.Ordinal);
        byte[]? json = null, settings = null;
        if (archive.Entries.Count is not (2 or 3))
            throw new BackupFormatException("backup.invalid_entry_count","ZIP 文件数量不符。");
        foreach (var entry in archive.Entries)
        {
            // Never use a supplied entry name as a filesystem path.
            var name = entry.FullName;
            if (name is not (ManifestEntry or DatabaseEntry or SettingsEntry) || files.ContainsKey(name) ||
                entry.IsEncrypted)
                throw new BackupFormatException("backup.disallowed_entry","ZIP 包含不允许的路径、重复条目或加密文件。");
            if (name == DatabaseEntry)
            {
                using var output = File.Open(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None);
                files.Add(name,CopyEntry(entry,output,MaxDatabaseBytes));
                output.Flush(true);
            }
            else
            {
                using var output = new MemoryStream();
                files.Add(name,CopyEntry(entry,output,MaxMetadataBytes));
                if (name == ManifestEntry) json = output.ToArray();
                else settings = output.ToArray();
            }
        }
        if (json == null || !files.ContainsKey(DatabaseEntry))
            throw new BackupFormatException("backup.missing_required_entries","备份缺少清单或资源库。");
        files.Remove(ManifestEntry);
        var manifest = JsonSerializer.Deserialize<BackupManifest>(json,BackupJson);
        if (manifest is not {App:"Foltide",FormatVersion:1,SchemaVersion:3,Files:not null} ||
            manifest.CreatedAt == default || manifest.Files.Count != files.Count)
            throw new BackupFormatException("backup.manifest_mismatch","备份清单、应用标记或版本不匹配。");
        foreach (var (name,file) in files)
            if (manifest.Files.GetValueOrDefault(name) != file)
                throw new BackupFormatException("backup.hash_mismatch","清单中的文件长度或 SHA-256 不匹配。");
        Preferences? preferences = null;
        if (settings != null)
        {
            using var doc = JsonDocument.Parse(settings);
            preferences = ParsePreferences(doc.RootElement) ??
                throw new BackupFormatException("backup.invalid_preferences","偏好设置无效。");
        }
        if (VerifyCopy(temp) != manifest.Counts)
            throw new BackupFormatException("backup.counts_mismatch","备份内各项计数与清单不符。");
        return (manifest,preferences,Digest(archiveBytes));
    }

    public IResult Backup(BackupRequest request, bool restore)
    {
        if (restore && string.IsNullOrWhiteSpace(request.Preview)) return Results.BadRequest();
        var temp = StagingPath();
        try
        {
            BackupManifest manifest;
            Preferences? preferences;
            string digest;
            try { (manifest,preferences,digest) = Unpack(request.ZipBase64,temp); }
            catch (BackupFormatException e) { return Results.BadRequest(new {error=e.Message,errorCode=e.Code}); }
            catch (Exception e) when (InvalidCopy(e))
            {
                return Results.BadRequest(new {
                    error="无法读取备份，请检查 ZIP 格式、清单、偏好和数据库完整性。",errorCode="backup.unreadable"});
            }
            lock (gate)
            {
                var currentCounts = Counts(db);
                var preview = ReplacementPlan("zip",digest,currentCounts);
                if (!restore) return Results.Ok(new {manifest.CreatedAt,manifest.Counts,
                    includePreferences=preferences!=null,currentCounts,preview,changes=CompareActive(temp)});
                if (request.Preview!=preview) return Stale();
                if (request.RestorePreferences && preferences==null)
                    return Results.BadRequest(new {error="备份未包含偏好。",errorCode="backup.no_preferences"});
                // A backup cannot opt this Windows account into login startup.
                if (request.RestorePreferences && preferences!=null)
                {
                    var local = ReadPreferences();
                    preferences = preferences with {
                        DefaultsVersion=preferences.DefaultsVersion ?? local.DefaultsVersion,
                        Language=preferences.Language ?? local.Language,
                        ServicePort=preferences.ServicePort ?? local.ServicePort,
                        SiteIconProxy=preferences.SiteIconProxy ?? local.SiteIconProxy,
                        LaunchAtLogin=local.LaunchAtLogin, TrayClick=preferences.TrayClick ?? local.TrayClick,
                        QuickClipboard=preferences.QuickClipboard ?? local.QuickClipboard,
                        QuickHotkey=preferences.QuickHotkey ?? local.QuickHotkey
                    };
                }
                return ReplaceLibrary(temp,request.RestorePreferences ? preferences : null);
            }
        }
        finally { RemoveStaging(temp); }
    }
}
