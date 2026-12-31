using Microsoft.Win32;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;

static class DesktopArt
{
    public static void Mark(Graphics g,RectangleF bounds,Dictionary<string,Color> accent)
    {
        var state=g.Save();
        g.SmoothingMode=SmoothingMode.AntiAlias;
        g.TranslateTransform(bounds.X,bounds.Y);
        g.ScaleTransform(bounds.Width/32,bounds.Height/32);
        using var brand=new SolidBrush(accent["brand"]);
        using var wave=new SolidBrush(accent["wave"]);
        using var fold=new GraphicsPath();
        fold.AddLine(2,28,2,14);
        fold.AddBezier(2,14,2,9,4,7,9,5.5f);
        fold.AddLine(9,5.5f,25,1);
        fold.AddBezier(25,1,27,0,27,2,27,4);
        fold.AddBezier(27,4,27,7,27,8,24,8.8f);
        fold.AddLine(24,8.8f,11,12.5f);
        fold.AddBezier(11,12.5f,7,13.5f,5.6f,15,5.6f,19);
        fold.AddLine(5.6f,19,5.6f,28);
        fold.AddBezier(5.6f,28,5.6f,30.4f,2,30.4f,2,28);
        g.FillPath(brand,fold);
        fold.Reset();
        fold.AddLine(8,30,8,21);
        fold.AddBezier(8,21,8,17,9,15,13,14);
        fold.AddLine(13,14,28,10);
        fold.AddBezier(28,10,30,9,30,11,30,13);
        fold.AddBezier(30,13,30,16,30,17,27,18);
        fold.AddLine(27,18,15,21.5f);
        fold.AddBezier(15,21.5f,12,22,11.6f,24,11.6f,26);
        fold.AddLine(11.6f,26,11.6f,30);
        fold.AddBezier(11.6f,30,11.6f,32,8,32,8,30);
        g.FillPath(wave,fold);
        g.Restore(state);
    }

    public static Bitmap CommandIcon(string command,Color color,int size)
    {
        var bitmap=new Bitmap(size,size);
        using var g=Graphics.FromImage(bitmap);
        g.SmoothingMode=SmoothingMode.AntiAlias;
        g.ScaleTransform(size/24f,size/24f);
        using var pen=new Pen(color,1.8f) {LineJoin=LineJoin.Round,StartCap=LineCap.Round,EndCap=LineCap.Round};
        var icon=command switch {
            "library"=>"Layers","home"=>"House","quick"=>"BookmarkPlus",
            "settings"=>"Settings","exit"=>"Power",_=>"Folder"
        };
        DesktopChrome.DrawLucide(g,pen,icon);
        return bitmap;
    }
}

