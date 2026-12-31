using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

static class Palette
{
    public static string Mode(DesktopPreferences prefs)
    {
        if (prefs.Theme!="system") return prefs.Theme;
        try
        {
            using var key=Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
            if (key?.GetValue("AppsUseLightTheme") is int light) return light==0 ? "dark" : "light";
        }
        catch (Exception ex) when (ex is UnauthorizedAccessException or System.Security.SecurityException or IOException) { }
        return SystemColors.Window.GetBrightness()<0.5 ? "dark" : "light";
    }

    static readonly JsonElement Source=Read();
    static JsonElement Read()
    {
        using var stream=typeof(Palette).Assembly.GetManifestResourceStream("tokens.json")!;
        return JsonSerializer.Deserialize<JsonElement>(stream);
    }

    public static Dictionary<string,Color> Colors(string name,string? mode=null)
    {
        var section=Source.GetProperty(name);
        if (mode!=null) section=section.GetProperty(mode);
        return section.EnumerateObject().Where(p=>p.Value.GetString()!.StartsWith('#'))
            .ToDictionary(p=>p.Name,p=>ColorTranslator.FromHtml(p.Value.GetString()!));
    }
}

record Command(string Type,string? View=null,string? Url=null,string? Note=null,bool? Inbox=null,
    string[]? CollectionIds=null,string? Key=null,bool Composing=false,bool Confirm=false,
    string? Title=null,string? Tags=null,string? SourceName=null,string? SourceUrl=null,
    string[]? TagIds=null,string? Focus=null,string? Field=null,string? Value=null,
    string? Action=null,bool Repeat=false,string[]? NewCollections=null);

static class Program
{
    public static void Emit(object data) =>
        Console.WriteLine(JsonSerializer.Serialize(data,JsonSerializerOptions.Web));

    static string DefaultDataDirectory()
    {
        var adjacent=Path.Combine(AppContext.BaseDirectory,"data");
        if (Directory.Exists(adjacent) || File.Exists(Path.Combine(AppContext.BaseDirectory,"portable")))
            return adjacent;
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"foltide","data");
    }

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Length==1 && args[0] is "--version" or "-v")
        {
            var version=typeof(Program).Assembly.GetName().Version;
            Console.WriteLine("foltide "+(version is { } v ? $"{v.Major}.{v.Minor}.{v.Build}" : "0.2.0"));
            return 0;
        }
        var control=args.Contains("--control-stdio");
        var integrate=!control && !args.Contains("--no-os-integration");
        string? directory=null;
        var silent=false;
        for (int i=0;i<args.Length;i++)
        {
            switch (args[i])
            {
                case "--data-dir" when i+1<args.Length && directory==null && !args[i+1].StartsWith("--"):
                    directory=args[++i];
                    break;
                case "--silent": silent=true; break;
                case "--control-stdio" or "--no-os-integration": break;
                default: return 1;
            }
        }
        if (!integrate && (string.IsNullOrWhiteSpace(directory) || !Console.IsInputRedirected ||
            !Console.IsOutputRedirected)) return 1;
        if (!integrate)
        {
            Console.InputEncoding=new UTF8Encoding(false);
            Console.OutputEncoding=new UTF8Encoding(false);
        }
        var running=false;
        try
        {
            directory ??= DefaultDataDirectory();
            directory=Path.TrimEndingDirectorySeparator(Path.GetFullPath(directory));
            var hash=SHA256.HashData(Encoding.UTF8.GetBytes(directory.ToUpperInvariant()));
            using var mutex=new Mutex(true,@"Local\foltide-"+Convert.ToHexString(hash),out var owner);
            if (!owner)
            {
                if (!integrate) Emit(new {type="duplicate"});
                return 0;
            }
            ApplicationConfiguration.Initialize();
            var host=new HostClient(directory,integrate);
            using (host)
            {
                host.Start().GetAwaiter().GetResult();
                using var app=new DesktopContext(host,integrate,directory,silent);
                running=true;
                Application.Run(app);
            }
            if (host.StopTimedOut)
            {
                if (integrate) MessageBox.Show(DesktopLocale.HostTimeout.Text,"Foltide");
                else Emit(new {error=DesktopLocale.StopError.Text});
                return 1;
            }
            return host.ExitCode;
        }
        catch when (!running)
        {
            if (integrate) MessageBox.Show(DesktopLocale.StartError.Text,"Foltide");
            else Emit(new {error=DesktopLocale.DesktopStartError.Text});
            return 1;
        }
    }
}

