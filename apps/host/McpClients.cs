using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

sealed partial class Library
{
    sealed record McpClient(Guid ClientId,string Name,string Scope,string TokenHash,DateTime CreatedAt,DateTime LastUsedAt);
    sealed record McpAudit(Guid Id,DateTime At,Guid ClientId,string ClientName,string Scope,string Tool,
        string Outcome,string? SnapshotId,McpSummary Summary);

    string McpClientsPath => Path.Combine(DataDirectory,"mcp-clients.json");
    string McpAuditPath => Path.Combine(DataDirectory,"mcp-audit.json");

    static bool McpFileExists(string path)
    {
        FileAttributes attributes;
        try { attributes = File.GetAttributes(path); }
        catch (FileNotFoundException) { return false; }
        if ((attributes & (FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0)
            throw new InvalidDataException();
        return true;
    }

    static List<T> ReadMcpFile<T>(string path)
    {
        if (!McpFileExists(path)) return [];
        using var file = File.OpenRead(path);
        return JsonSerializer.Deserialize<List<T>>(file,ExtensionJson) ?? throw new InvalidDataException();
    }

    static void WriteMcpFile<T>(string path,List<T> values)
    {
        McpFileExists(path);
        WriteClientFile(path,values);
    }

    static string? ClientName(string? raw)
    {
        if (raw == null || raw.Any(char.IsControl)) return null;
        var name = raw.Trim((Edges+"\u200B\u200C\u200D\u2060").ToCharArray());
        return name.EnumerateRunes().Count() <= 40 && name.EnumerateRunes().Any(NameContent) ? name : null;
    }

    List<McpClient> ReadMcpClients()
    {
        var clients = ReadMcpFile<McpClient>(McpClientsPath);
        if (clients.Any(c=>c == null || c.ClientId == Guid.Empty || c.Name == null || ClientName(c.Name) != c.Name ||
            c.Scope is not ("read-only" or "organize") || c.TokenHash is not {Length:64} ||
            !c.TokenHash.All(char.IsAsciiHexDigit) || c.CreatedAt.Kind != DateTimeKind.Utc ||
            c.LastUsedAt.Kind != DateTimeKind.Utc) ||
            clients.DistinctBy(c=>c.ClientId).Count() != clients.Count ||
            clients.DistinctBy(c=>c.TokenHash).Count() != clients.Count) throw new InvalidDataException();
        return clients;
    }

    static bool OnlyFields(JsonElement body,params string[] fields)
    {
        if (body.ValueKind != JsonValueKind.Object || !ValidMcpStrings(body)) return false;
        var remaining = fields.ToHashSet();
        return body.EnumerateObject().All(p=>remaining.Remove(p.Name));
    }

    public IResult McpClients(string origin,JsonElement body)
    {
        if (!OnlyFields(body)) return Results.BadRequest();
        lock (gate)
            return Results.Json(new {
                origin,endpoint=origin+"/mcp",
                clients=ReadMcpClients().Select(c=>new {c.ClientId,c.Name,c.Scope,c.CreatedAt,c.LastUsedAt}),
                audit=ReadMcpFile<McpAudit>(McpAuditPath)
            },ExtensionJson);
    }

    public IResult CreateMcpClient(string origin,JsonElement body)
    {
        if (!OnlyFields(body,"name","scope") || !body.TryGetProperty("name",out var input) ||
            input.ValueKind != JsonValueKind.String || ClientName(input.GetString()) is not { } name)
            return Results.BadRequest();
        var scope = "read-only";
        if (body.TryGetProperty("scope",out var supplied))
        {
            if (supplied.ValueKind != JsonValueKind.String || supplied.GetString() is not ("read-only" or "organize"))
                return Results.BadRequest();
            scope = supplied.GetString()!;
        }
        lock (gate)
        {
            var clients = ReadMcpClients();
            var clientId = Guid.NewGuid();
            var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            var createdAt = DateTime.UtcNow;
            clients.Add(new(clientId,name,scope,Digest(Encoding.UTF8.GetBytes(token)),createdAt,createdAt));
            WriteMcpFile(McpClientsPath,clients);
            return Results.Ok(new {clientId,name,scope,token,endpoint=origin+"/mcp",createdAt});
        }
    }

    public IResult RevokeMcp(JsonElement body,bool all)
    {
        var id = Guid.Empty;
        if (all ? !OnlyFields(body) : !OnlyFields(body,"clientId") ||
            !body.TryGetProperty("clientId",out var value) || value.ValueKind != JsonValueKind.String ||
            !value.TryGetGuid(out id) || id == Guid.Empty) return Results.BadRequest();
        lock (gate)
        {
            var clients = ReadMcpClients();
            var revoked = clients.RemoveAll(c=>all || c.ClientId==id);
            if (!all && revoked==0) return Results.NotFound();
            WriteMcpFile(McpClientsPath,clients);
            mcpPlans.RemoveAll(p=>all || p.ClientId==id);
            return Results.Ok(new {revoked});
        }
    }

    McpClient? McpAuthorize(string auth,bool touch)
    {
        if (auth.Length!=71 || !auth.StartsWith("Bearer ",StringComparison.Ordinal) ||
            !auth[7..].All(char.IsAsciiHexDigit)) return null;
        var hash = Digest(Encoding.UTF8.GetBytes(auth[7..]));
        var clients = ReadMcpClients();
        var index = -1;
        for (var i=0;i<clients.Count;i++)
            if (Credential.Matches(clients[i].TokenHash,hash)) index=i;
        if (index<0) return null;
        var now = DateTime.UtcNow;
        if (touch && now-clients[index].LastUsedAt>=TimeSpan.FromMinutes(1))
        {
            clients[index] = clients[index] with {LastUsedAt=now};
            WriteMcpFile(McpClientsPath,clients);
        }
        return clients[index];
    }

    public bool CanAccessMcp(string auth)
    {
        lock (gate) return McpAuthorize(auth,touch:false)!=null;
    }

    // Only known tool names and typed counters reach this file. Never persist arguments or errors.
    void AuditMcp(McpClient client,string tool,string outcome,McpSummary summary,string? snapshotId=null)
    {
        var audit = ReadMcpFile<McpAudit>(McpAuditPath);
        audit.Insert(0,new(Guid.NewGuid(),DateTime.UtcNow,client.ClientId,client.Name,client.Scope,
            tool,outcome,snapshotId,summary));
        WriteMcpFile(McpAuditPath,audit.Take(50).ToList());
    }
}
