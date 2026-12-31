using System.Net;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.Server.Kestrel.Transport.Sockets;
using Microsoft.Extensions.FileProviders;
using System.Security.Cryptography;

if (args is ["--mcp-stdio"]) return await McpStdio.RunAsync();
if (!Console.IsInputRedirected || !Console.IsOutputRedirected) return 1;
var ticket = Console.ReadLine();
if (ticket?.Length != 64) return 1;
var ephemeral = args is ["--data-dir", _, _, "--desktop-mode", "--ephemeral-port"];
var desktopMode = ephemeral || args is ["--data-dir", _, _, "--desktop-mode"];
var custom = desktopMode || args is ["--data-dir", _, _];
if (!custom && args.Length != 2) return 1;
var action = args[custom ? 2 : 1];
if (action is not ("create" or "open")) return 1;
DesktopBridge? desktop = null;
if (desktopMode)
{
    var secret = Console.ReadLine();
    if (secret is not {Length:64} || !secret.All(char.IsAsciiHexDigit) || Credential.Matches(secret,ticket)) return 1;
    desktop = new DesktopBridge(secret);
}
Library library;
try { library = new Library(args[custom ? 1 : 0], action == "create", custom); }
catch
{
    Console.Error.WriteLine("无法打开资源库，请检查实例占用、文件权限、数据库完整性和版本。");
    return 1;
}
using var database = library;

const int RequestLimit = 64 * 1024;
const int UploadLimit = 16 * 1024 * 1024;
const int DrainAllowance = 64 * 1024;
var builder = WebApplication.CreateSlimBuilder();
builder.Configuration.Sources.Clear();
builder.Logging.ClearProviders();
builder.Services.ConfigureHttpJsonOptions(options =>
    options.SerializerOptions.DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull);
if (desktop != null)
    builder.Services.Configure<SocketTransportOptions>(options => options.CreateBoundListenSocket=desktop.Bind);
