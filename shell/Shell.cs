// 那一扇窗口：透明、置顶、不抢焦点，里面是 Edge 内核。加上托盘、快捷键、鼠标在哪、有几块屏幕。
// 主程序（main.mjs）在网页的 Worker 里跑，要外壳做的事走 Host.cs；坐标到这里都是真实像素，换算在 shell/js/app.mjs。
using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace AgentIsland {
  class Shell : Form {
    const string Origin = "https://island.app"; // 不是真的网站：每个请求都在 Host.cs 里就地回答，不出这台电脑
    readonly bool script;
    readonly string profile;
    CoreWebView2Environment env;
    CoreWebView2Controller view;
    NotifyIcon tray;
    IntPtr before; // 借键盘之前在用的那个窗口
    bool keyboard, dragging, wasInside;
    Point lastCursor;
    readonly DateTime born = DateTime.Now;
    readonly Queue<string> early = new Queue<string>(); // 页面还没好时来的事

    public static Shell Current;

    public Shell(string[] args, bool script) {
      Current = this;
      this.script = script;
      // 内核自己的缓存。跑脚本的各用各的：同时开着的几个共用一份，先退出的会把别人的也带走。
      profile = Path.Combine(Program.DataDir, script ? "edge-" + System.Diagnostics.Process.GetCurrentProcess().Id : "edge");
      Host.Args = args;
      Host.Script = script;
      Text = "Agent Island";
      FormBorderStyle = FormBorderStyle.None;
      StartPosition = FormStartPosition.Manual;
      AutoScaleMode = AutoScaleMode.None;
      ShowInTaskbar = false;
      Bounds = new Rectangle(0, 0, 1, 1);
      var margins = new Win.Margins { Left = -1, Right = -1, Top = -1, Bottom = -1 };
      Win.DwmExtendFrameIntoClientArea(Handle, ref margins); // 整扇窗口交给系统合成：黑底变透明
      Win.SetLayeredWindowAttributes(Handle, 0, 255, 2);
      BeginInvoke((Action)Start); // 等 Application.Run 转起来再开始：之前就失败的话，退出没人听得见，会留下一个看不见的进程
    }

    protected override CreateParams CreateParams {
      get {
        var p = base.CreateParams;
        p.ExStyle |= Win.WS_EX_NOACTIVATE | Win.WS_EX_TOOLWINDOW | Win.WS_EX_TOPMOST | Win.WS_EX_LAYERED | Win.WS_EX_TRANSPARENT;
        return p;
      }
    }
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override void OnPaintBackground(PaintEventArgs e) { e.Graphics.Clear(Color.Black); }
    /// 窗口什么时候显示由主程序说了算，Application.Run 不能自己把它亮出来。
    protected override void SetVisibleCore(bool on) { base.SetVisibleCore(on && shown); }
    bool shown;

    async void Start() {
      try {
        if (!script) foreach (var old in Directory.Exists(Program.DataDir) ? Directory.GetDirectories(Program.DataDir, "edge-*") : new string[0]) if (!Files.Alive(Path.GetFileName(old).Substring(5))) Edge.Forget(old);
        Edge.Kill(profile);
        var options = new CoreWebView2EnvironmentOptions(
          "--autoplay-policy=no-user-gesture-required" + // 提示音由页面里的 WebAudio 发，窗口从不拿焦点，没有"用户点过"这回事
          " --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-features=CalculateNativeWinOcclusion,msSmartScreenProtection");
        env = await CoreWebView2Environment.CreateAsync(null, profile, options);
        view = await env.CreateCoreWebView2ControllerAsync(Handle);
        var core = view.CoreWebView2;
        Edge.Own(core.BrowserProcessId);
        view.DefaultBackgroundColor = Color.Transparent;
        view.Bounds = ClientRectangle;
        view.IsVisible = !script;
        var s = core.Settings;
        s.AreBrowserAcceleratorKeysEnabled = s.AreDefaultContextMenusEnabled = s.AreDevToolsEnabled = s.IsStatusBarEnabled = s.IsZoomControlEnabled = s.IsPinchZoomEnabled = s.IsSwipeNavigationEnabled = s.IsBuiltInErrorPageEnabled = s.IsGeneralAutofillEnabled = s.IsPasswordAutosaveEnabled = false;
        core.NavigationStarting += delegate(object o, CoreWebView2NavigationStartingEventArgs e) { e.Cancel = !e.Uri.StartsWith(Origin + "/"); };
        core.NewWindowRequested += delegate(object o, CoreWebView2NewWindowRequestedEventArgs e) { e.Handled = true; };
        core.PermissionRequested += delegate(object o, CoreWebView2PermissionRequestedEventArgs e) { e.State = CoreWebView2PermissionState.Deny; };
        core.ProcessFailed += Failed;
        core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
        core.WebResourceRequested += Answer;
        core.NavigationCompleted += delegate { Flush(); };
        await core.AddScriptToExecuteOnDocumentCreatedAsync(File.ReadAllText(Path.Combine(Program.Root, "shell", "js", "page.js")));
        core.Navigate(Origin + (script ? "/shell/js/blank.html" : "/ui/index.html"));
        if (script) return;
        var watch = new Timer { Interval = 15 };
        watch.Tick += delegate { WatchCursor(); };
        watch.Start();
      } catch (WebView2RuntimeNotFoundException e) {
        Program.Log("没有 WebView2：" + e.Message);
        Fail(CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "zh" ? "灵动岛要用 Windows 自带的 Microsoft Edge WebView2，这台电脑上没有找到。\n\n点\"确定\"打开微软的下载页，装好以后再打开灵动岛。" : "Agent Island needs Microsoft Edge WebView2, which comes with Windows but is missing on this computer.\n\nClick OK to open Microsoft's download page. Install it, then open Agent Island again.");
      } catch (Exception e) {
        Program.Log("外壳起不来：" + e);
        Quit(1);
      }
    }

    void Fail(string text) {
      if (!script && MessageBox.Show(text, "Agent Island", MessageBoxButtons.OKCancel, MessageBoxIcon.Information) == DialogResult.OK) Run.Open("https://developer.microsoft.com/microsoft-edge/webview2/consumer/");
      Quit(1);
    }

    void Answer(object sender, CoreWebView2WebResourceRequestedEventArgs e) {
      var uri = new Uri(e.Request.Uri);
      Reply r;
      if (uri.GetLeftPart(UriPartial.Authority) != Origin) r = Reply.Status(403); // 页面自己不联网，联网都由主程序请外壳做
      else if (uri.AbsolutePath.StartsWith("/__host/")) {
        // 读写文件、跑命令只有主程序（Worker）能叫，页面叫不动：界面上显示的是别人写的文字。钥匙只给一次，见 Assets.Get。
        if (!e.Request.Headers.Contains("x-key") || e.Request.Headers.GetHeader("x-key") != Assets.Key) r = Reply.Status(403);
        else r = Host.Call(uri.AbsolutePath.Substring(8), Bytes(e.Request.Content));
      } else r = Assets.Get(Uri.UnescapeDataString(uri.AbsolutePath));
      e.Response = env.CreateWebResourceResponse(r.Body == null ? null : new MemoryStream(r.Body), r.Code, r.Code == 200 ? "OK" : "Error", "Content-Type: " + r.Type + "\nCache-Control: no-store" +
        "\nCross-Origin-Opener-Policy: same-origin\nCross-Origin-Embedder-Policy: require-corp"); // 有这两行才给 SharedArrayBuffer：core/hooks.mjs 要用它等一下再试
    }

    static byte[] Bytes(Stream s) {
      if (s == null) return new byte[0];
      using (var m = new MemoryStream()) {
        s.CopyTo(m);
        return m.ToArray();
      }
    }

    /// 内核崩了：主程序也在里面，整个重开。刚开就崩的不再试，免得没完没了。
    void Failed(object sender, CoreWebView2ProcessFailedEventArgs e) {
      var kind = e.ProcessFailedKind;
      Program.Log("内核出事：" + kind + " " + e.Reason);
      if (kind != CoreWebView2ProcessFailedKind.BrowserProcessExited && kind != CoreWebView2ProcessFailedKind.RenderProcessExited && kind != CoreWebView2ProcessFailedKind.RenderProcessUnresponsive) return;
      again = !script && (DateTime.Now - born).TotalSeconds > 30;
      Quit(1);
    }

    /// 告诉主程序出了什么事。任何线程都能叫。
    public void Tell(string json) {
      try {
        BeginInvoke((Action)delegate {
          early.Enqueue(json);
          if (ready) Flush();
        });
      } catch (InvalidOperationException) { } // 正在退出
    }
    bool ready;
    void Flush() {
      ready = true;
      try {
        while (early.Count > 0) view.CoreWebView2.PostWebMessageAsJson(early.Dequeue());
      } catch (InvalidOperationException) { // 内核刚没了：Failed 会来收拾
        early.Clear();
      }
    }

    /// 退出以后再开一个新的。
    public void Again() { again = true; }
    bool again, leaving;

    public void Quit(int code) {
      if (leaving) return;
      leaving = true;
      Program.ExitCode = code;
      if (tray != null) tray.Visible = false;
      Hide();
      try {
        if (view != null) view.Close();
      } catch { } // 内核已经没了
      Edge.Kill(profile);
      if (script) Edge.Forget(profile);
      if (again) Program.Restart(); // 要在内核都结束以后：新的那个用同一份缓存，先开了会被上面一起结束掉
      Application.ExitThread();
    }

    // ---------- 窗口 ----------

    void Style(int bit, bool on) {
      var now = Win.GetWindowLongPtr(Handle, Win.GWL_EXSTYLE).ToInt64();
      var next = on ? now | (long)(uint)bit : now & ~(long)(uint)bit;
      if (next != now) Win.SetWindowLongPtr(Handle, Win.GWL_EXSTYLE, new IntPtr(next));
    }

    public void Place(int x, int y, int w, int h) {
      Win.SetWindowPos(Handle, IntPtr.Zero, x, y, w, h, Win.SWP_NOZORDER | Win.SWP_NOACTIVATE | Win.SWP_NOOWNERZORDER);
      if (view == null) return;
      var r = new Rectangle(0, 0, w, h);
      if (view.Bounds != r) view.Bounds = r;
      view.NotifyParentWindowPositionChanged();
    }

    /// 显示、恢复都不抢焦点。
    public void Appear() {
      shown = true;
      Win.ShowWindow(Handle, Win.IsIconic(Handle) ? Win.SW_SHOWNOACTIVATE : Win.SW_SHOWNA);
      if (!Visible) Visible = true;
    }

    public void OnTop() { Win.SetWindowPos(Handle, Win.HWND_TOPMOST, 0, 0, 0, 0, Win.SWP_NOMOVE | Win.SWP_NOSIZE | Win.SWP_NOACTIVATE | Win.SWP_NOOWNERZORDER); }
    public void Through(bool on) { Style(Win.WS_EX_TRANSPARENT, on); }
    public object State() { return new object[] { Win.IsIconic(Handle), Win.IsWindowVisible(Handle) }; }

    /// 借键盘 / 还键盘。刚按过我们的快捷键或点过我们，Windows 才让提到前台；还的时候交给借之前在用的那个窗口。
    /// 前台已经不在我们这里（点了别的程序）就只改回"不拿焦点"，不去抢。
    public void Keyboard(bool on) {
      if (on == keyboard) return;
      if (on) {
        before = Win.GetForegroundWindow();
        Style(Win.WS_EX_NOACTIVATE, false);
        Win.SetForegroundWindow(Handle);
        view.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
        keyboard = true;
        return;
      }
      keyboard = false; // 先记下：交出前台时来的"失去焦点"不用再报
      var ours = Win.GetForegroundWindow() == Handle;
      Style(Win.WS_EX_NOACTIVATE, true);
      if (ours && Win.IsWindow(before) && Win.IsWindowVisible(before)) Win.SetForegroundWindow(before);
    }

    public void Theme(string name) {
      view.CoreWebView2.Profile.PreferredColorScheme = name == "dark" ? CoreWebView2PreferredColorScheme.Dark : name == "light" ? CoreWebView2PreferredColorScheme.Light : CoreWebView2PreferredColorScheme.Auto;
    }

    protected override void WndProc(ref Message m) {
      switch (m.Msg) {
        case Win.WM_MOUSEACTIVATE:
          if (keyboard) break;
          m.Result = new IntPtr(Win.MA_NOACTIVATE);
          return;
        case Win.WM_DPICHANGED: // 挪到缩放不一样的屏幕上：大小由主程序按那块屏幕算好了，不按系统建议的来
          Host.Emit("displays");
          return;
        case Win.WM_HOTKEY:
          Host.Emit("hotkey");
          return;
        case Win.WM_ACTIVATE:
          if (keyboard && (m.WParam.ToInt64() & 0xffff) == 0) {
            keyboard = false;
            Style(Win.WS_EX_NOACTIVATE, true);
            Host.Emit("blur");
          }
          break;
        case Win.WM_SIZE:
          if (m.WParam.ToInt64() == Win.SIZE_MINIMIZED) Host.Emit("minimize");
          break;
        case Win.WM_DISPLAYCHANGE:
        case Win.WM_SETTINGCHANGE: // 任务栏挪了，可用区域跟着变
          Host.Emit("displays");
          break;
      }
      base.WndProc(ref m);
    }

    // ---------- 鼠标在哪、有几块屏幕 ----------

    public void Drag(bool on) { dragging = on; }

    /// 鼠标在窗口范围里动了就告诉主程序；出去了只说一次。拖着时在哪都说。
    /// 主程序和页面都靠它：窗口平时让点击穿透，自己收不到鼠标。前台是管理员权限的程序时它也照样有。
    void WatchCursor() {
      Point p;
      if (!Win.GetCursorPos(out p) || (p == lastCursor && !dragging)) return;
      var inside = dragging || (Visible && Bounds.Contains(p));
      lastCursor = p;
      if (inside || wasInside) Host.Emit("cursor", p.X, p.Y);
      wasInside = inside;
    }
    public object Cursor0() {
      Point p;
      Win.GetCursorPos(out p);
      return new object[] { p.X, p.Y };
    }

    // ---------- 托盘、快捷键 ----------

    /// items：每项 { label, type, checked }，点了哪一项按序号报回去。
    public void Tray(string icon, string tip, IList items) {
      if (tray == null) {
        tray = new NotifyIcon { Icon = new Icon(icon, SystemInformation.SmallIconSize) };
        tray.ContextMenu = new ContextMenu();
      }
      tray.Text = tip.Length > 63 ? tip.Substring(0, 63) : tip;
      var menu = tray.ContextMenu.MenuItems;
      menu.Clear();
      for (var i = 0; i < items.Count; i++) {
        var it = (IDictionary)items[i];
        var n = i;
        var item = new MenuItem(Equals(it["type"], "separator") ? "-" : (string)it["label"]) { Checked = Equals(it["checked"], true) };
        item.Click += delegate { Host.Emit("menu", n); };
        menu.Add(item);
      }
      tray.Visible = true;
    }

    public bool Hotkey(int mods, int key) { return Win.RegisterHotKey(Handle, 1, mods | Win.MOD_NOREPEAT, key); }
  }
}