// Keep menu commands usable even if Windows declines the optional hotkey.
sealed class TrayMenu : ContextMenuStrip
{
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(nint hwnd,int attr,ref int value,int size);
    public ToolStripMenuItem Quick { get; }
    readonly ToolStripMenuItem exitItem;
    Point? anchor;

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        int round=2; // DWMWCP_ROUND
        if (OperatingSystem.IsWindowsVersionAtLeast(10,0,22000))
            DwmSetWindowAttribute(Handle,33,ref round,sizeof(int));
    }

    public TrayMenu(Action<string> open,Action quick,Action exit)
    {
        Font=new Font("Microsoft YaHei UI",10);
        Padding=new Padding(6,6,6,6);
        ToolStripMenuItem Add(string name,Action run)
        {
            var item=new ToolStripMenuItem("",null,(_,_)=>run()) {Name=name,Padding=new Padding(6,7,10,7)};
            Items.Add(item);
            return item;
        }
        Add("library",()=>open("library"));
        Add("home",()=>open("home"));
        Quick=Add("quick",quick);
        Items.Add(new ToolStripSeparator());
        Add("settings",()=>open("settings"));
        exitItem=Add("exit",exit);
        Opened+=(_,_)=>anchor=Location;
    }

    public void ApplyLocale(string locale)
    {
        Items["library"]!.Text=DesktopLocale.OpenLibrary.In(locale);
        Items["home"]!.Text=DesktopLocale.OpenHome.In(locale);
        Quick.Text=DesktopLocale.QuickCollect.In(locale);
        Items["settings"]!.Text=DesktopLocale.Settings.In(locale);
        exitItem.Text=DesktopLocale.Exit.In(locale);
    }

    public void ApplyTheme(string mode)
    {
        var colors=Palette.Colors(mode);
        Renderer=new MenuRenderer(colors,Palette.Colors("pine",mode));
        BackColor=colors["card"];
        var size=LogicalToDeviceUnits(18);
        ImageScalingSize=new Size(size,size);
        foreach (var item in Items.OfType<ToolStripMenuItem>())
        {
            item.ForeColor=colors["foreground"];
            var previous=item.Image;
            item.Image=DesktopArt.CommandIcon(item.Name!,item.ForeColor,size);
            previous?.Dispose();
        }
    }

    // Isolated preview of the actual menu. No NotifyIcon or OS registration.
    public new static Bitmap Capture(string mode)
    {
        using var menu=new TrayMenu(_=>{},()=>{},()=>{});
        menu.ApplyLocale(DesktopLocale.Current);
        menu.ApplyTheme(mode);
        menu.Quick.ShortcutKeyDisplayString="Ctrl+Alt+F";
        menu.Size=menu.GetPreferredSize(Size.Empty);
        menu.PerformLayout();
        var bitmap=new Bitmap(menu.Width,menu.Height);
        menu.DrawToBitmap(bitmap,menu.ClientRectangle);
        return bitmap;
    }

    // A missing or declined registration leaves the ordinary menu action intact.
    public string SetShortcut(string requested,Func<uint,uint,bool>? register)
    {
        Quick.ShortcutKeyDisplayString="";
        if (requested=="") return "";
        var (modifiers,key)=requested switch {
            "Alt+Shift+F" => (5u,Keys.F),
            "Ctrl+Alt+F" => (3u,Keys.F),
            "Ctrl+Shift+Y" => (6u,Keys.Y),
            _ => throw new InvalidDataException()
        };
        if (register?.Invoke(modifiers|0x4000,(uint)key)!=true) return "";
        Quick.ShortcutKeyDisplayString=requested;
        return requested;
    }

    public void RestoreEntry()
    {
        if (IsDisposed || anchor==null) return;
        Show(anchor.Value);
        Focus();
        exitItem.Select();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !IsDisposed)
        {
            foreach (var item in Items.OfType<ToolStripMenuItem>()) item.Image?.Dispose();
            Font.Dispose();
        }
        base.Dispose(disposing);
    }
}

sealed class ExitPrompt : Form
{
    readonly Font promptFont=new("Microsoft YaHei UI",10);
    readonly Font questionFont;
    public Action ApplyLocale { get; }

    sealed class Choice(Color normal,Color hover,Color ring,bool closeIcon=false) : Button
    {
        protected override void OnPaint(PaintEventArgs e)
        {
            var g=e.Graphics;
            g.SmoothingMode=SmoothingMode.AntiAlias;
            g.Clear(Parent!.BackColor);
            var radius=LogicalToDeviceUnits(new Size(7,7));
            using var brush=new SolidBrush(ClientRectangle.Contains(PointToClient(MousePosition)) ? hover : normal);
            g.FillRoundedRectangle(brush,ClientRectangle,radius);
            if (closeIcon)
            {
                var state=g.Save();
                int size=LogicalToDeviceUnits(16);
                g.TranslateTransform((ClientSize.Width-size)/2f,(ClientSize.Height-size)/2f);
                g.ScaleTransform(size/24f,size/24f);
                using var stroke=new Pen(ForeColor,1.7f) {StartCap=LineCap.Round,EndCap=LineCap.Round};
                DesktopChrome.DrawLucide(g,stroke,"X");
                g.Restore(state);
            }
            else TextRenderer.DrawText(g,Text,Font,ClientRectangle,ForeColor,
                TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter|TextFormatFlags.SingleLine|TextFormatFlags.NoPadding);
            if (!Focused) return;
            var width=LogicalToDeviceUnits(2);
            using var pen=new Pen(ring,width);
            g.DrawRoundedRectangle(pen,Rectangle.Inflate(ClientRectangle,-width,-width),radius);
        }
    }