builder.WebHost.ConfigureKestrel(options =>
{
    // Only the host reads preferences under the library lock. Isolated runs opt out of the fixed default.
    var prefs = database.ReadPreferences();
    var port = desktop == null ? database.PreferredPort() :
        prefs.ServicePort ?? (ephemeral ? 0 : prefs.EffectiveDefaultPort());
    options.Listen(IPAddress.Loopback,port);
    options.Limits.MaxRequestBodySize = RequestLimit;
});
await using var app = builder.Build();
var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
var deadline = DateTime.UtcNow.AddMinutes(1);
var used = 0;
var instance = Guid.NewGuid().ToString();
app.Use(async (context, next) =>
{
    var request = context.Request;
    var expected = $"127.0.0.1:{context.Connection.LocalPort}";
    context.Response.Headers.CacheControl = "no-store";
    context.Response.Headers.ContentSecurityPolicy = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
    context.Response.Headers["Referrer-Policy"] = "no-referrer";
    context.Response.Headers.XContentTypeOptions = "nosniff";
    if (request.Host.Value != expected)
    {
        context.Response.StatusCode = 403;
        return;
    }
    if (request.Path == "/")
    {
        context.Response.Headers["Foltide-Instance"] = instance;
        if (desktop != null && request.Method == "GET") context.Response.Headers["Foltide-Mode"] = "desktop";
    }
    var mcp = request.Path.StartsWithSegments("/mcp");
    if (!mcp && !request.Path.StartsWithSegments("/api"))
    {
        await next();
        return;
    }

    // Rejected API calls never reach a handler. Allow Kestrel's own post-response
    // drain to finish small bodies even on a 401/403, without awaiting untrusted input.
    var transport = context.Features.GetRequiredFeature<IHttpMaxRequestBodySizeFeature>();
    transport.MaxRequestBodySize = RequestLimit + DrainAllowance;
    var control = request.Path.StartsWithSegments("/api/desktop") && request.Path!="/api/desktop/port-info";
    var extension = request.Path.StartsWithSegments("/api/ext");
    var resume = request.Path == "/api/desktop-resume";
    var launch = request.Path == "/api/launch-session";
    var exchange = request.Path == "/api/session" || request.Path == "/api/session/";
    var origin = request.Headers.Origin.ToString();
    var validOrigin = control || mcp ? !request.Headers.ContainsKey("Origin") :
        extension ? Library.ExtensionOrigin(origin) : origin == "http://" + expected;
    if (mcp)
    {
        if (!validOrigin || request.QueryString.HasValue ||
            context.Features.GetRequiredFeature<IHttpRequestFeature>().RawTarget != "/mcp")
        {
            context.Response.StatusCode = 403;
            return;
        }
        if (request.Method != "POST")
        {
            context.Response.Headers.Allow = "POST";
            context.Response.StatusCode = 405;
            return;
        }
        if (!System.Net.Http.Headers.MediaTypeHeaderValue.TryParse(request.ContentType,out var media) ||
            !string.Equals(media.MediaType,"application/json",StringComparison.OrdinalIgnoreCase) ||
            media.Parameters.Count > 1 || media.Parameters.Count == 1 &&
                !string.Equals(media.CharSet?.Trim('"'),"utf-8",StringComparison.OrdinalIgnoreCase))
        {
            context.Response.StatusCode = 415;
            return;
        }
    }
    else if (request.Method != "POST" || !validOrigin || request.ContentType != "application/json" ||
        request.QueryString.HasValue || (resume && request.Headers.TryGetValue("Sec-Fetch-Site",out var site)
            && site.ToString() != "same-origin"))
    {
        context.Response.StatusCode = 403;
        return;
    }
    if (resume && desktop == null) { context.Response.StatusCode = 404; return; }

    // Preflight must neither spend a grant nor update client activity. Recheck mutable
    // grants after the read, under the same locks as consumption or the database action.
    var auth = request.Headers.Authorization.ToString();
    IResult ResumeDenied() => Results.Json(new {mode="desktop"},statusCode:401);
    bool allowed;
    try
    {
        allowed = mcp ? database.CanAccessMcp(auth) :
            control ? desktop?.Authorized(auth) == true :
            extension ? database.CanAccessExtension(request) :
            resume ? database.CanResume(request) :
            launch ? desktop?.LaunchView(auth,consume:false) != null :
            exchange ? Credential.Matches(auth,"Bearer " + ticket) && Volatile.Read(ref used) == 0 && DateTime.UtcNow < deadline :
            Volatile.Read(ref used) == 1 && Credential.Matches(auth,"Bearer " + token);
    }
    catch (Exception e) when (DataError(e))
    {
        await Unavailable().ExecuteAsync(context);
        return;
    }
    if (!allowed)
    {
        if (resume) await ResumeDenied().ExecuteAsync(context);
        else context.Response.StatusCode = 401;
        return;
    }

    var upload = context.GetEndpoint()?.Metadata.GetMetadata<FileUpload>() != null;
    var limit = upload ? UploadLimit : RequestLimit;
    var length = request.ContentLength;
    if (length > limit + DrainAllowance)
    {
        context.Response.Headers.Connection = "close";
        context.Response.StatusCode = 413;
        return;
    }
    // Kestrel bounds all reads, including the discard path and HTTP/1.1 chunk framing.
    // Known-good lengths need no allowance. No endpoint receives the extra bytes.
    transport.MaxRequestBodySize = length <= limit ? limit : limit + DrainAllowance;
    var source = request.Body;
    var aborted = context.RequestAborted;
    using var buffer = mcp || control || extension || (!upload && length == null) ? new MemoryStream() : null;
    try
    {
        if (length > limit)
        {
            await source.CopyToAsync(Stream.Null,aborted);
            context.Response.StatusCode = 413;
            return;
        }
        if (length == null && upload)
        {
            // Stream into the JSON binder. It must see EOF before it can invoke the handler.
            request.Body = new UploadStream(source,limit);
            await next();
            // Invalid JSON may stop binding before EOF. Still give a size violation
            // precedence over a parse error without replaying previously read bytes.
            if (context.Response.StatusCode == 400 && !context.Response.HasStarted)
                await request.Body.CopyToAsync(Stream.Null,aborted);
            return;
        }
        if (length == null)
        {
            buffer!.SetLength(limit+1);
            var count = await source.ReadAtLeastAsync(buffer.GetBuffer(),limit+1,throwOnEndOfStream:false,aborted);
            if (count > limit)
            {
                await source.CopyToAsync(Stream.Null,aborted);
                context.Response.StatusCode = 413;
                return;
            }
            buffer.SetLength(count);
            buffer.Position = 0;
            request.Body = buffer;
        }
        else if (buffer != null) await source.CopyToAsync(buffer,aborted);
        else if (exchange || launch || resume) await source.CopyToAsync(Stream.Null,aborted);
    }
    catch (BadHttpRequestException e) when (e.StatusCode == 413)
    {
        context.Response.StatusCode = 413;
        return;
    }

    if (mcp || control || extension)
    {
        var body = buffer!.ToArray();
        await Manage(() => mcp ? database.McpRequest(auth,body) :
            control ? database.DesktopRequest(desktop!,request.Path.Value!,body) :
            database.ExtensionRequest(request,body)).ExecuteAsync(context);
        return;
    }
    if (resume)
    {
        await Manage(() => {
            if (!database.CanResume(request)) return ResumeDenied();
            Interlocked.Exchange(ref used,1);
            return Results.Ok(new {token,scope=instance,desktop=true});
        }).ExecuteAsync(context);
        return;
    }
    if (launch)
    {
        if (desktop?.LaunchView(auth,consume:true) is not { } view)
        {
            context.Response.StatusCode = 401;
            return;
        }
        await Manage(() => {
            database.GrantBrowser(context.Response);
            Interlocked.Exchange(ref used,1);
            return Results.Ok(new {token,scope=instance,view});
        }).ExecuteAsync(context);
        return;
    }
    if (exchange && (DateTime.UtcNow >= deadline || Interlocked.Exchange(ref used,1) != 0))
    {
        context.Response.StatusCode = 401;
        return;
    }
    await next();
});
var web = Path.Combine(AppContext.BaseDirectory,"web");
if (!Directory.Exists(web)) web = Path.GetFullPath("apps/web/dist");
if (Directory.Exists(web))
{
    var files = new PhysicalFileProvider(web);
    app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files });
    app.UseStaticFiles(new StaticFileOptions { FileProvider = files });
}
app.MapPost("/api/session", () => new { token });
app.MapPost("/api/site-icon", (SiteIconRequest body,CancellationToken token) =>
    body.Url == null || ResourceAddress.Parse(body.Url) == null
        ? Task.FromResult(Results.BadRequest()) : database.SiteIcons.Fetch(body,token));