sealed class DesktopContext : ApplicationContext
{
    readonly HostClient host;
    readonly QuickWindow quick;
    readonly TrayMenu commands;
    readonly Integration? shell;
    readonly Control pump;
    DesktopPreferences preferences;
    bool closing;
    int revision;
    bool restarting;
    ExitPrompt? exitPrompt;

    public DesktopContext(HostClient client,bool integrate,string directory,bool silent)
    {
        host=client;
        preferences=host.Preferences().GetAwaiter().GetResult();
        quick=new QuickWindow(host,integrate,directory);
        quick.OpenLibrary+=(id,bin)=>_=OpenBrowser("library",item:id,bin:bin);
        void Reveal()
        {
            if (!closing && !restarting && exitPrompt==null) _=quick.Begin(quick.Reveal);
        }
        commands=new TrayMenu(Open,Reveal,()=>Exit(false,prompt:true));
        ApplyPreferences();
        if (integrate)
        {
            shell=new Integration(directory,()=>preferences.TrayClick,Open,Reveal,commands);
            pump=shell;
        }
        else pump=new Control();
        _=pump.Handle;
        pump.BeginInvoke(async ()=>{
            _=WatchHost();
            if (shell!=null)
            {
                _=quick.Prewarm();
                shell.Apply(preferences);
                if (!silent) Open(preferences.StartView);
            }
            else
            {
                Program.Emit(new {type="ready",osIntegration=false});
                await ControlLoop();
            }
        });
    }

    async Task WatchHost()
    {
        try
        {
            while (!closing && await host.Notifications.ReadLineAsync() is { } message)
            {
                if (closing) return;
                switch (message)
                {
                    case "preferences": await RefreshPreferences(); break;
                    case "restart":
                        // Keep the quick window and its draft alive across the host change.
                        restarting=true;
                        try
                        {
                            while (quick.Busy) await Task.Delay(30);
                            await host.Restart();
                            await RefreshPreferences();
                        }
                        catch (Exception)
                        {
                            shell?.Warn(DesktopLocale.RestartWarning.Text);
                            if (shell==null) Program.Emit(new {error=DesktopLocale.RestartError.Text});
                            return;
                        }
                        finally { restarting=false; }
                        await OpenBrowser("settings",showPort:true);
                        break;
                }
            }
        }
        catch (IOException) { }
        if (closing) return;
        shell?.Warn(DesktopLocale.HostExited.Text);
        if (!quick.Draft && !quick.Pending && !quick.Busy && exitPrompt==null) Exit(true);
    }

    void ApplyPreferences()
    {
        DesktopLocale.Apply(preferences.Language);
        commands.ApplyLocale(DesktopLocale.Current);
        exitPrompt?.ApplyLocale();
        quick.Apply(preferences);
        shell?.Apply(preferences);
    }

    async Task RefreshPreferences()
    {
        var read=++revision;
        try
        {
            var latest=await host.Preferences();
            if (closing || read!=revision) return;
            preferences=latest;
            ApplyPreferences();
        }
        catch (Exception)
        {
            if (closing) return;
            quick.Apply(preferences);
            shell?.Warn(DesktopLocale.PreferencesError.Text);
        }
    }

    void Open(string view) => _=OpenBrowser(view);