    public ExitPrompt(DesktopPreferences preferences,bool pending)
    {
        var mode=Palette.Mode(preferences);
        var colors=Palette.Colors(mode);
        var ring=Palette.Colors("pine",mode)["ring"];
        Text="Foltide";
        StartPosition=FormStartPosition.CenterScreen;
        ShowInTaskbar=false;
        FormBorderStyle=FormBorderStyle.None;
        AutoScaleMode=AutoScaleMode.None;
        BackColor=colors["card"];
        ForeColor=colors["foreground"];
        Paint+=(_,e)=>{
            e.Graphics.SmoothingMode=SmoothingMode.AntiAlias;
            using var pen=new Pen(colors["border"]);
            e.Graphics.DrawRoundedRectangle(pen,new Rectangle(0,0,ClientSize.Width-1,ClientSize.Height-1),
                LogicalToDeviceUnits(new Size(10,10)));
        };
        Font=promptFont;
        questionFont=new Font(promptFont,FontStyle.Bold);
        var question=new Label {
            TextAlign=ContentAlignment.MiddleLeft,Font=questionFont
        };
        var warning=new Label {
            ForeColor=colors["secondary"],Visible=pending
        };
        var cancel=new Choice(BackColor,colors["hover"],ring) {
            DialogResult=DialogResult.Cancel,TabIndex=0
        };
        var discard=new Choice(colors["destructive"],ControlPaint.Dark(colors["destructive"],0.08f),colors["primary-foreground"]) {
            DialogResult=DialogResult.Yes,TabIndex=1,ForeColor=colors["primary-foreground"]
        };
        var close=new Choice(BackColor,colors["hover"],ring,closeIcon:true) {
            ForeColor=colors["secondary"],DialogResult=DialogResult.Cancel,TabIndex=2
        };
        Controls.AddRange([question,warning,cancel,discard,close]);
        CancelButton=cancel;
        AcceptButton=cancel;
        ActiveControl=cancel;
        void Arrange()
        {
            int D(int n)=>LogicalToDeviceUnits(n);
            bool english=DesktopLocale.Current=="en";
            int height=pending ? 162 : 110;
            int width=english ? 382 : 332;
            int action=english ? 136 : 100;
            ClientSize=new Size(D(width),D(height));
            question.SetBounds(D(16),D(12),D(width-64),D(32));
            warning.SetBounds(D(16),D(48),D(width-32),D(54));
            close.SetBounds(D(width-44),D(12),D(32),D(32));
            cancel.SetBounds(D(width-action-96),D(height-49),D(72),D(34));
            discard.SetBounds(D(width-action-16),D(height-49),D(action),D(34));
            using var outline=new GraphicsPath();
            outline.AddRoundedRectangle(ClientRectangle,new Size(D(10),D(10)));
            var before=Region;
            Region=new Region(outline);
            before?.Dispose();
        }
        ApplyLocale=()=>{
            question.Text=pending ? DesktopLocale.PendingExit.Text : DesktopLocale.DiscardExit.Text;
            warning.Text=DesktopLocale.ExitWarning.Text;
            cancel.Text=DesktopLocale.Cancel.Text;
            discard.Text=DesktopLocale.Discard.Text;
            close.AccessibleName=DesktopLocale.CloseDialog.Text;
            Arrange();
        };
        ApplyLocale();
        Load+=(_,_)=>Arrange();
        DpiChanged+=(_,_)=>BeginInvoke(Arrange);
    }

    protected override void Dispose(bool disposing)
    {
        bool release=disposing && !IsDisposed;
        var region=release ? Region : null;
        if (release) Region=null;
        base.Dispose(disposing);
        if (!release) return;
        region?.Dispose();
        questionFont.Dispose();
        promptFont.Dispose();
    }
}

// Only constructed for interactive desktop runs.
sealed class Integration : Control
{
    [DllImport("user32.dll")] static extern bool RegisterHotKey(nint window,int id,uint modifiers,uint key);
    [DllImport("user32.dll")] static extern bool UnregisterHotKey(nint window,int id);
    [DllImport("user32.dll")] static extern bool DestroyIcon(nint icon);
    const int HotkeyId=1;
    const string RunKey=@"Software\Microsoft\Windows\CurrentVersion\Run";
    readonly NotifyIcon tray=new() {Text="Foltide"};
    readonly TrayMenu menu;
    Icon? icon;
    readonly Action showQuick;
    readonly string loginCommand;
    string hotkey="";
    bool login;

    public Integration(string directory,Func<string> leftClick,Action<string> open,Action quick,TrayMenu commands)
    {
        loginCommand=$"\"{Environment.ProcessPath}\" --silent --data-dir \"{directory}\"";
        showQuick=quick;
        menu=commands;
        tray.ContextMenuStrip=menu;
        long lastOpen=-SystemInformation.DoubleClickTime;
        tray.MouseClick+=(_,e)=>{
            if (e.Button!=MouseButtons.Left) return;
            var now=Environment.TickCount64;
            if (now-lastOpen<SystemInformation.DoubleClickTime) return;
            lastOpen=now;
            open(leftClick());
        };
    }