app.MapPost("/api/site-icon/read", (SiteIconRequest body) => database.SiteIcons.Read(body));
app.MapPost("/api/site-icon/confirm", (HttpResponse response, SiteIconConfirmation body) =>
    Manage(() => database.SiteIcons.Confirm(body,confirmed:revision =>
        response.Headers["Foltide-Icon-Revision"] = revision.ToString(System.Globalization.CultureInfo.InvariantCulture))));
app.MapPost("/api/desktop/port-info", (HttpContext context, EmptyRequest _) => {
    var prefs=database.ReadPreferences();
    return new {
        actualPort=context.Connection.LocalPort, configuredPort=prefs.EffectiveServicePort(),
        defaultPort=Preferences.CurrentDefaultPort, portFallback=desktop?.BusyPort!=null,
        busyPort=desktop?.BusyPort, ephemeral=ephemeral && prefs.ServicePort==null
    };
});
if (desktop != null)
    app.MapPost("/api/desktop-restart", (HttpResponse response, RestartRequest request) =>
        request.ConfiguredPort is int expected && expected!=database.ReadPreferences().EffectiveServicePort()
            ? Results.Conflict() : desktop.Restart(response));
app.MapPost("/api/extension/clients", (HttpRequest request, EmptyRequest _) =>
    Manage(() => database.Clients("http://"+request.Host.Value)));
