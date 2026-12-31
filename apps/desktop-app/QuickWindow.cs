using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed partial class QuickWindow : Form
{
    [DllImport("user32.dll")] static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(nint window);
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern nint SendMessage(nint window,int message,nint wParam,nint lParam);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(nint hwnd,int attribute,ref int value,int size);
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint action,uint param,out int value,uint flags);

    readonly WebView2 view=new() {Dock=DockStyle.Fill,AllowExternalDrop=false};
    readonly string userDataFolder;
    readonly TaskCompletionSource ready=new(TaskCreationOptions.RunContinuationsAsynchronously);
    readonly TaskCompletionSource browserExited=new(TaskCreationOptions.RunContinuationsAsynchronously);
    readonly System.Windows.Forms.Timer resizeTimer=new() {Interval=15};
    Task? startup;
    CoreWebView2Environment? environment;
    DesktopMessage? unavailable;
    nint previous;
    int widthLimit,heightLimit,maxHeight=690,desiredHeight=382;
    int fromHeight;
    long resizeStart;

    public QuickWindow(HostClient client,bool osIntegration,string dataDirectory)
    {
        host=client;
        session=new QuickSession(host);
        integrate=osIntegration;
        userDataFolder=integrate
            ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Foltide.WebView2",
                Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(dataDirectory.ToUpperInvariant())))[..16])
            : Path.Combine(Path.GetTempPath(),"foltide-wv2-"+Guid.NewGuid().ToString("N"));
        Text="Foltide";
        FormBorderStyle=FormBorderStyle.None;
        MaximizeBox=MinimizeBox=false;
        StartPosition=FormStartPosition.Manual;
        AutoScaleMode=AutoScaleMode.None;
        ClientSize=new(442,382);
        Controls.Add(view);
        successTimer.Tick+=(_,_)=>{ successTimer.Stop(); iconUpdated=false; Push(); };
        delay.Tick+=async (_,_)=>{
            if (!Visible || Pending) delay.Stop();
            else if (!Busy) await RefreshCatalog();
        };
        resizeTimer.Tick+=(_,_)=>Arrange(animate:true);
        DpiChanged+=(_,_)=>BeginInvoke(()=>{ Arrange(); Push(); });
        FormClosing+=(_,e)=>{
            if (e.CloseReason!=CloseReason.UserClosing) return;
            e.Cancel=true;
            if (confirming) CancelClear(); else Dismiss();
        };
    }

    public Task Prewarm()=>startup??=Initialize();

    string QuickFolder()
    {
        string folder=Path.Combine(AppContext.BaseDirectory,"quick");
#if DEBUG
        if (!File.Exists(Path.Combine(folder,"index.html")))
        {
            string root=(!integrate ? Environment.GetEnvironmentVariable("FoltideSource") : null)
                ?? Path.GetFullPath(Path.Combine(AppContext.BaseDirectory,"../../../../.."));
            return Path.Combine(root,"apps/desktop-app/quick-ui/dist");
        }
#endif
        return folder;
    }

    async Task Initialize()
    {
        try
        {
            _=Handle;
            _=view.Handle;
            Arrange();
            var folder=QuickFolder();
            if (!File.Exists(Path.Combine(folder,"index.html"))) throw new FileNotFoundException();
            if (!string.IsNullOrEmpty(Environment.GetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER")))
                throw new InvalidOperationException();
            var options=new CoreWebView2EnvironmentOptions {ExclusiveUserDataFolderAccess=true};
            environment=await CoreWebView2Environment.CreateAsync(userDataFolder:userDataFolder,options:options);
            if (IsDisposed) return;
            if (!string.Equals(Path.TrimEndingDirectorySeparator(environment.UserDataFolder),userDataFolder,StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException();
            await view.EnsureCoreWebView2Async(environment);
            if (IsDisposed) return;
            if (!integrate) environment.BrowserProcessExited+=(_,_)=>browserExited.TrySetResult();
            Configure(view.CoreWebView2,folder);
            await ready.Task.WaitAsync(TimeSpan.FromSeconds(15));
        }
        catch (WebView2RuntimeNotFoundException)
        {
            unavailable=DesktopLocale.MissingRuntime;
        }
        catch (Exception)
        {
            unavailable=DesktopLocale.LoadError;
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        ApplyFrame();
    }

    void ApplyFrame()
    {
        if (!IsHandleCreated || !OperatingSystem.IsWindowsVersionAtLeast(10,0,22000)) return;
        int round=2,dark=theme=="dark"?1:0;
        DwmSetWindowAttribute(Handle,33,ref round,sizeof(int)); // DWMWCP_ROUND
        DwmSetWindowAttribute(Handle,20,ref dark,sizeof(int));  // immersive dark mode
    }

    public void Apply(DesktopPreferences prefs)
    {
        Text="Foltide · "+DesktopLocale.QuickCollect.Text;
        clipboardEnabled=prefs.QuickClipboard;
        theme=Palette.Mode(prefs);
        BackColor=view.DefaultBackgroundColor=Palette.Colors(theme)["card"];
        ApplyFrame();
        Push();
    }

    void ResizeContent(int height)
    {
        if (height==desiredHeight) return;
        desiredHeight=height;
        fromHeight=Height;
        resizeStart=Environment.TickCount64;
        bool animate=integrate && Visible && SystemParametersInfo(0x1042,0,out var enabled,0) && enabled!=0;
        Arrange(animate:animate);
    }

    void Arrange(bool center=false,bool animate=false)
    {
        var area=Screen.FromControl(this).WorkingArea;
        int Units(int pixels)=>(int)Math.Floor(pixels*96d/DeviceDpi);
        int width=Math.Min(Units(area.Width),widthLimit>0?Math.Min(widthLimit,442):442);
        maxHeight=Math.Max(1,Math.Min(Units(area.Height)-8,heightLimit>0?heightLimit:690));
        int w=LogicalToDeviceUnits(width),h=LogicalToDeviceUnits(Math.Min(desiredHeight,maxHeight));
        double progress=animate?Math.Min(1,(Environment.TickCount64-resizeStart)/170d):1;
        resizeTimer.Enabled=progress<1 && h!=fromHeight;
        if (resizeTimer.Enabled) h+=(int)Math.Round((fromHeight-h)*Math.Pow(1-progress,3));
        int x=center ? area.Left+(area.Width-w)/2 : Left;
        int y=center ? area.Top+(area.Height-h)/2 : Top;
        Bounds=new(Math.Clamp(x,area.Left,area.Right-w),Math.Clamp(y,area.Top,area.Bottom-h),w,h);
    }

    public async Task Reveal()
    {
        var foreground=GetForegroundWindow();
        if (foreground!=Handle) previous=foreground;
        await Prewarm();
        if (unavailable!=null)
        {
            if (integrate) MessageBox.Show(unavailable.Value.Text,"Foltide",MessageBoxButtons.OK,MessageBoxIcon.Information);
            return;
        }
        if (!Visible)
        {
            if (integrate && clipboardEnabled && !Draft && !Pending && session.CanPrefill)
            {
                try
                {
                    var value=Clipboard.GetText().Trim();
                    if (value.Length<=2048 && ResourceAddress.Parse(value)!=null) Edit("url",value);
                }
                catch (ExternalException) {SetMessage("failed",DesktopLocale.ClipboardError);}
            }
            var area=Screen.FromHandle(previous).WorkingArea;
            Location=new(area.Left+(area.Width-Width)/2,area.Top+(area.Height-Height)/2);
            Arrange(center:true);
            Show();
        }
        Activate();
        view.Focus();
        Push(confirming?"cancel":"url");
        if (!confirming) await RefreshCatalog();
    }

    void Drag()
    {
        if (!Visible || MouseButtons!=MouseButtons.Left) return;
        ReleaseCapture();
        SendMessage(Handle,0x00a1,2,0); // WM_NCLBUTTONDOWN, HTCAPTION
        Arrange();
        Push();
    }

    void Dismiss()
    {
        confirming=false;
        bool focused=integrate && GetForegroundWindow()==Handle;
        Hide();
        Push();
        if (focused && previous!=0) SetForegroundWindow(previous);
    }

    void AskClear()
    {
        if (writing || !Draft || confirming) return;
        confirming=true;
        Push("cancel");
    }

    void CancelClear()
    {
        confirming=false;
        Push("clear");
    }

    void OpenTarget()
    {
        if (!CanOpen || writing) return;
        if (Pending) OpenLibrary?.Invoke(null,false);
        else OpenLibrary?.Invoke(savedItem?.Id ?? lookup?.Item?.Id,mode=="deleted" || lookup?.State=="deleted");
    }

    public async Task ReleaseIsolatedView()
    {
        if (integrate || environment==null || view.CoreWebView2==null) return;
        delay.Stop();
        successTimer.Stop();
        view.Dispose();
        // Shutdown may outlast the first few seconds, even for an empty profile.
        await Task.WhenAny(browserExited.Task,Task.Delay(14000));
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !IsDisposed)
        {
            delay.Dispose();
            successTimer.Dispose();
            resizeTimer.Dispose();
            view.Dispose();
            if (!integrate)
            {
                // Only ever clean the random directory we allocated, never a profile supplied by the runtime.
                for (int i=0;i<24;i++)
                {
                    try { Directory.Delete(userDataFolder,true); break; }
                    catch (DirectoryNotFoundException) { break; }
                    catch (Exception e) when (e is IOException or UnauthorizedAccessException) { Thread.Sleep(75); }
                }
            }
        }
        base.Dispose(disposing);
    }
}