    async Task OpenBrowser(string view,bool showPort=false,string? item=null,bool bin=false)
    {
        try
        {
            var url=await host.Launch(view,showPort);
            if (view=="library")
            {
                if (Guid.TryParseExact(item,"D",out var id)) url+="&item="+id.ToString("D");
                if (bin) url+="&bin=1";
            }
            if (closing) return;
            if (shell==null) Program.Emit(new {type="restart",url});
            else Process.Start(new ProcessStartInfo(url) {UseShellExecute=true})?.Dispose();
        }
        catch
        {
            if (closing) return;
            if (shell==null) Program.Emit(new {error=DesktopLocale.LaunchError.Text});
            else shell.Warn(DesktopLocale.BrowserError.Text);
        }
    }

    bool Exit(bool confirm,bool prompt=false)
    {
        if (closing) return true;
        if (exitPrompt!=null) return false;
        if (restarting)
        {
            shell?.Warn(DesktopLocale.Restarting.Text);
            return false;
        }
        if (quick.Busy)
        {
            shell?.Warn(DesktopLocale.Busy.Text);
            return false;
        }
        if ((quick.Draft || quick.Pending) && !confirm)
        {
            if (!prompt) return false;
            using var dialog=new ExitPrompt(preferences,quick.Pending);
            exitPrompt=dialog;
            try
            {
                if (dialog.ShowDialog(quick.Visible ? quick : null)!=DialogResult.Yes)
                {
                    pump.BeginInvoke(commands.RestoreEntry);
                    return false;
                }
            }
            finally { exitPrompt=null; }
            // Modal dispatch can process a restart notification.
            if (restarting || quick.Busy) return false;
        }
        closing=true;
        if (shell==null)
        {
            Program.Emit(new {type="exiting"});
            _=ExitIsolated();
        }
        else ExitThread();
        return true;
    }

    async Task ExitIsolated()
    {
        // Keep pumping STA callbacks until WebView2 releases its temporary profile.
        await quick.ReleaseIsolatedView();
        ExitThread();
    }

    async Task ControlLoop()
    {
        // Console.In is synchronous even for ReadLineAsync. Keep the STA pumping.
        while (!closing)
        {
            var line=await Task.Run(Console.ReadLine);
            if (line==null)
            {
                while (restarting || quick.Busy) await Task.Delay(30);
                Exit(true);
                return;
            }
            try
            {
                var command=JsonSerializer.Deserialize<Command>(line,JsonSerializerOptions.Web) ?? throw new JsonException();
                switch (command.Type)
                {
                    case "exit":
                        if (!Exit(command.Confirm)) Program.Emit(new {type="draft-protected",pending=quick.Pending});
                        break;
                    case "tray":
                        commands.SetShortcut(preferences.QuickHotkey,null);
                        if (command.Action=="open") commands.Show(quick.PointToScreen(Point.Empty));
                        if (command.Action=="exit") commands.Items["exit"]!.PerformClick();
                        if (!closing) Program.Emit(new {
                            items=commands.Items.Cast<ToolStripItem>().Select(item=>item is ToolStripSeparator ? null : item.Text),
                            shortcut=commands.Quick.ShortcutKeyDisplayString ?? "",
                            quickEnabled=commands.Quick.Enabled,
                            focus=commands.Visible ? commands.Items.Cast<ToolStripItem>().FirstOrDefault(i=>i.Selected)?.Name : null
                        });
                        break;
                    case "launch":
                        Program.Emit(new {url=await host.Launch(command.View ?? preferences.TrayClick)});
                        break;
                    case "status": Program.Emit(new {preferences}); break;
                    default: Program.Emit(await quick.ControlCommand(command)); break;
                }
            }
            catch { Program.Emit(new {error=DesktopLocale.CommandError.Text}); }
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            closing=true;
            pump.Dispose();
            commands.Dispose();
            quick.Dispose();
        }
        base.Dispose(disposing);
    }
}