app.MapPost("/api/extension/pairing-code", (HttpRequest request, EmptyRequest _) =>
    database.PairingCode("http://"+request.Host.Value));
app.MapPost("/api/extension/revoke", (RevokeExtension body) => Manage(() => database.Revoke(body.ClientId)));
app.MapPost("/api/mcp/clients", (HttpRequest request, System.Text.Json.JsonElement body) =>
    Manage(() => database.McpClients("http://"+request.Host.Value,body)));
app.MapPost("/api/mcp/clients/create", (HttpRequest request, System.Text.Json.JsonElement body) =>
    Manage(() => database.CreateMcpClient("http://"+request.Host.Value,body)));
app.MapPost("/api/mcp/clients/revoke", (System.Text.Json.JsonElement body) =>
    Manage(() => database.RevokeMcp(body,all:false)));
app.MapPost("/api/mcp/clients/revoke-all", (System.Text.Json.JsonElement body) =>
    Manage(() => database.RevokeMcp(body,all:true)));
app.MapPost("/api/library-generation", (EmptyRequest _) => database.LibraryGeneration());
app.MapPost("/api/library-changes", (EmptyRequest _) => database.LibraryChanges());
app.MapPost("/api/preferences", (PreferencesQuery query) => database.ReadPreferences());
app.MapPost("/api/save-preferences", (HttpRequest request, System.Text.Json.JsonElement body) =>
    database.InGeneration(request,() => database.SavePreferences(body)));
app.MapPost("/api/list", (HttpResponse response, ListOptions? options) =>
    database.ReadVersioned(response,() => options?.Organization == true
        ? database.ListOrganization() : Results.Ok(database.List())));
app.MapPost("/api/recycle-bin", (HttpResponse response, RecycleBinOptions options) =>
    database.ReadVersioned(response,() => database.RecycleBin(options)));
app.MapPost("/api/organize", (HttpRequest request, OrganizationCommand command) =>
    database.InGeneration(request,() => Write(() => database.Organize(command))));
app.MapPost("/api/preview-organize", (OrganizationCommand command) => database.PreviewOrganization(command));
app.MapPost("/api/check-organize", (OrganizationCommand command) => database.Organize(command,true));
app.MapPost("/api/preview-merge-tags", (TagMergeCommand command) => database.PreviewTagMerge(command));
app.MapPost("/api/merge-tags", (HttpRequest request, TagMergeCommand command) =>
    database.InGeneration(request,() => Write(() => database.MergeTags(command))));
app.MapPost("/api/check-merge-tags", (TagMergeCommand command) => database.MergeTags(command,true));
app.MapPost("/api/preview-delete", (DeleteCommand command) => database.PreviewDelete(command));
app.MapPost("/api/delete", (HttpRequest request, DeleteCommand command) =>
    database.InGeneration(request,() => Write(() => database.Delete(command))));
app.MapPost("/api/check-delete", (DeleteCommand command) => database.CheckDelete(command));
app.MapPost("/api/undo-delete", (HttpRequest request, DeleteCommand command) =>
    database.InGeneration(request,() => Write(() => database.UndoDelete(command))));
app.MapPost("/api/preview-restore", (DeleteCommand command) => database.PreviewRestore(command));
app.MapPost("/api/restore", (HttpRequest request, DeleteCommand command) =>
    database.InGeneration(request,() => Write(() => database.Restore(command))));
app.MapPost("/api/check-restore", (DeleteCommand command) => database.CheckRestore(command));
app.MapPost("/api/check-edit", (EditCommand edit) => database.Edit(edit, true));
app.MapPost("/api/edit", (HttpRequest request, EditCommand edit) =>
    database.InGeneration(request,() => Write(() => database.Edit(edit))));
app.MapPost("/api/check-save", (Capture capture) => database.Save(capture, true));
app.MapPost("/api/save", (HttpRequest request, Capture capture) =>
    database.InGeneration(request,() => Write(() => database.Save(capture))));
