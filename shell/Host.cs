// 主程序（main.mjs，在网页的 Worker 里）要外壳做的事。两种叫法（另一头是 shell/js/host.mjs）：
//   马上有结果的：Worker 发一个同步请求，这里当场做完就回。正文是一行 JSON 参数，后面可以跟着原样的字节。
//   要等的（跑命令、联网）：先回一个编号，做完了用 Emit("done", 编号) 叫一声，Worker 再来 take 结果。
// 出错回 500 和 { code, message }，code 和 Node 的一样（ENOENT、EPERM……），core/ 里的代码按它判断。
using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace AgentIsland {
  class Reply {
    public int Code = 200;
    public string Type = "application/octet-stream";
    public byte[] Body;
    public static Reply Status(int code) { return new Reply { Code = code }; }
  }

  /// 一件要等的事的结果：一行 JSON，后面跟着字节。
  class Later {
    public object Head;
    public byte[] Body;
  }

  static class Host {
    public static string[] Args;
    public static bool Script;
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false);
    static readonly Dictionary<int, Later> done = new Dictionary<int, Later>();
    static int seq;

    static JavaScriptSerializer Json() { return new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 64 }; }
    public static string ToJson(object x) { return Json().Serialize(x); }

    /// 告诉主程序出了什么事：["名字", …]。
    public static void Emit(string name, params object[] args) {
      var list = new List<object> { name };
      list.AddRange(args);
      var shell = Shell.Current;
      if (shell != null) shell.Tell(ToJson(list));
    }

    /// 起一件要等的事，返回编号。
    public static int Start(Func<Task<Later>> work) {
      int id;
      lock (done) id = ++seq;
      Task.Run(async delegate {
        Later r;
        try {
          r = await work();
        } catch (Exception e) {
          r = new Later { Head = Error(e) };
        }
        lock (done) done[id] = r;
        Emit("done", id);
      });
      return id;
    }

    public static Reply Call(string op, byte[] body) {
      var cut = Array.IndexOf(body, (byte)10);
      var args = (IList)Json().DeserializeObject(Utf8.GetString(body, 0, cut < 0 ? body.Length : cut)) ?? new object[0];
      var raw = new byte[cut < 0 ? 0 : body.Length - cut - 1];
      if (raw.Length > 0) Buffer.BlockCopy(body, cut + 1, raw, 0, raw.Length);
      try {
        var r = Do(op, args, raw);
        var bytes = r as byte[];
        var later = r as Later;
        if (later != null) bytes = Join(later);
        return bytes != null ? new Reply { Body = bytes } : new Reply { Type = "application/json", Body = Utf8.GetBytes(ToJson(r)) };
      } catch (Exception e) {
        return new Reply { Code = 500, Type = "application/json", Body = Utf8.GetBytes(ToJson(Error(e))) };
      }
    }

    static byte[] Join(Later r) {
      var head = Utf8.GetBytes(ToJson(r.Head) + "\n");
      var body = r.Body ?? new byte[0];
      var all = new byte[head.Length + body.Length];
      Buffer.BlockCopy(head, 0, all, 0, head.Length);
      Buffer.BlockCopy(body, 0, all, head.Length, body.Length);
      return all;
    }

    static string S(object x) { return (string)x; }
    static int I(object x) { return Convert.ToInt32(x); }
    static long L(object x) { return Convert.ToInt64(x); }
    static bool B(object x) { return Equals(x, true); }

    static object Do(string op, IList a, byte[] raw) {
      var shell = Shell.Current;
      switch (op) {
        case "boot": return Boot();
        case "take":
          lock (done) {
            var r = done[I(a[0])];
            done.Remove(I(a[0]));
            return r;
          }
        // 文件
        case "read": return Files.Read(S(a[0]), 0, -1);
        case "read-at": return Files.Read(S(a[0]), L(a[1]), I(a[2]));
        case "write": Files.Write(S(a[0]), raw, B(a[1])); return null;
        case "exists": return Files.Exists(S(a[0]));
        case "stat": return Files.Stat(S(a[0]), B(a[1]));
        case "stats": return Files.Stats((IList)a[0]);
        case "readdir": return Files.List(S(a[0]));
        case "mkdir": Files.Make(S(a[0]), B(a[1])); return null;
        case "rm": Files.Remove(S(a[0]), B(a[1]), B(a[2])); return null;
        case "rename": Files.Move(S(a[0]), S(a[1])); return null;
        case "real": return Files.Real(S(a[0]));
        case "watch": Files.Watch(I(a[0]), S(a[1]), B(a[2])); return null;
        case "unwatch": Files.Unwatch(I(a[0])); return null;
        case "alive": return Files.Alive(Convert.ToString(a[0]));
        // 别的程序
        case "exec": return Run.Exec((IDictionary)a[0]);
        case "spawn": return Run.Spawn(I(a[0]), (IDictionary)a[1]);
        case "open": Run.Open(S(a[0])); return null;
        case "link-write": Links.Write(S(a[0]), (IDictionary)a[1]); return null;
        case "link-read": return Links.Read(S(a[0]));
        // 网络
        case "listen": return Hooks.Listen(I(a[0]));
        case "request-body": return Hooks.Body(I(a[0]));
        case "respond": return Hooks.Respond(I(a[0]), I(a[1]), (IDictionary)a[2], raw);
        case "net-open": return Net.Open(I(a[0]), S(a[1]));
        case "net-read": return Net.Read(I(a[0]));
        case "net-close": Net.Close(I(a[0])); return null;
        // 窗口
        case "place": shell.Place(I(a[0]), I(a[1]), I(a[2]), I(a[3])); return null;
        case "show": shell.Appear(); return null;
        case "hide": shell.Hide(); return null;
        case "on-top": shell.OnTop(); return null;
        case "state": return shell.State();
        case "through": shell.Through(B(a[0])); return null;
        case "keyboard": shell.Keyboard(B(a[0])); return null;
        case "drag": shell.Drag(B(a[0])); return null;
        case "cursor": return shell.Cursor0();
        case "displays": return Displays.All();
        case "theme": shell.Theme(S(a[0])); return null;
        case "tray": shell.Tray(S(a[0]), S(a[1]), (IList)a[2]); return null;
        case "hotkey": return shell.Hotkey(I(a[0]), I(a[1]));
        // 自己
        case "print": Print(I(a[0]), raw); return null;
        case "restart": Program.Restart(); return null;
        case "exit":
          var code = I(a[0]);
          shell.BeginInvoke((Action)delegate { shell.Quit(code); }); // 先把这一次的回复送出去
          return null;
      }
      throw new ArgumentException("没有这件事：" + op);
    }

    static object Boot() {
      var env = new Dictionary<string, object>();
      foreach (DictionaryEntry e in Environment.GetEnvironmentVariables()) env[(string)e.Key] = e.Value;
      var me = System.Diagnostics.Process.GetCurrentProcess();
      return new Dictionary<string, object> {
        { "env", env }, { "pid", me.Id }, { "exe", System.Windows.Forms.Application.ExecutablePath }, { "args", Args }, { "script", Script }, { "root", Program.Root }, { "resources", Program.Resources },
        { "cwd", Environment.CurrentDirectory }, { "home", Program.Home }, { "tmp", (Environment.GetEnvironmentVariable("TEMP") ?? Environment.GetEnvironmentVariable("TMP") ?? Path.GetTempPath()).TrimEnd('\\') }, { "appData", Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData) },
        { "born", (me.StartTime.ToUniversalTime() - new DateTime(1970, 1, 1)).TotalMilliseconds }, { "languages", Displays.Languages() },
      };
    }

    static void Print(int where, byte[] raw) {
      using (var o = where == 2 ? Console.OpenStandardError() : Console.OpenStandardOutput()) o.Write(raw, 0, raw.Length);
    }

    // ---------- 报错换成 Node 的说法 ----------

    static Dictionary<string, object> Error(Exception e) {
      var agg = e as AggregateException;
      if (agg != null) e = agg.GetBaseException();
      return new Dictionary<string, object> { { "error", true }, { "code", CodeOf(e) }, { "message", e.Message } };
    }

    static string CodeOf(Exception e) {
      if (e is UnauthorizedAccessException) return "EPERM";
      if (e is FileNotFoundException || e is DirectoryNotFoundException) return "ENOENT";
      var w = e as Win32Exception;
      var n = w != null ? w.NativeErrorCode : e is IOException ? Marshal.GetHRForException(e) & 0xffff : 0;
      switch (n) {
        case 2: case 3: case 123: return "ENOENT";
        case 5: case 1314: return "EPERM";
        case 32: case 33: return "EBUSY";
        case 80: case 183: return "EEXIST";
        case 145: return "ENOTEMPTY";
        case 267: return "ENOTDIR";
        case 112: return "ENOSPC";
        case 206: return "ENAMETOOLONG";
      }
      return n == 0 ? "" : "E" + n;
    }
  }
}
