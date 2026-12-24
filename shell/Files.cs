// 读写文件、看目录。结果要和 Node 的 fs 一样（test/shell.test.mjs 拿同一段脚本两边跑、对结果）。
using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace AgentIsland {
  static class Files {
    const FileShare Any = FileShare.ReadWrite | FileShare.Delete; // 别人开着的也读得到，我们开着时别人也改得了

    /// 从 at 开始读，最多 n 个字节（-1 是读到底）；读少了就按实际读到的给。
    public static byte[] Read(string file, long at, int n) {
      if (Directory.Exists(file)) throw new Win32Exception(5);
      using (var f = new FileStream(file, FileMode.Open, FileAccess.Read, Any)) {
        f.Position = at;
        if (n < 0) {
          using (var m = new MemoryStream()) {
            f.CopyTo(m);
            return m.ToArray();
          }
        }
        var b = new byte[n];
        var got = 0;
        for (int k; got < n && (k = f.Read(b, got, n - got)) > 0;) got += k;
        if (got < n) Array.Resize(ref b, got);
        return b;
      }
    }

    /// 接着写用"只追加"的权限打开：好几个程序同时往一个文件里加行，也不会盖掉别人刚加的。
    public static void Write(string file, byte[] body, bool append) {
      using (var f = append ? new FileStream(file, FileMode.Append, FileSystemRights.AppendData, Any, 4096, FileOptions.None) : new FileStream(file, FileMode.Create, FileAccess.Write, Any)) f.Write(body, 0, body.Length);
    }

    public static bool Exists(string p) { return File.Exists(p) || Directory.Exists(p); }

    static SafeFileHandle Open(string p, bool follow) {
      var h = Win.CreateFile(p, 0, 7, IntPtr.Zero, 3, Win.FILE_FLAG_BACKUP_SEMANTICS | (follow ? 0 : Win.FILE_FLAG_OPEN_REPARSE_POINT), IntPtr.Zero);
      if (h.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
      return h;
    }

    /// [大小, 改过的时间（毫秒）, 是什么]；没有是 null。打开文件来问：一直被人开着往后写的文件，目录里记的大小是旧的。
    public static object Stat(string p, bool follow) {
      try {
        using (var h = Open(p, follow)) {
          Win.FileInformation i;
          if (!Win.GetFileInformationByHandle(h, out i)) throw new Win32Exception(Marshal.GetLastWin32Error());
          var at = ((long)i.WriteHigh << 32 | i.WriteLow) / 10000.0 - 11644473600000.0;
          return new object[] { (long)i.SizeHigh << 32 | i.SizeLow, at, Kind((FileAttributes)i.Attributes, follow) };
        }
      } catch (Win32Exception e) {
        if (e.NativeErrorCode == 2 || e.NativeErrorCode == 3 || e.NativeErrorCode == 123) return null;
        throw;
      }
    }

    /// 一次问好几个文件的大小（没有的是 -1）：跟着的 Codex 会话每 0.25 秒都要看一眼。
    public static object Stats(IList files) {
      return files.Cast<string>().Select(f => {
        try {
          var s = (object[])Stat(f, true);
          return s == null ? -1L : (long)s[0];
        } catch (Win32Exception) {
          return -1L;
        }
      }).ToArray();
    }

    static string Kind(FileAttributes a, bool follow) {
      if (!follow && (a & FileAttributes.ReparsePoint) != 0) return "l";
      return (a & FileAttributes.Directory) != 0 ? "d" : "f";
    }

    public static object List(string dir) {
      if (File.Exists(dir)) throw new Win32Exception(267);
      return new DirectoryInfo(dir).EnumerateFileSystemInfos().Select(f => new object[] { f.Name, Kind(f.Attributes, false) }).ToArray();
    }

    public static void Make(string dir, bool deep) {
      if (File.Exists(dir) || (!deep && Directory.Exists(dir))) throw new Win32Exception(183);
      if (!deep && !Directory.Exists(Path.GetDirectoryName(Path.GetFullPath(dir)))) throw new Win32Exception(3);
      Directory.CreateDirectory(dir);
    }

    public static void Remove(string p, bool deep, bool force) {
      if (File.Exists(p)) {
        if (force) File.SetAttributes(p, FileAttributes.Normal);
        File.Delete(p);
      } else if (Directory.Exists(p)) {
        if (!deep) throw new Win32Exception(5);
        Directory.Delete(p, true);
      } else if (!force) throw new Win32Exception(2);
    }

    public static void Move(string from, string to) {
      if (!Win.MoveFileEx(from, to, 1)) throw new Win32Exception(Marshal.GetLastWin32Error());
    }

    public static string Real(string p) {
      using (var h = Open(p, true)) {
        var b = new StringBuilder(32768);
        if (Win.GetFinalPathNameByHandle(h, b, b.Capacity, 0) == 0) throw new Win32Exception(Marshal.GetLastWin32Error());
        var s = b.ToString();
        return s.StartsWith(@"\\?\UNC\") ? @"\\" + s.Substring(8) : s.StartsWith(@"\\?\") ? s.Substring(4) : s;
      }
    }

    public static bool Alive(string pid) {
      int n;
      if (!int.TryParse(pid, out n) || n <= 0) return false;
      var h = Win.OpenProcess(Win.PROCESS_QUERY_LIMITED_INFORMATION, false, n);
      if (h == IntPtr.Zero) return Marshal.GetLastWin32Error() == 5; // 在，只是不让看
      int code;
      var ok = Win.GetExitCodeProcess(h, out code) && code == Win.STILL_ACTIVE;
      Win.CloseHandle(h);
      return ok;
    }

    // ---------- 看着目录 ----------

    static readonly Dictionary<int, FileSystemWatcher> watching = new Dictionary<int, FileSystemWatcher>();

    public static void Watch(int id, string dir, bool deep) {
      var w = new FileSystemWatcher(dir) { IncludeSubdirectories = deep, InternalBufferSize = 65536, NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName | NotifyFilters.LastWrite | NotifyFilters.Size | NotifyFilters.CreationTime };
      FileSystemEventHandler on = delegate(object s, FileSystemEventArgs e) { Host.Emit("watch", id, e.ChangeType == WatcherChangeTypes.Changed ? "change" : "rename", e.Name); };
      w.Changed += on;
      w.Created += on;
      w.Deleted += on;
      w.Renamed += delegate(object s, RenamedEventArgs e) {
        Host.Emit("watch", id, "rename", e.OldName);
        Host.Emit("watch", id, "rename", e.Name);
      };
      // 一下子变得太多：说不出是哪几个，和 Node 一样名字给空的。目录没了、看不下去了：报错。
      w.Error += delegate(object s, ErrorEventArgs e) {
        if (e.GetException() is InternalBufferOverflowException) Host.Emit("watch", id, "change", null);
        else Host.Emit("watch-error", id, e.GetException().Message);
      };
      w.EnableRaisingEvents = true;
      watching[id] = w;
    }

    public static void Unwatch(int id) {
      FileSystemWatcher w;
      if (!watching.TryGetValue(id, out w)) return;
      watching.Remove(id);
      w.Dispose();
    }
  }

  /// 界面和代码文件。只给得出这几个目录里的。
  static class Assets {
    /// 叫外壳做事要带的钥匙，每次启动新取。只写进第一次要的 boot.mjs 里：那是页面自己的代码还没跑时起的 Worker，之后再要的拿不到。
    public static readonly string Key = Guid.NewGuid().ToString("N") + Guid.NewGuid().ToString("N");
    static bool given;

    static readonly Dictionary<string, string> Types = new Dictionary<string, string> { { ".html", "text/html" }, { ".css", "text/css" }, { ".js", "text/javascript" }, { ".mjs", "text/javascript" }, { ".svg", "image/svg+xml" }, { ".png", "image/png" } };
    static readonly string[] Open = { "main.mjs", "core\\", "ui\\", "shell\\js\\" };

    public static Reply Get(string url) {
      var file = Path.GetFullPath(Path.Combine(Program.Root, url.TrimStart('/').Replace('/', '\\')));
      string type;
      if (!file.StartsWith(Program.Root + "\\", StringComparison.OrdinalIgnoreCase) || !Types.TryGetValue(Path.GetExtension(file).ToLowerInvariant(), out type)) return Reply.Status(404);
      var inside = file.Substring(Program.Root.Length + 1);
      if (!Open.Any(o => inside.StartsWith(o, StringComparison.OrdinalIgnoreCase)) || !File.Exists(file)) return Reply.Status(404);
      var body = Files.Read(file, 0, -1);
      // core/ 照 Node 的写法引 node:fs 这些：在这里换成 shell/js/node/ 里我们自己的。Worker 里没有别的办法指路。
      if (type == "text/javascript") body = Encoding.UTF8.GetBytes(System.Text.RegularExpressions.Regex.Replace(Encoding.UTF8.GetString(body), @"(?m)^(import\b[^'""\n]*\bfrom\s+)'node:([a-z_]+)'", "$1'/shell/js/node/$2.mjs'"));
      if (inside.Equals(@"shell\js\boot.mjs", StringComparison.OrdinalIgnoreCase) && !given) {
        given = true;
        body = Encoding.UTF8.GetBytes(Encoding.UTF8.GetString(body).Replace("__KEY__", Key));
      }
      return new Reply { Type = type + (type.StartsWith("image/png") ? "" : "; charset=utf-8"), Body = body };
    }
  }

  /// Edge 内核的那一串进程。它自己收尾要 6 到 14 秒（实测），这期间重开就得干等；我们不靠它存东西，直接结束。
  static class Edge {
    static IntPtr job;

    /// 外壳没了（崩了、被强行结束），内核跟着没：不留下没人管的。
    public static void Own(uint pid) {
      job = Win.CreateJobObject(IntPtr.Zero, null);
      var limits = new byte[144]; // JOBOBJECT_EXTENDED_LIMIT_INFORMATION
      BitConverter.GetBytes(0x2000).CopyTo(limits, 16); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
      Win.SetInformationJobObject(job, 9, limits, limits.Length);
      Win.AssignProcessToJobObject(job, Process.GetProcessById((int)pid).Handle);
    }

    /// 结束用着这个目录的内核进程，等它们都没了。
    public static void Kill(string profile) {
      for (var round = 0; round < 20; round++) {
        var left = Process.GetProcessesByName("msedgewebview2").Where(p => CommandLine(p).IndexOf(profile + "\\", StringComparison.OrdinalIgnoreCase) >= 0).ToList();
        if (left.Count == 0) return;
        foreach (var p in left) try { p.Kill(); } catch { } // 已经自己退了
        foreach (var p in left) try { p.WaitForExit(300); } catch { }
      }
    }

    public static void Forget(string profile) {
      for (var i = 0; i < 10 && Directory.Exists(profile); i++) {
        try {
          Directory.Delete(profile, true);
        } catch {
          System.Threading.Thread.Sleep(100); // 刚结束的进程还没放开文件
        }
      }
    }

    static string CommandLine(Process p) {
      var b = Marshal.AllocHGlobal(65552);
      try {
        int n;
        if (Win.NtQueryInformationProcess(p.Handle, 60, b, 65552, out n) != 0) return "";
        return Marshal.PtrToStringUni(Marshal.ReadIntPtr(b, 8), (Marshal.ReadInt16(b) & 0xffff) / 2) ?? "";
      } catch {
        return ""; // 别的用户的、已经退了的
      } finally {
        Marshal.FreeHGlobal(b);
      }
    }
  }
}
