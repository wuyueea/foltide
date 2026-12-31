using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

record ExtensionClient(Guid ClientId, string ExtensionId, string TokenHash, DateTime CreatedAt, DateTime LastUsedAt);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record PairExtension(string Code);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record RevokeExtension(Guid ClientId);
record ExtensionIcon(string Url,string LibraryId);
record ExtensionIconConfirmation(string Url,string LibraryId,string Ticket);

sealed partial class Library
{
    string ClientsPath => Path.Combine(DataDirectory,"clients.json");
    string PortPath => Path.Combine(DataDirectory,"extension.port");
    string ScopePath => Path.Combine(DataDirectory,"extension.scope");
    string? pairingCode;
    DateTime expiresAt;
    static readonly JsonSerializerOptions ExtensionJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        AllowDuplicateProperties = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow
    };

    // Unpaired libraries still use an ephemeral port. A busy saved port must not
    // prevent opening the library and pairing again at its new address.
    public int PreferredPort()
    {
        try
        {
            if (!File.Exists(ClientsPath) || !File.Exists(PortPath) ||
                new FileInfo(PortPath) is not {Length: <= 5} file ||
                file.Attributes.HasFlag(FileAttributes.ReparsePoint) ||
                !ushort.TryParse(File.ReadAllText(PortPath),out var port) || port < 1024) return 0;
            using var probe = new TcpListener(IPAddress.Loopback,port);
            probe.Start();
            return port;
        }
        catch (Exception e) when (e is IOException or SocketException or UnauthorizedAccessException) { return 0; }
    }

    List<ExtensionClient> ReadClients()
    {
        var file = new FileInfo(ClientsPath);
        if (!file.Exists) return [];
        if (file.Attributes.HasFlag(FileAttributes.ReparsePoint)) throw new IOException();
        using var input = file.OpenRead();
        return JsonSerializer.Deserialize<List<ExtensionClient>>(input,ExtensionJson) ?? throw new InvalidDataException();
    }

    static void WriteClientFile<T>(string path,T value)
    {
        var temp = path+"."+Guid.NewGuid().ToString("N")+".tmp";
        try
        {
            using (var output = File.Open(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None))
            {
                JsonSerializer.Serialize(output,value,ExtensionJson);
                output.Flush(true);
            }
            File.Move(temp,path,overwrite:true);
        }
        finally { RemoveTemporary(temp); }
    }

    // The extension queue outlives a host process and a pairing. Keep its scope
    // beside the client file, outside SQLite, snapshots and exported backups.
    bool HasExtensionScope()
    {
        FileAttributes attributes;
        try { attributes = File.GetAttributes(ScopePath); }
        catch (FileNotFoundException) { return false; }
        if ((attributes & (FileAttributes.ReparsePoint | FileAttributes.Directory))!=0)
            throw new InvalidDataException();
        return true;
    }

    string ExtensionScope()
    {
        if (!HasExtensionScope())
        {
            var id = Guid.NewGuid().ToString();
            WriteClientFile(ScopePath,id);
            return id;
        }
        return ReadExtensionScope();
    }

    string ReadExtensionScope()
    {
        using var file = File.OpenRead(ScopePath);
        if (file.Length>128) throw new InvalidDataException();
        try
        {
            var id = JsonSerializer.Deserialize<Guid>(file);
            return id==Guid.Empty ? throw new InvalidDataException() : id.ToString();
        }
        catch (JsonException e) { throw new InvalidDataException("无法读取扩展所配对的资源库标识。",e); }
    }

    void RotateExtensionScope()
    {
        if (HasExtensionScope()) WriteClientFile(ScopePath,Guid.NewGuid().ToString());
    }

    static IResult LibraryReplaced() => Results.Conflict(new {state="library-replaced"});

    public IResult Clients(string origin)
    {
        lock (gate)
            // Keep an explicit null for an unpaired library without creating its scope.
            return Results.Json(new {origin,libraryId=HasExtensionScope() ? ReadExtensionScope() : null,clients=ReadClients().Select(c=>new {
                c.ClientId,c.ExtensionId,c.CreatedAt,c.LastUsedAt
            })},ExtensionJson);
    }

    public IResult PairingCode(string origin)
    {
        lock (gate)
        {
            pairingCode = Convert.ToHexString(RandomNumberGenerator.GetBytes(16));
            expiresAt = DateTime.UtcNow.AddMinutes(5);
            return Results.Ok(new {origin,code=pairingCode,expiresAt});
        }
    }

    public IResult Revoke(Guid clientId)
    {
        lock (gate)
        {
            var clients = ReadClients();
            if (clients.RemoveAll(c=>c.ClientId==clientId)==0) return Results.NotFound();
            WriteClientFile(ClientsPath,clients);
            return Results.Ok(new {clientId});
        }
    }

    IResult Pair(PairExtension request,string extensionId,int port)
    {
        var now = DateTime.UtcNow;
        if (pairingCode == null || now >= expiresAt || !Credential.Matches(request.Code,pairingCode))
            return Results.Unauthorized();
        var libraryId = ExtensionScope();
        pairingCode = null;
        var clients = ReadClients();
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var clientId = Guid.NewGuid();
        clients.Add(new(clientId,extensionId,Digest(Encoding.UTF8.GetBytes(token)),now,now));
        WriteClientFile(PortPath,port);
        WriteClientFile(ClientsPath,clients);
        return Results.Ok(new {clientId,token,libraryId,origin=$"http://127.0.0.1:{port}"});
    }

    public static bool ExtensionOrigin(string origin) =>
        Regex.IsMatch(origin,@"\Achrome-extension://[a-p]{32}\z",RegexOptions.CultureInvariant);

    // Start downloads only after authorization. Never hold the library lock
    // while awaiting the network; the separate confirmation rechecks ownership.
    sealed record IconResult(Task<IResult> Fetch) : IResult
    {
        public async Task ExecuteAsync(HttpContext context) => await (await Fetch).ExecuteAsync(context);
    }

    IResult ExtensionFetch(ExtensionIcon input,Guid client,CancellationToken aborted)
    {
        if (input.LibraryId!=ExtensionScope()) return LibraryReplaced();
        if (input.Url is not {Length:<=2048} || Address(input.Url)==null) return Results.BadRequest();
        return new IconResult(SiteIcons.Fetch(new(input.Url),aborted,input.LibraryId+":"+client));
    }

    IResult ExtensionConfirm(ExtensionIconConfirmation input,Guid client)
    {
        if (input.LibraryId!=ExtensionScope()) return LibraryReplaced();
        return SiteIcons.Confirm(new(input.Url,input.Ticket),input.LibraryId+":"+client);
    }

    int FindClient(HttpRequest request,out List<ExtensionClient> clients)
    {
        var auth = request.Headers.Authorization.ToString();
        clients = [];
        if (!auth.StartsWith("Bearer ",StringComparison.Ordinal) || auth.Length!=71) return -1;
        var extensionId = request.Headers.Origin.ToString()["chrome-extension://".Length..];
        var hash = Digest(Encoding.UTF8.GetBytes(auth[7..]));
        clients = ReadClients();
        var index = -1;
        for (var i=0;i<clients.Count;i++)
            if (clients[i].ExtensionId==extensionId && Credential.Matches(clients[i].TokenHash,hash) && index<0)
                index=i;
        return index;
    }

    // Preflight does not update LastUsedAt. Pairing credentials are in the JSON body.
    public bool CanAccessExtension(HttpRequest request)
    {
        if (request.Path.Value == "/api/ext/pair") return true;
        lock (gate) return FindClient(request,out _) >= 0;
    }

    // Parse only allowlisted commands. Authentication and the database
    // action share the same critical section as revoke, after the bounded read.
    public IResult ExtensionRequest(HttpRequest request,byte[] body)
    {
        var path = request.Path.Value!;
        T ReadBody<T>() where T:class =>
            JsonSerializer.Deserialize<T>(body,ExtensionJson) ?? throw new JsonException();
        lock (gate)
        {
            try
            {
                if (path == "/api/ext/pair")
                    return Pair(ReadBody<PairExtension>(),request.Headers.Origin.ToString()["chrome-extension://".Length..],
                        request.HttpContext.Connection.LocalPort);
                var index = FindClient(request,out var clients);
                if (index < 0) return Results.Unauthorized();
                var now = DateTime.UtcNow;
                if (now-clients[index].LastUsedAt>=TimeSpan.FromMinutes(1))
                {
                    clients[index] = clients[index] with {LastUsedAt=now};
                    WriteClientFile(ClientsPath,clients);
                }
                return path switch
                {
                    "/api/ext/status" => ExtensionStatus(ReadBody<EmptyRequest>(),ExtensionScope()),
                    "/api/ext/lookup" => ExtensionLookup(ReadBody<ExtensionLookupRequest>()),
                    "/api/ext/capture" => ExtensionCapture(ReadBody<ExtensionCaptureRequest>()),
                    "/api/ext/check-capture" => ExtensionCapture(ReadBody<ExtensionCaptureRequest>(),checkOnly:true),
                    "/api/ext/site-icon" => ExtensionFetch(ReadBody<ExtensionIcon>(),clients[index].ClientId,
                        request.HttpContext.RequestAborted),
                    "/api/ext/site-icon/confirm" => ExtensionConfirm(ReadBody<ExtensionIconConfirmation>(),clients[index].ClientId),
                    _ => Results.NotFound()
                };
            }
            catch (JsonException) { return Results.BadRequest(); }
        }
    }
}
