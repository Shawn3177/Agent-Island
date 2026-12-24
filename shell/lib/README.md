# WebView2 的两个 dll

微软的 `Microsoft.Web.WebView2` 开发包 1.0.2903.40（<https://www.nuget.org/packages/Microsoft.Web.WebView2>），原样放在这里，带微软的数字签名：

- `Microsoft.Web.WebView2.Core.dll`：给 .NET Framework 程序用的接口。
- `WebView2Loader.dll`：找到系统里的 Edge 内核并打开它（x64）。

许可是 `LICENSE.txt`，允许随程序一起分发。换版本时两个一起换，换完跑一遍测试和一次真的安装。