app.MapPost("/api/import-bookmarks/preview", (BookmarkRequest body) => Manage(() => database.Bookmarks(body,false))).WithMetadata(new FileUpload());
app.MapPost("/api/import-bookmarks/apply", (HttpRequest request, BookmarkRequest body) =>
    database.InGeneration(request,() => Manage(() => database.Bookmarks(body,true)))).WithMetadata(new FileUpload());
app.MapPost("/api/snapshots", (EmptyRequest _) => Manage(database.Snapshots));
app.MapPost("/api/snapshots/create", (EmptyRequest _) => Manage(database.ManualSnapshot));
app.MapPost("/api/snapshots/preview", (SnapshotRequest body) => Manage(() => database.RestoreSnapshot(body,false)));
app.MapPost("/api/snapshots/restore", (HttpRequest request, SnapshotRequest body) =>
    database.InGeneration(request,() => Manage(() => database.RestoreSnapshot(body,true))));
app.MapPost("/api/backup/export", (ExportRequest body) => Manage(() => database.ExportBackup(body)));
app.MapPost("/api/backup/preview", (BackupRequest body) => Manage(() => database.Backup(body,false))).WithMetadata(new FileUpload());
app.MapPost("/api/backup/restore", (HttpRequest request, BackupRequest body) =>
    database.InGeneration(request,() => Manage(() => database.Backup(body,true)))).WithMetadata(new FileUpload());
app.MapPost("/api/purge-preview", (PurgeRequest body) => Manage(() => database.Purge(body,false)));
app.MapPost("/api/purge", (HttpRequest request, PurgeRequest body) =>
    database.InGeneration(request,() => Manage(() => database.Purge(body,true))));

static bool DataError(Exception e) => e is IOException or UnauthorizedAccessException or Microsoft.Data.Sqlite.SqliteException
    or InvalidDataException or System.Text.Json.JsonException;
static IResult Unavailable() =>
    Results.Json(new {error="无法验证或写入本地数据，请检查保护快照、磁盘空间和文件权限。",errorCode="storage.unavailable"}, statusCode:503);

static IResult Manage(Func<IResult> execute)
{
    try { return execute(); }
    catch (Exception e) when (DataError(e)) { return Unavailable(); }
}

static IResult Write(Func<IResult> execute)
{
    try { return execute(); }
    catch (Microsoft.Data.Sqlite.SqliteException e) when (e.SqliteErrorCode is 5 or 6)
    {
        return Results.Json(new { state = "not-saved" }, statusCode: 503);
    }
}
if (desktop != null) database.PreferencesChanged = () => Console.WriteLine("preferences");
await app.StartAsync();
Console.WriteLine(app.Urls.Single());
await Task.Run(Console.ReadLine);
await app.StopAsync();
return 0;

sealed class FileUpload;

// Only the async JSON binder reads this stream. Kestrel owns the underlying stream
// and enforces the remaining drain budget even if the sender never ends the chunks.
sealed class UploadStream(Stream source,int remaining) : Stream
{
    public override async ValueTask<int> ReadAsync(Memory<byte> buffer,CancellationToken cancellationToken=default)
    {
        var read = await source.ReadAsync(buffer[..Math.Min(buffer.Length,remaining+1)],cancellationToken);
        if (read > remaining)
        {
            await source.CopyToAsync(Stream.Null,cancellationToken);
            throw new BadHttpRequestException("上传正文超限。",413);
        }
        remaining -= read;
        return read;
    }

    public override Task<int> ReadAsync(byte[] buffer,int offset,int count,CancellationToken cancellationToken) =>
        ReadAsync(buffer.AsMemory(offset,count),cancellationToken).AsTask();
    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
    public override int Read(byte[] buffer,int offset,int count) => throw new NotSupportedException();
    public override void Flush() => throw new NotSupportedException();
    public override long Seek(long offset,SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer,int offset,int count) => throw new NotSupportedException();
}

[System.Text.Json.Serialization.JsonUnmappedMemberHandling(System.Text.Json.Serialization.JsonUnmappedMemberHandling.Disallow)]
record EmptyRequest();