    void PaintIcon()
    {
        using var bitmap=new Bitmap(32,32);
        using var graphics=Graphics.FromImage(bitmap);
        DesktopArt.Mark(graphics,new RectangleF(0,0,32,32),Palette.Colors("pine","light"));
        var handle=bitmap.GetHicon();
        var old=icon;
        try { icon=(Icon)Icon.FromHandle(handle).Clone(); }
        finally { DestroyIcon(handle); }
        tray.Icon=icon;
        tray.Visible=true;
        old?.Dispose();
    }

    public void Warn(string message) => tray.ShowBalloonTip(4000,"Foltide",message,ToolTipIcon.Warning);

    public void Apply(DesktopPreferences prefs)
    {
        if (icon==null) PaintIcon();
        menu.ApplyTheme(Palette.Mode(prefs));
        if (hotkey!=prefs.QuickHotkey)
        {
            if (hotkey!="") UnregisterHotKey(Handle,HotkeyId);
            hotkey=menu.SetShortcut(prefs.QuickHotkey,(modifiers,key)=>RegisterHotKey(Handle,HotkeyId,modifiers,key));
            if (hotkey!=prefs.QuickHotkey) Warn(DesktopLocale.HotkeyTaken.Text);
        }
        if (login==prefs.LaunchAtLogin) return;
        try
        {
            using var key=Registry.CurrentUser.CreateSubKey(RunKey);
            if (prefs.LaunchAtLogin) key.SetValue("Foltide",loginCommand);
            else if (key.GetValue("Foltide") as string==loginCommand) key.DeleteValue("Foltide",false);
            login=prefs.LaunchAtLogin;
        }
        catch (Exception e) when (e is UnauthorizedAccessException or IOException or System.Security.SecurityException)
        {
            Warn(DesktopLocale.LoginError.Text);
        }
    }

    protected override void WndProc(ref Message message)
    {
        if (message.Msg==0x0312 && message.WParam==HotkeyId) showQuick(); // WM_HOTKEY
        else base.WndProc(ref message);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !IsDisposed)
        {
            if (hotkey!="") UnregisterHotKey(Handle,HotkeyId);
            tray.Visible=false;
            tray.Dispose();
            icon?.Dispose();
        }
        base.Dispose(disposing);
    }
}

sealed class MenuRenderer(Dictionary<string,Color> colors,Dictionary<string,Color> accent) : ToolStripRenderer
{
    protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e)
    {
        var size=e.ToolStrip.ClientSize;
        using var pen=new Pen(colors["border"]);
        e.Graphics.DrawRectangle(pen,0,0,size.Width-1,size.Height-1);
    }

    protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e)
    {
        if (!e.Item.Selected) return;
        using var brush=new SolidBrush(accent["selection"]);
        e.Graphics.SmoothingMode=SmoothingMode.AntiAlias;
        var width=Math.Min(e.Item.Width,e.ToolStrip!.ClientSize.Width-e.Item.Bounds.Left-5);
        e.Graphics.FillRoundedRectangle(brush,new Rectangle(0,1,width,e.Item.Height-2),new Size(8,8));
    }

    protected override void OnRenderItemImage(ToolStripItemImageRenderEventArgs e)
    {
        if (e.Image==null) return;
        var bounds=e.ImageRectangle;
        bounds.Offset(5,0);
        if (!e.Item.Selected) e.Graphics.DrawImage(e.Image,bounds);
        else
        {
            using var selected=DesktopArt.CommandIcon(e.Item.Name!,accent["ring"],bounds.Width);
            e.Graphics.DrawImage(selected,bounds);
        }
    }

    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
    {
        if (e.Item is ToolStripMenuItem item && !string.IsNullOrEmpty(item.ShortcutKeyDisplayString)
            && e.Text==item.ShortcutKeyDisplayString)
        {
            e.TextColor=colors["secondary"];
            using var shortcut=new Font(item.Font.FontFamily,8.25f);
            e.TextFont=shortcut;
            base.OnRenderItemText(e);
            return;
        }
        var bounds=e.TextRectangle;
        bounds.Offset(6,0);
        e.TextRectangle=bounds;
        e.TextColor=e.Item.Selected ? accent["ring"] : colors["foreground"];
        base.OnRenderItemText(e);
    }

    protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e)
    {
        int inset=e.ToolStrip?.LogicalToDeviceUnits(10) ?? 10;
        using var pen=new Pen(colors["divider"]);
        e.Graphics.DrawLine(pen,inset,e.Item.Height/2,e.Item.Width-inset,e.Item.Height/2);
    }
}
