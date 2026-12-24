// Codex 的"等你批准"钩子跑的就是它（命令见 core/codexHooks.mjs 的 codexHook）：把 Codex 给的 JSON 转给灵动岛，
// 等灵动岛答完，再到灵动岛的数据目录里取这一次的决定交给 Codex（在岛上直接答：允许 / 拒绝）。
//   Agent Island.exe --codex-hook <标记> <地址> <回复目录>
// 为什么决定不走 http 的回复：灵动岛关着时，谁都可以占着这个端口冒充灵动岛回"允许"。Codex 的沙箱（本机实测）就以用户自己的身份跑，
// 能读用户读得到的所有文件（放个密钥它也读得到）、也能在本机端口上收请求，但写不了它的工作目录以外的地方。
// 所以灵动岛把决定写进自己的数据目录（文件名是钩子这一次新取的随机数），钩子只认那里的文件：冒充的回什么都没用。
// 什么不对都什么也不打：Codex 照常弹自己的批准框。退出码由外面的命令兜成 0（退出码 2 加错误输出会被 Codex 当成拒绝）。
using System;
using System.IO;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace AgentIsland {
  static class CodexHook {
    // 连不上 0.3 秒就放弃：灵动岛没开时 Windows 连本机没人听的端口会重试近 1 秒，Codex 弹批准框只晚这么一点。
    // 灵动岛最多扣 2 分钟（core/holds.mjs 的 CODEX_HOLD_MS），这里最多等 125 秒（钩子的超时是 130 秒）。
    const int ConnectMs = 300, TotalMs = 125000;

    public static int Run(string[] args) {
      try {
        if (args.Length < 4) return 0;
        byte[] body;
        using (var m = new MemoryStream()) {
          Console.OpenStandardInput().CopyTo(m);
          body = m.ToArray();
        }
        var nonce = Nonce();
        if (!Ask(new Uri(args[2]), nonce, body)) return 0;
        var file = Path.Combine(args[3], nonce + ".json");
        if (!File.Exists(file)) return 0;
        var answer = File.ReadAllBytes(file);
        File.Delete(file);
        Console.OpenStandardOutput().Write(answer, 0, answer.Length);
      } catch { }
      return 0;
    }

    static string Nonce() {
      var b = new byte[16];
      using (var r = RandomNumberGenerator.Create()) r.GetBytes(b);
      return BitConverter.ToString(b).Replace("-", "").ToLowerInvariant();
    }

    /// 转给灵动岛，等它回完（回的内容一概不看）。直接连本机，不走代理：要批准的命令、补丁不离开这台电脑。
    static bool Ask(Uri url, string nonce, byte[] body) {
      if (!url.IsLoopback) return false;
      using (var c = new TcpClient()) {
        if (!c.ConnectAsync(url.Host, url.Port).Wait(ConnectMs)) return false;
        using (new Timer(delegate { c.Close(); }, null, TotalMs, Timeout.Infinite)) {
          var s = c.GetStream();
          var head = Encoding.ASCII.GetBytes("POST " + url.AbsolutePath + " HTTP/1.1\r\nhost: " + url.Authority + "\r\ncontent-type: application/json\r\ncontent-length: " + body.Length + "\r\nx-island-nonce: " + nonce + "\r\nconnection: close\r\n\r\n");
          s.Write(head, 0, head.Length);
          s.Write(body, 0, body.Length);
          using (var got = new MemoryStream()) {
            s.CopyTo(got);
            return Encoding.ASCII.GetString(got.ToArray()).StartsWith("HTTP/1.1 200");
          }
        }
      }
    }
  }
}
