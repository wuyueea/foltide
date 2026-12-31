using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Connections;
using Microsoft.AspNetCore.Server.Kestrel.Transport.Sockets;

record LaunchRequest(string View);
record ClipboardPreference(bool? QuickClipboard);
[System.Text.Json.Serialization.JsonUnmappedMemberHandling(System.Text.Json.Serialization.JsonUnmappedMemberHandling.Disallow)]
record RestartRequest(int? ConfiguredPort=null);

// The control secret travels only over redirected stdin and loopback requests
// from the desktop process. A browser cannot use that channel with an Origin.
sealed class DesktopBridge(string secret)
{
    readonly List<(string Authorization,string View,long Until)> grants = new();
    public Guid IconClient { get; } = Guid.NewGuid();
    public int? BusyPort { get; private set; }
    int restarting;

    // Bind the socket Kestrel will use. A separate availability probe would race another listener.
    public Socket Bind(EndPoint endpoint)
    {
        if (endpoint is IPEndPoint {Port: >0} preferred)
        {
            try { return SocketTransportOptions.CreateDefaultBoundListenSocket(preferred); }
            catch (Exception e) when (e is IOException or SocketException or AddressInUseException)
            {
                BusyPort=preferred.Port;
            }
        }
        while (true)
        {
            var socket=SocketTransportOptions.CreateDefaultBoundListenSocket(new IPEndPoint(IPAddress.Loopback,0));
            if (socket.LocalEndPoint is IPEndPoint local && Preferences.BrowserPort(local.Port)) return socket;
            socket.Dispose();
        }
    }

    public IResult Restart(HttpResponse response)
    {
        if (Interlocked.Exchange(ref restarting,1)==0)
            response.OnCompleted(() => {
                Console.WriteLine("restart");
                return Task.CompletedTask;
            });
        return Results.Ok(new {restarting=true});
    }

    public bool Authorized(string authorization) => Credential.Matches(authorization,"Bearer " + secret);

    public IResult Issue(LaunchRequest request)
    {
        if (request.View is not ("library" or "home" or "settings")) return Results.BadRequest();
        lock (grants)
        {
            var now = Environment.TickCount64;
            grants.RemoveAll(grant=>grant.Until<=now);
            var launchCode = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
            grants.Add(("Bearer " + launchCode,request.View,now+30000));
            return Results.Ok(new {launchCode});
        }
    }

    public string? LaunchView(string authorization,bool consume)
    {
        lock (grants)
        {
            var index = -1;
            for (int i=0;i<grants.Count;i++)
                if (Credential.Matches(authorization,grants[i].Authorization)) index=i;
            if (index<0) return null;
            var entry = grants[index];
            if (consume) grants.RemoveAt(index);
            return Environment.TickCount64 < entry.Until ? entry.View : null;
        }
    }
}

sealed partial class Library
{
    const string BrowserCookie = "foltide_desktop";
    static readonly TimeSpan BrowserLifetime = TimeSpan.FromDays(30);
    record BrowserClient(string Hash, DateTimeOffset ExpiresAt);
    string BrowserPath => Path.Combine(DataDirectory,"browser-clients.json");

    BrowserClient[] ActiveBrowsers()
    {
        var file = new FileInfo(BrowserPath);
        if (!file.Exists) return [];
        if (file.Attributes.HasFlag(FileAttributes.ReparsePoint) || file.Length > 8192)
            throw new InvalidDataException();
        using var input = file.OpenRead();
        var clients = JsonSerializer.Deserialize<BrowserClient[]>(input,ExtensionJson);
        if (clients is not { Length: <= 8 } || clients.Any(c =>
            c?.Hash is not {Length:64} || !c.Hash.All(char.IsAsciiHexDigit))) throw new InvalidDataException();
        var now = DateTimeOffset.UtcNow;
        return clients.Where(c=>c.ExpiresAt>now).ToArray();
    }

    static byte[] BrowserHash(string grant) => SHA256.HashData(Encoding.ASCII.GetBytes(grant));

    public void GrantBrowser(HttpResponse response)
    {
        var grant = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        lock (gate)
        {
            var client = new BrowserClient(Convert.ToHexStringLower(BrowserHash(grant)),DateTimeOffset.UtcNow+BrowserLifetime);
            WriteClientFile(BrowserPath,ActiveBrowsers().Prepend(client).Take(8).ToArray());
        }
        response.Cookies.Append(BrowserCookie,grant,new CookieOptions {
            HttpOnly=true, SameSite=SameSiteMode.Strict, Path="/api", MaxAge=BrowserLifetime
        });
    }

    public bool CanResume(HttpRequest request)
    {
        if (request.Cookies[BrowserCookie] is not {Length:64} grant || !grant.All(char.IsAsciiHexDigit)) return false;
        var hash = BrowserHash(grant);
        lock (gate)
        {
            var matches = false;
            foreach (var client in ActiveBrowsers())
                matches |= CryptographicOperations.FixedTimeEquals(hash,Convert.FromHexString(client.Hash));
            return matches;
        }
    }

    public IResult DesktopRequest(DesktopBridge desktop,string path,byte[] body)
    {
        T Read<T>() where T:class => JsonSerializer.Deserialize<T>(body,ExtensionJson) ?? throw new JsonException();
        try
        {
            lock (gate)
            {
                switch (path)
                {
                    case "/api/desktop/launch-code": return desktop.Issue(Read<LaunchRequest>());
                    case "/api/desktop/status": return ExtensionStatus(Read<EmptyRequest>(),ExtensionScope());
                    case "/api/desktop/lookup": return ExtensionLookup(Read<ExtensionLookupRequest>());
                    case "/api/desktop/capture": return ExtensionCapture(Read<ExtensionCaptureRequest>());
                    case "/api/desktop/check-capture":
                        var input = Read<ExtensionCaptureRequest>();
                        // Checking an old operation must never create a missing library marker.
                        if (input.LibraryId!=null && !HasExtensionScope()) return LibraryReplaced();
                        return ExtensionCapture(input,checkOnly:true);
                    case "/api/desktop/site-icon":
                        return ExtensionFetch(Read<ExtensionIcon>(),desktop.IconClient,CancellationToken.None);
                    case "/api/desktop/site-icon/confirm":
                        return ExtensionConfirm(Read<ExtensionIconConfirmation>(),desktop.IconClient);
                    case "/api/desktop/preferences":
                        var prefs = ReadPreferences();
                        if (Read<ClipboardPreference>().QuickClipboard is bool enabled)
                        {
                            prefs = prefs with {QuickClipboard=enabled};
                            WritePreferences(prefs);
                        }
                        return Results.Ok(new {
                            trayClick=prefs.TrayClick ?? "library",quickClipboard=prefs.QuickClipboard ?? true,
                            quickHotkey=prefs.QuickHotkey ?? "",launchAtLogin=prefs.LaunchAtLogin ?? false,
                            prefs.StartView,prefs.Accent,prefs.Theme,prefs.Language,prefs.DefaultsVersion
                        });
                    default: return Results.NotFound();
                }
            }
        }
        catch (JsonException) { return Results.BadRequest(); }
    }
}
