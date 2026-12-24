// 直接叫 Windows 的那些，和 .lnk 快捷方式、屏幕。
using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;

namespace AgentIsland {
  static class Win {
    public const int GWL_EXSTYLE = -20, WS_EX_TOPMOST = 0x8, WS_EX_TRANSPARENT = 0x20, WS_EX_TOOLWINDOW = 0x80, WS_EX_LAYERED = 0x80000, WS_EX_NOACTIVATE = 0x08000000;
    public const int SWP_NOSIZE = 1, SWP_NOMOVE = 2, SWP_NOZORDER = 4, SWP_NOACTIVATE = 0x10, SWP_NOOWNERZORDER = 0x200;
    public const int SW_SHOWNOACTIVATE = 4, SW_SHOWNA = 8, MA_NOACTIVATE = 3, SIZE_MINIMIZED = 1, MOD_NOREPEAT = 0x4000;
    public const int WM_SIZE = 5, WM_ACTIVATE = 6, WM_SETTINGCHANGE = 0x1A, WM_MOUSEACTIVATE = 0x21, WM_DISPLAYCHANGE = 0x7E, WM_HOTKEY = 0x312, WM_DPICHANGED = 0x2E0;
    public const int FILE_FLAG_BACKUP_SEMANTICS = 0x02000000, FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000, PROCESS_QUERY_LIMITED_INFORMATION = 0x1000, STILL_ACTIVE = 259;
    public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);

    [StructLayout(LayoutKind.Sequential)] public struct Margins { public int Left, Right, Top, Bottom; }
    [StructLayout(LayoutKind.Sequential)] public struct FileInformation { public uint Attributes, CreateLow, CreateHigh, AccessLow, AccessHigh, WriteLow, WriteHigh, Volume, SizeHigh, SizeLow, Links, IndexHigh, IndexLow; }

    [DllImport("dwmapi.dll")] public static extern int DwmExtendFrameIntoClientArea(IntPtr h, ref Margins m);
    [DllImport("user32.dll")] public static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr(IntPtr h, int i);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] public static extern IntPtr SetWindowLongPtr(IntPtr h, int i, IntPtr v);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int ht, int flags);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int how);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point p);
    [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr h, int id, int mods, int key);
    [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr monitor, int kind, out uint x, out uint y);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(Point p, int flags);
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct DisplayDevice {
      public int Size;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Text;
      public int State;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Id;
      [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Key;
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool EnumDisplayDevices(string device, int n, ref DisplayDevice d, int flags);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern SafeFileHandle CreateFile(string name, int access, int share, IntPtr security, int how, int flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern bool GetFileInformationByHandle(SafeFileHandle h, out FileInformation i);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern int GetFinalPathNameByHandle(SafeFileHandle h, StringBuilder b, int n, int flags);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool MoveFileEx(string from, string to, int flags);
    [DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr OpenProcess(int access, bool inherit, int pid);
    [DllImport("kernel32.dll")] public static extern bool GetExitCodeProcess(IntPtr h, out int code);
    [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr h);
    [DllImport("kernel32.dll")] public static extern bool SetHandleInformation(IntPtr h, int mask, int flags);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr CreateJobObject(IntPtr security, string name);
    [DllImport("kernel32.dll")] public static extern bool SetInformationJobObject(IntPtr job, int kind, byte[] info, int n);
    [DllImport("kernel32.dll")] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
    [DllImport("ntdll.dll")] public static extern int NtQueryInformationProcess(IntPtr h, int kind, IntPtr b, int n, out int got);
  }

  static class Displays {
    /// 每块屏幕：编号（显示器自己的设备路径，换插口才变）、范围、可用区域、缩放、是不是主屏。都是真实像素。
    public static object All() {
      return Screen.AllScreens.Select(s => {
        uint x = 96, y;
        Win.GetDpiForMonitor(Win.MonitorFromPoint(new Point(s.Bounds.X + 1, s.Bounds.Y + 1), 2), 0, out x, out y);
        var d = new Win.DisplayDevice { Size = Marshal.SizeOf(typeof(Win.DisplayDevice)) };
        var id = Win.EnumDisplayDevices(s.DeviceName, 0, ref d, 1) && !string.IsNullOrEmpty(d.Id) ? d.Id : s.DeviceName;
        return new Dictionary<string, object> { { "id", id }, { "bounds", Rect(s.Bounds) }, { "workArea", Rect(s.WorkingArea) }, { "scale", x / 96.0 }, { "primary", s.Primary } };
      }).ToArray();
    }
    static object Rect(Rectangle r) { return new[] { r.X, r.Y, r.Width, r.Height }; }

    /// 用户在 Windows 里排的语言顺序。
    public static string[] Languages() {
      try {
        using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Control Panel\International\User Profile")) {
          var list = k == null ? null : k.GetValue("Languages") as string[];
          if (list != null && list.Length > 0) return list;
        }
      } catch { } // 读不了就用界面语言
      return new[] { CultureInfo.CurrentUICulture.Name };
    }
  }

  /// 开机快捷方式。
  static class Links {
    [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class ShellLink { }
    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
    interface IShellLink {
      void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder b, int n, IntPtr data, int flags);
      void GetIDList(out IntPtr id);
      void SetIDList(IntPtr id);
      void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder b, int n);
      void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string s);
      void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder b, int n);
      void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string s);
      void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder b, int n);
      void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string s);
      void GetHotkey(out short k);
      void SetHotkey(short k);
      void GetShowCmd(out int c);
      void SetShowCmd(int c);
      void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder b, int n, out int i);
      void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string s, int i);
      void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string s, int r);
      void Resolve(IntPtr h, int flags);
      void SetPath([MarshalAs(UnmanagedType.LPWStr)] string s);
    }

    public static object Read(string file) {
      var link = (IShellLink)new ShellLink();
      ((IPersistFile)link).Load(file, 0);
      Func<Action<StringBuilder>, string> get = f => {
        var b = new StringBuilder(1024);
        f(b);
        return b.ToString();
      };
      int i;
      return new Dictionary<string, object> { { "target", get(b => link.GetPath(b, b.Capacity, IntPtr.Zero, 4)) }, { "args", get(b => link.GetArguments(b, b.Capacity)) }, { "cwd", get(b => link.GetWorkingDirectory(b, b.Capacity)) }, { "icon", get(b => link.GetIconLocation(b, b.Capacity, out i)) } };
    }

    /// 已经有的只改给了的几项，没有就新建。
    public static void Write(string file, IDictionary x) {
      var link = (IShellLink)new ShellLink();
      if (System.IO.File.Exists(file)) ((IPersistFile)link).Load(file, 2);
      if (x.Contains("target")) link.SetPath((string)x["target"]);
      if (x.Contains("args")) link.SetArguments((string)x["args"]);
      if (x.Contains("cwd")) link.SetWorkingDirectory((string)x["cwd"]);
      if (x.Contains("description")) link.SetDescription((string)x["description"]);
      if (x.Contains("icon")) link.SetIconLocation((string)x["icon"], 0);
      ((IPersistFile)link).Save(file, true);
    }
  }
}
