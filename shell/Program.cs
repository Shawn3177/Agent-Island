// 灵动岛的程序：一个小外壳，界面和逻辑都是网页那一套（ui/、main.mjs、core/），用 Windows 自带的 Edge 内核（WebView2）跑。
// 用系统自带的 .NET Framework 编译器就能编（scripts/app-exe.mjs），所以只写 C# 5 的语法。
//   Agent Island.exe                          开灵动岛
//   Agent Island.exe --quit                   叫开着的那个退出（安装包换文件、卸载之前用）
//   Agent Island.exe <脚本.mjs> [参数…]        不开窗口，跑一个脚本：装卸钩子、ask-gemini。用的人电脑上不一定有 Node.js
//   Agent Island.exe --codex-hook …           Codex 的钩子（CodexHook.cs）
using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: TargetFramework(".NETFramework,Version=v4.8", FrameworkDisplayName = ".NET Framework 4.8")] // 不写会按老版本的习惯跑：长路径、TLS 都不对
[assembly: AssemblyTitle("Agent Island")]
[assembly: AssemblyProduct("Agent Island")]
[assembly: AssemblyCompany("Agent Island")]
[assembly: ComVisible(false)]

namespace AgentIsland {
  static class Program {
    public static readonly string ExeDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
    public static readonly string Resources = Path.Combine(ExeDir, "resources");
    /// 装好的：源码在 resources\app 里；从源码跑的：程序编在仓库的 build\ 里，源码是上一层。
    public static readonly string Root = File.Exists(Path.Combine(Resources, "app", "main.mjs")) ? Path.Combine(Resources, "app") : Path.GetDirectoryName(ExeDir);
    public static readonly string DataDir = Environment.GetEnvironmentVariable("SHAWN_ISLAND_DIR") ?? Path.Combine(Home, ".agent-shawn", "island");
    public static int ExitCode;
    static Mutex single;

    public static string Home { get { return Environment.GetEnvironmentVariable("USERPROFILE") ?? Environment.GetFolderPath(Environment.SpecialFolder.UserProfile); } }

    [STAThread]
    static int Main(string[] args) {
      // 换过来之前装的钩子写的是脚本的路径，开着的 Codex 对话要等重开才换成新命令：两种都认。
      if (args.Length > 0 && (args[0] == "--codex-hook" || args[0].EndsWith("codexHookClient.mjs", StringComparison.OrdinalIgnoreCase))) return CodexHook.Run(args);
      var script = args.Length > 0 && args[0].EndsWith(".mjs", StringComparison.OrdinalIgnoreCase);
      if (!script) {
        // 一份数据只开一个灵动岛；换一个数据目录的（试用的）不算同一个。
        string hash;
        using (var sha = SHA256.Create()) hash = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(Path.GetFullPath(DataDir).ToLowerInvariant())), 0, 8).Replace("-", "");
        var name = "Local\\AgentIsland-" + hash;
        if (Array.IndexOf(args, "--quit") >= 0) {
          EventWaitHandle asked;
          if (EventWaitHandle.TryOpenExisting(name + "-quit", out asked)) asked.Set();
          return 0;
        }
        single = new Mutex(false, name);
        try {
          if (!single.WaitOne(0)) return 0;
        } catch (AbandonedMutexException) { } // 上一个是被强行结束的：归我了
        var quit = new EventWaitHandle(false, EventResetMode.AutoReset, name + "-quit");
        ThreadPool.RegisterWaitForSingleObject(quit, delegate { Host.Emit("quit"); }, null, -1, false);
      }
      // 从岛上打开的软件会带着我们的当前目录：一直是安装目录的话，它们开着时更新就换不了文件夹。跑脚本的不动，命令里的相对路径要靠它。
      if (!script && Directory.Exists(Home)) Environment.CurrentDirectory = Home;
      Application.EnableVisualStyles();
      AppDomain.CurrentDomain.UnhandledException += delegate(object s, UnhandledExceptionEventArgs e) { Log("外壳出错：" + e.ExceptionObject); };
      Application.ThreadException += delegate(object s, ThreadExceptionEventArgs e) { Log("外壳出错：" + e.Exception); };
      Application.Run(new Shell(args, script));
      return ExitCode;
    }

    /// 放开"只开一个"的锁再重开：不然新的那个会以为已经有一个在跑，马上退出，结果一个都没了。
    public static void Restart() {
      single.ReleaseMutex();
      Run.Detached(Application.ExecutablePath, "");
    }

    public static void Log(string line) {
      try {
        Directory.CreateDirectory(DataDir);
        File.AppendAllText(Path.Combine(DataDir, "island.log"), DateTime.UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ") + " " + line + "\n", new UTF8Encoding(false));
      } catch { } // 日志写不进去就算了
    }
  }
}
