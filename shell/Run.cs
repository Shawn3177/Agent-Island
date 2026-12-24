// 跑别的程序、收钩子的本机服务、联网。
using System;
using System.Collections;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading.Tasks;
using Microsoft.Win32;

namespace AgentIsland {
  static class Run {
    static readonly string System32 = Environment.GetFolderPath(Environment.SpecialFolder.System);

    /// 一个参数在命令行里怎么写，程序那头才读得回原样（Windows 的规矩：引号前的反斜杠要成双）。
    static string Quote(string a) {
      if (a.Length > 0 && a.IndexOfAny(new[] { ' ', '\t', '\n', '\v', '"' }) < 0) return a;
      var b = new StringBuilder("\"");
      for (var i = 0; ; i++) {
        var n = 0;
        for (; i < a.Length && a[i] == '\\'; i++) n++;
        if (i == a.Length) return b.Append('\\', n * 2).Append('"').ToString();
        if (a[i] == '"') b.Append('\\', n * 2 + 1);
        else b.Append('\\', n);
        b.Append(a[i]);
      }
    }

    /// file、args、cwd、env；shell：交给 cmd 跑一整句；verbatim：参数已经按 cmd 的规矩写好了，原样给。
    static ProcessStartInfo Info(IDictionary o) {
      var file = (string)o["file"];
      var args = ((IList)o["args"]).Cast<string>().ToArray();
      string line;
      if (Equals(o["shell"], true)) {
        line = "/d /s /c \"" + string.Join(" ", new[] { file }.Concat(args)) + "\"";
        file = "cmd.exe";
      } else line = string.Join(" ", Equals(o["verbatim"], true) ? args : args.Select(Quote));
      // 只写了名字的是 Windows 自带的（cmd、reg）：直接指到系统目录，不让当前目录里的同名程序顶替。
      if (file.IndexOfAny(new[] { '\\', '/' }) < 0) file = Path.Combine(System32, file);
      var p = new ProcessStartInfo(file, line) { UseShellExecute = false, CreateNoWindow = !Equals(o["visible"], true), WorkingDirectory = (string)o["cwd"] ?? "" };
      var env = o["env"] as IDictionary;
      if (env != null) {
        p.EnvironmentVariables.Clear();
        foreach (DictionaryEntry e in env) if (e.Value != null) p.EnvironmentVariables[(string)e.Key] = Convert.ToString(e.Value);
      }
      return p;
    }

    /// 跑完拿退出码和输出。超时就结束它；输出太多也结束它。
    public static int Exec(IDictionary o) {
      return Host.Start(async delegate {
        var info = Info(o);
        info.RedirectStandardInput = info.RedirectStandardOutput = info.RedirectStandardError = true;
        var limit = Convert.ToInt64(o["maxBuffer"]);
        using (var p = Process.Start(info)) {
          var killed = false;
          Action kill = delegate {
            killed = true;
            try { p.Kill(); } catch { } // 刚好自己退了
          };
          var output = new MemoryStream();
          var error = new MemoryStream();
          var read = Task.WhenAll(Pour(p.StandardOutput.BaseStream, output, limit, kill), Pour(p.StandardError.BaseStream, error, limit, kill));
          var timeout = Convert.ToInt32(o["timeout"]);
          if (timeout > 0 && await Task.WhenAny(read, Task.Delay(timeout)) != read) {
            kill();
            await Task.WhenAny(read, Task.Delay(1000)); // 它开的别的程序可能还占着输出，不陪着等
          } else await read;
          p.WaitForExit(killed ? 1000 : -1);
          var a = output.ToArray();
          return new Later { Head = new Dictionary<string, object> { { "code", killed ? -1 : p.ExitCode }, { "killed", killed }, { "cut", a.Length } }, Body = a.Concat(error.ToArray()).ToArray() };
        }
      });
    }

    static async Task Pour(Stream from, MemoryStream to, long limit, Action over) {
      var b = new byte[65536];
      for (int n; (n = await from.ReadAsync(b, 0, b.Length)) > 0;) {
        if (to.Length + n > limit) {
          over();
          return;
        }
        to.Write(b, 0, n);
      }
    }

