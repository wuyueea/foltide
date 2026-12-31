using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record SiteIconRequest(string Url);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record SiteIconConfirmation(string Url,string Ticket);

sealed class SiteIcons(string root,SiteIconDownload download,TimeProvider clock)
{
    record Pending(string Url,string Ticket,long Started,string? Owner,byte[]? Bytes = null);
    readonly Dictionary<string,Pending> pending = new();
    readonly SemaphoreSlim slots = new(4);
    readonly object gate = new();
    public record Change(long Revision,string Origin);
    readonly Queue<Change> changes = new(64);
    long iconRevision;
    public long Revision { get { lock (gate) return iconRevision; } }

    public (long,Change[]) Changes()
    {
        lock (gate) return (iconRevision,changes.ToArray());
    }

    static string Data(byte[] bytes) => "data:image/png;base64,"+Convert.ToBase64String(bytes);

    static bool Target(string url,out Uri uri,out string key)
    {
        uri = null!;
        key = "";
        if (url is not {Length:>0 and <=8192} || !Uri.TryCreate(url,UriKind.Absolute,out var page) ||
            page.Scheme is not ("http" or "https") || page.UserInfo.Length!=0) return false;
        string host;
        try { host = page.IdnHost.ToLowerInvariant(); }
        catch (UriFormatException) { return false; }
        uri = page;
        var origin = page.Scheme+"://"+host+":"+page.Port;
        key = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(origin)));
        return true;
    }

    bool Expired(Pending request) => clock.GetElapsedTime(request.Started)>=TimeSpan.FromSeconds(30);

    public async Task<IResult> Fetch(SiteIconRequest body,CancellationToken aborted,string? owner=null)
    {
        if (!Target(body.Url,out var uri,out var key) || !SiteIconDownload.Allowed(uri)) return Results.BadRequest();
        if (!slots.Wait(0)) return Results.StatusCode(429);
        var request = new Pending(body.Url,Guid.NewGuid().ToString("N"),clock.GetTimestamp(),owner);
        try
        {
            lock (gate)
            {
                foreach (var entry in pending.Where(p=>Expired(p.Value)).ToArray()) pending.Remove(entry.Key);
                if (pending.Count>=32 && !pending.ContainsKey(key)) return Results.StatusCode(429);
                pending[key] = request;
            }
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(aborted);
            deadline.CancelAfter(TimeSpan.FromSeconds(8));
            var bytes = await download.Fetch(uri,deadline.Token);
            deadline.Token.ThrowIfCancellationRequested();
            lock (gate)
            {
                if (pending.GetValueOrDefault(key)!=request || Expired(request)) return Results.Conflict();
                pending[key] = request with {Bytes=bytes};
                return Results.Ok(new {body.Url,dataUrl=Data(bytes),request.Ticket});
            }
        }
        catch (OperationCanceledException) { return Results.StatusCode(504); }
        catch (Exception e) when (e is HttpRequestException or IOException or InvalidDataException or
            System.Net.Sockets.SocketException or FormatException or ArgumentException)
        {
            return Results.StatusCode(502);
        }
        finally
        {
            lock (gate) if (pending.GetValueOrDefault(key)==request) pending.Remove(key);
            slots.Release();
        }
    }

    string Folder => Path.Combine(root,"site-icons");
    public IResult Confirm(SiteIconConfirmation body,string? owner=null,Action<long>? confirmed=null)
    {
        if (!Target(body.Url,out var page,out var key)) return Results.BadRequest();
        lock (gate)
        {
            if (!pending.TryGetValue(key,out var item) || item.Owner!=owner || item.Url!=body.Url || item.Ticket!=body.Ticket ||
                item.Bytes is not { } bytes || Expired(item)) return Results.Conflict();
            var folder = Directory.CreateDirectory(Folder);
            if (folder.Attributes.HasFlag(FileAttributes.ReparsePoint)) throw new IOException();
            var file = Path.Combine(Folder,key+".png");
            var temp = Path.Combine(Folder,Guid.NewGuid().ToString("N")+".new");
            try
            {
                using (var stream = new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
                    stream.Write(bytes);
                // Only our own generated cache names qualify for eviction.
                if (!File.Exists(file))
                {
                    var cached = folder.EnumerateFiles("*.png").Where(f=>f.Name.Length==68 &&
                        f.Name[..64].All(char.IsAsciiHexDigit) && !f.Attributes.HasFlag(FileAttributes.ReparsePoint))
                        .OrderBy(f=>f.LastWriteTimeUtc).ToArray();
                    if (cached.Length>=512) cached[0].Delete();
                }
                File.Move(temp,file,true);
                // Keep the historical cache key (explicit port), but publish the browser origin.
                var origin = page.Scheme+"://"+page.IdnHost.ToLowerInvariant()+(page.IsDefaultPort ? "" : ":"+page.Port);
                if (changes.Count==64) changes.Dequeue();
                changes.Enqueue(new(++iconRevision,origin));
                confirmed?.Invoke(iconRevision);
            }
            finally { if (File.Exists(temp)) File.Delete(temp); }
            pending.Remove(key);
            return Results.Ok(new {body.Url,dataUrl=Data(bytes)});
        }
    }

    public IResult Read(SiteIconRequest body)
    {
        if (!Target(body.Url,out _,out var key)) return Results.BadRequest();
        return Results.Ok(new {body.Url,dataUrl=ReadCache(key)});
    }

    public string? Cached(string url) => Target(url,out _,out var key) ? ReadCache(key) : null;

    string? ReadCache(string key)
    {
        lock (gate)
        {
            try
            {
                var file = Path.Combine(Folder,key+".png");
                if (Directory.Exists(Folder) && !File.GetAttributes(Folder).HasFlag(FileAttributes.ReparsePoint) &&
                    File.Exists(file) && !File.GetAttributes(file).HasFlag(FileAttributes.ReparsePoint))
                {
                    using var stream = File.OpenRead(file);
                    if (stream.Length is >0 and <=128*1024)
                    {
                        var bytes = new byte[stream.Length];
                        stream.ReadExactly(bytes);
                        return Data(SiteIconPng.Sanitize(bytes,cached:true));
                    }
                }
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException or InvalidDataException) { }
            return null;
        }
    }
}
