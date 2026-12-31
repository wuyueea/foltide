using System.Diagnostics;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json;
using System.Text.Json.Serialization;

record DesktopPreferences(string TrayClick,bool QuickClipboard,string QuickHotkey,bool LaunchAtLogin,
    string StartView,string Accent,string Theme,string? Language=null,int? DefaultsVersion=null);
record Collection(string Id,string Name,string? Icon=null,string? Color=null);
record Tag(string Id,string Name);
record LibraryStatus(Collection[] Collections,Tag[] Tags,string LibraryId,string? Accent,string? Theme,string? Language=null);
record Grant(string LaunchCode);
record SavedItem(string Id,string Url,string Title,string? Note,int Version,
    [property:JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] string? SourceName=null,
    [property:JsonIgnore(Condition=JsonIgnoreCondition.WhenWritingNull)] string? SourceUrl=null,
    [property:JsonIgnore(Condition=JsonIgnoreCondition.WhenWriting)] Dictionary<string,int>? Versions=null);
record Receipt(string State,Guid? Op,int Changed,bool Existing,SavedItem Item,string[]? Groups,bool Inbox,string[]? Tags=null);
record Capture(Guid Op,string Url,string Title,string Note,string[] CollectionIds,string[] NewTags,bool Inbox,
    string? SourceName=null,string? SourceUrl=null,string[]? TagIds=null,string[]? NewCollections=null,
    string? LibraryId=null,string? ExpectedId=null);
record LookupResult(string State,SavedItem? Item,string[] Groups,string[] Tags,bool Inbox,string? Icon);
record IconResult(string Url,string DataUrl,string? Ticket);

sealed class HostClient(string directory,bool integrate) : IDisposable
{
    Process host = new();
    bool started;
    bool disposed;
    HttpClient? http;
    static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    public StreamReader Notifications => host.StandardOutput;
    public int ExitCode {get; private set;} = 1;
    public bool StopTimedOut {get; private set;}
    public bool CanSend => http!=null;

    public async Task Start(bool reopen=false)
    {
        StopTimedOut=false;
        var folder = AppContext.BaseDirectory;
        var dll = Path.Combine(folder,"Foltide.Host.dll");
        var runtime = Path.Combine(folder,"runtime","dotnet.exe");
        if (!File.Exists(dll))
        {
            folder = Path.GetFullPath(Path.Combine(folder,"../../../../.."));
            dll = Path.Combine(folder,"apps/host/bin/Debug/net10.0/Foltide.Host.dll");
            runtime = Path.GetFullPath(Path.Combine(System.Runtime.InteropServices.RuntimeEnvironment.GetRuntimeDirectory(),
                "../../../dotnet.exe"));
        }
        if (!File.Exists(dll) || !File.Exists(runtime)) throw new FileNotFoundException();
        var info = new ProcessStartInfo(runtime) {
            WorkingDirectory=folder,UseShellExecute=false,CreateNoWindow=true,
            RedirectStandardInput=true,RedirectStandardOutput=true,
            ArgumentList={dll,"--data-dir",directory,reopen || File.Exists(Path.Combine(directory,"library.sqlite3")) ? "open" : "create",
                "--desktop-mode"}
        };
        if (!integrate) info.ArgumentList.Add("--ephemeral-port");
        info.Environment["ASPNETCORE_ENVIRONMENT"] = info.Environment["DOTNET_ENVIRONMENT"] = "Production";
        host.StartInfo = info;
        host.Start();
        started=true;
        var secret = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        host.StandardInput.WriteLine(Convert.ToHexString(RandomNumberGenerator.GetBytes(32)));
        host.StandardInput.WriteLine(secret);
        var address = await Notifications.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(30)).ConfigureAwait(false);
        if (!Uri.TryCreate(address,UriKind.Absolute,out var uri) || uri.Host!="127.0.0.1" ||
            address!=$"http://127.0.0.1:{uri.Port}" || uri.Port<1024) throw new IOException();
        var client = new HttpClient(new HttpClientHandler {UseProxy=false,AllowAutoRedirect=false,UseCookies=false})
            {Timeout=TimeSpan.FromSeconds(10),BaseAddress=uri};
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",secret);
        http=client;
    }

    public async Task Restart()
    {
        http?.Dispose();
        http=null;
        await Task.Run(()=>StopHost(throwOnTimeout:true));
        if (ExitCode!=0) throw new IOException();
        host=new Process();
        await Start(reopen:true);
    }

    async Task<T> Post<T>(string route,object body) where T:class
    {
        using var content = new ByteArrayContent(JsonSerializer.SerializeToUtf8Bytes(body,Json));
        content.Headers.ContentType = new MediaTypeHeaderValue("application/json");
        var client=http ?? throw new IOException();
        using var response = await client.PostAsync("/api/desktop/"+route,content).ConfigureAwait(false);
        if (client!=http) throw new IOException();
        response.EnsureSuccessStatusCode();
        return JsonSerializer.Deserialize<T>(await response.Content.ReadAsByteArrayAsync().ConfigureAwait(false),Json)
            ?? throw new InvalidDataException();
    }

    public Task<DesktopPreferences> Preferences(bool? clipboard=null) =>
        Post<DesktopPreferences>("preferences",new {quickClipboard=clipboard});
    public Task<LibraryStatus> Status() => Post<LibraryStatus>("status",new {});
    public async Task<LookupResult> Lookup(string url,string libraryId)
    {
        var result=await Post<LookupResult>("lookup",new {url,libraryId});
        return result with {Groups=result.Groups ?? [],Tags=result.Tags ?? []};
    }
    public Task<IconResult> FetchIcon(string url,string libraryId) =>
        Post<IconResult>("site-icon",new {url,libraryId});
    public Task<IconResult> ConfirmIcon(string url,string ticket,string libraryId) =>
        Post<IconResult>("site-icon/confirm",new {url,ticket,libraryId});
    public Task<Receipt> Save(Capture capture) => Post<Receipt>("capture",capture);
    public Task<Receipt> Check(Capture capture) => Post<Receipt>("check-capture",capture);
    public async Task<string> Launch(string view,bool showPort=false)
    {
        var client=http ?? throw new IOException();
        var grant = await Post<Grant>("launch-code",new {view});
        if (client!=http || grant.LaunchCode is not {Length:64} || !grant.LaunchCode.All(char.IsAsciiHexDigit))
            throw new InvalidDataException();
        var section=showPort ? "&section=desktop" : "";
        return $"{client.BaseAddress}#launch={grant.LaunchCode}{section}&view={view}";
    }

    void StopHost(bool throwOnTimeout)
    {
        try
        {
            if (!started) return;
            started=false;
            ExitCode=1;
            try { host.StandardInput.Close(); }
            catch (Exception e) when (e is IOException or ObjectDisposedException or InvalidOperationException) { }
            if (!host.WaitForExit(5000))
            {
                try { host.Kill(entireProcessTree:true); }
                catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception or AggregateException) { }
                if (!host.WaitForExit(2000))
                {
                    StopTimedOut=true;
                    if (throwOnTimeout) throw new IOException(DesktopLocale.StopTimeout.Text);
                    return;
                }
            }
            ExitCode=host.ExitCode;
        }
        finally { host.Dispose(); }
    }

    public void Dispose()
    {
        if (disposed) return;
        disposed=true;
        try { http?.Dispose(); }
        catch (Exception) { }
        http=null;
        try { StopHost(throwOnTimeout:false); }
        catch (Exception) { ExitCode=1; }
    }
}