    /// 开起来就不管，退出时报一声。返回进程号。
    public static object Spawn(int id, IDictionary o) {
      var p = Process.Start(Info(o));
      p.EnableRaisingEvents = true;
      p.Exited += delegate { Host.Emit("exit", id, p.ExitCode); };
      return p.Id;
    }

    public static void Detached(string file, string args) { using (Process.Start(new ProcessStartInfo(file, args) { UseShellExecute = false, WorkingDirectory = Program.ExeDir })) { } }

    /// 打开网址、claude:// 这类链接、文件或程序。没有哪个程序认这种链接的直接报错，不让 Windows 弹"选个应用"。
    public static void Open(string what) {
      var i = what.IndexOf(':');
      if (i > 1) {
        using (var k = Registry.ClassesRoot.OpenSubKey(what.Substring(0, i))) if (k == null || k.GetValue("URL Protocol") == null) throw new Win32Exception(1155);
      }
      using (Process.Start(new ProcessStartInfo(what) { UseShellExecute = true })) { }
    }
  }

  /// 收钩子的 http 服务，只听 127.0.0.1。认不认、回什么都由 core/server.mjs 定，这里只管收和发。
  static class Hooks {
    const int MaxBody = 32 * 1024 * 1024;
    class Conn {
      public NetworkStream Stream;
      public byte[] Body;
    }
    static readonly Dictionary<int, Conn> open = new Dictionary<int, Conn>();
    static int seq;

    public static int Listen(int port) {
      var l = new TcpListener(IPAddress.Loopback, port) { ExclusiveAddressUse = true };
      Private(l.Server);
      l.Start(200);
      Accept(l);
      return ((IPEndPoint)l.LocalEndpoint).Port;
    }

    /// 别让我们开的程序把这个端口继承走：灵动岛退出后它们还占着，重开就起不来了。
    static void Private(Socket s) { Win.SetHandleInformation(s.Handle, 1, 0); }

    static async void Accept(TcpListener l) {
      while (true) {
        try {
          var c = await l.AcceptTcpClientAsync().ConfigureAwait(false);
          Private(c.Client);
          var _ = Task.Run(() => Serve(c));
        } catch (SocketException) { } // 对方刚连上就断了
      }
    }

    static async Task Serve(TcpClient c) {
      var id = 0;
      try {
        c.NoDelay = true;
        var s = c.GetStream();
        var r = new Reader(s);
        var first = (await r.Line()).Split(' ');
        var headers = new Dictionary<string, object>();
        for (string line; (line = await r.Line()) != "";) {
          var i = line.IndexOf(':');
          if (i > 0) headers[line.Substring(0, i).Trim().ToLowerInvariant()] = line.Substring(i + 1).Trim();
        }
        if (first.Length < 3) return;
        object v;
        if (headers.TryGetValue("expect", out v)) {
          var go = Encoding.ASCII.GetBytes("HTTP/1.1 100 Continue\r\n\r\n");
          await s.WriteAsync(go, 0, go.Length);
        }
        var body = new MemoryStream(); // 太大的照样收完，只是不留：主程序当它没有内容
        if (headers.TryGetValue("transfer-encoding", out v) && ((string)v).ToLowerInvariant().Contains("chunked")) {
          for (int n; (n = Convert.ToInt32((await r.Line()).Split(';')[0].Trim(), 16)) > 0;) {
            await r.Copy(n, body.Length <= MaxBody ? body : null);
            await r.Line();
          }
          while (await r.Line() != "") { }
        } else if (headers.TryGetValue("content-length", out v)) await r.Copy(long.Parse((string)v), body);
        var conn = new Conn { Stream = s, Body = body.Length > MaxBody ? new byte[0] : body.ToArray() };
        lock (open) open[id = ++seq] = conn;
        Host.Emit("request", id, first[0], first[1], headers);
        // 等着：主程序回了就由 Respond 关掉；对方先断了（钩子超时、会话关了）告诉主程序。
        while (await s.ReadAsync(new byte[64], 0, 64) > 0) { }
      } catch (IOException) {
      } catch (ObjectDisposedException) {
      } catch (FormatException) { // 不是正经的 http
      } finally {
        c.Close();
        bool mine;
        lock (open) mine = open.Remove(id);
        if (mine) Host.Emit("request-gone", id);
      }
    }

    public static byte[] Body(int id) {
      lock (open) {
        Conn c;
        return open.TryGetValue(id, out c) ? c.Body : new byte[0];
      }
    }

    /// 回复并关掉这条连接。对方已经断了返回 false。
    public static bool Respond(int id, int status, IDictionary headers, byte[] body) {
      Conn c;
      lock (open) {
        if (!open.TryGetValue(id, out c)) return false;
        open.Remove(id);
      }
      var head = new StringBuilder("HTTP/1.1 " + status + (status == 200 ? " OK" : " Not Found") + "\r\nconnection: close\r\n");
      foreach (DictionaryEntry h in headers) head.Append(h.Key + ": " + h.Value + "\r\n");
      var bytes = Encoding.ASCII.GetBytes(head.Append("\r\n").ToString()).Concat(body).ToArray();
      try {
        c.Stream.Write(bytes, 0, bytes.Length);
        c.Stream.Close();
        return true;
      } catch (IOException) {
        return false;
      } catch (ObjectDisposedException) {
        return false;
      }
    }

    class Reader {
      readonly Stream s;
      readonly byte[] b = new byte[65536];
      int at, end;
      public Reader(Stream s) { this.s = s; }

      async Task Fill() {
        at = 0;
        end = await s.ReadAsync(b, 0, b.Length);
        if (end == 0) throw new IOException("断了");
      }
      public async Task<string> Line() {
        var line = new StringBuilder();
        while (true) {
          if (at == end) await Fill();
          var ch = (char)b[at++];
          if (ch == '\n') return line.ToString().TrimEnd('\r');
          if (line.Length > 65536) throw new FormatException();
          line.Append(ch);
        }
      }
      public async Task Copy(long n, Stream to) {
        while (n > 0) {
          if (at == end) await Fill();
          var k = (int)Math.Min(n, end - at);
          if (to != null && to.Length <= MaxBody) to.Write(b, at, k);
          at += k;
          n -= k;
        }
      }
    }
  }

  /// 联网：跟着系统代理走。只有主程序叫得动，去哪由它写死（发布页、npm）。
  static class Net {
    static readonly Dictionary<int, HttpWebRequest> asking = new Dictionary<int, HttpWebRequest>();
    static readonly Dictionary<int, HttpWebResponse> reading = new Dictionary<int, HttpWebResponse>();

    public static int Open(int id, string url) {
      var q = (HttpWebRequest)WebRequest.Create(url);
      q.UserAgent = "Agent-Island";
      q.Headers["Cache-Control"] = "no-cache";
      lock (asking) asking[id] = q;
      return Host.Start(async delegate {
        HttpWebResponse r;
        try {
          r = (HttpWebResponse)await q.GetResponseAsync();
        } catch (WebException e) {
          r = e.Response as HttpWebResponse; // 404 这类也是回应
          if (r == null) throw;
        }
        lock (asking) reading[id] = r;
        return new Later { Head = new Dictionary<string, object> { { "status", (int)r.StatusCode } } };
      });
    }

    /// 接着读一段；读完了是空的。
    public static int Read(int id) {
      return Host.Start(async delegate {
        HttpWebResponse r;
        lock (asking) if (!reading.TryGetValue(id, out r)) throw new IOException("已经停了");
        var b = new byte[65536];
        var n = await r.GetResponseStream().ReadAsync(b, 0, b.Length);
        Array.Resize(ref b, n);
        return new Later { Head = true, Body = b };
      });
    }

    public static void Close(int id) {
      HttpWebRequest q;
      lock (asking) {
        if (asking.TryGetValue(id, out q)) q.Abort();
        asking.Remove(id);
        reading.Remove(id);
      }
    }
  }
}
