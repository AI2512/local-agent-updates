// desktop.cs — Local Agent's computer-use helper. Compiled on this PC with the
// C# compiler that comes with Windows (.NET Framework 4, C# 5), by
// src\main\computer\desktop.js. One long-lived process: one JSON request per
// line on stdin, one JSON answer per line on stdout.
//
// Coordinates are physical pixels of the primary screen (the process is
// per-monitor DPI aware). Requests:
//   info                       -> width, height
//   screenshot maxWidth        -> image (JPEG, base64), width, height (of the picture)
//   click x y button double    move x y    drag x1 y1 x2 y2
//   scroll x y dy (notches, + is up)
//   type text                  key keys ("ctrl+s", "enter", "alt+f4")
//   pointInfo x y              -> process, pid, title, hwnd of the window under the point
//   focusInfo                  -> process, pid, title, hwnd of the foreground window, password
//   locked                     -> locked (the input desktop is not the user's)

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

static class Desktop {
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X; public int Y; }

  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
  [DllImport("user32.dll", SetLastError = true)] static extern bool CloseDesktop(IntPtr desktop);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool GetUserObjectInformation(IntPtr obj, int index, StringBuilder info, int length, out int needed);

  const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
  const uint MOVE = 0x1, LEFTDOWN = 0x2, LEFTUP = 0x4, RIGHTDOWN = 0x8, RIGHTUP = 0x10, MIDDLEDOWN = 0x20, MIDDLEUP = 0x40, WHEEL = 0x800;
  const uint KEYUP = 0x2, UNICODE = 0x4, EXTENDED = 0x1;

  static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };

  static void Main() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch (Exception) { }
    Console.OutputEncoding = new UTF8Encoding(false);
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    string line;
    while ((line = input.ReadLine()) != null) {
      if (line.Trim() == "") continue;
      Dictionary<string, object> answer;
      object id = null;
      try {
        var req = Json.Deserialize<Dictionary<string, object>>(line);
        req.TryGetValue("id", out id);
        answer = Handle(req);
      } catch (Exception e) {
        answer = new Dictionary<string, object>();
        answer["ok"] = false;
        answer["error"] = e.Message;
      }
      answer["id"] = id;
      Console.WriteLine(Json.Serialize(answer));
      Console.Out.Flush();
    }
  }

  static int Int(Dictionary<string, object> r, string k) { return Convert.ToInt32(r[k]); }
  static string Str(Dictionary<string, object> r, string k) { object v; return r.TryGetValue(k, out v) && v != null ? v.ToString() : ""; }
  static bool Bool(Dictionary<string, object> r, string k) { object v; return r.TryGetValue(k, out v) && v is bool && (bool)v; }

  static Dictionary<string, object> Ok() { var d = new Dictionary<string, object>(); d["ok"] = true; return d; }

  static Dictionary<string, object> Handle(Dictionary<string, object> r) {
    string op = Str(r, "op");
    var res = Ok();
    switch (op) {
      case "info":
        res["width"] = GetSystemMetrics(0); res["height"] = GetSystemMetrics(1);
        return res;
      case "screenshot":
        return Screenshot(r.ContainsKey("maxWidth") ? Int(r, "maxWidth") : 1280);
      case "move":
        SetCursorPos(Int(r, "x"), Int(r, "y"));
        return res;
      case "click":
        Click(Int(r, "x"), Int(r, "y"), Str(r, "button"), Bool(r, "double"));
        return res;
      case "drag":
        Drag(Int(r, "x1"), Int(r, "y1"), Int(r, "x2"), Int(r, "y2"));
        return res;
      case "scroll":
        SetCursorPos(Int(r, "x"), Int(r, "y"));
        Thread.Sleep(30);
        Mouse(WHEEL, (uint)(Int(r, "dy") * 120));
        return res;
      case "type":
        TypeText(Str(r, "text"));
        return res;
      case "key":
        Keys(Str(r, "keys"));
        return res;
      case "pointInfo": {
        var p = new POINT(); p.X = Int(r, "x"); p.Y = Int(r, "y");
        return WindowInfo(GetAncestor(WindowFromPoint(p), 2), false);
      }
      case "focusInfo":
        return WindowInfo(GetForegroundWindow(), true);
      case "locked":
        res["locked"] = IsLocked();
        return res;
      default:
        throw new Exception("Unknown request " + op);
    }
  }

  static Dictionary<string, object> Screenshot(int maxWidth) {
    int w = GetSystemMetrics(0), h = GetSystemMetrics(1);
    using (var full = new Bitmap(w, h, PixelFormat.Format24bppRgb)) {
      using (var g = Graphics.FromImage(full)) g.CopyFromScreen(0, 0, 0, 0, new Size(w, h));
      double scale = w > maxWidth ? (double)maxWidth / w : 1.0;
      int sw = (int)Math.Round(w * scale), sh = (int)Math.Round(h * scale);
      using (var small = new Bitmap(sw, sh, PixelFormat.Format24bppRgb)) {
        using (var g = Graphics.FromImage(small)) {
          g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
          g.DrawImage(full, 0, 0, sw, sh);
        }
        var codec = Array.Find(ImageCodecInfo.GetImageEncoders(), c => c.MimeType == "image/jpeg");
        var ps = new EncoderParameters(1);
        ps.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 80L);
        using (var ms = new MemoryStream()) {
          small.Save(ms, codec, ps);
          var res = Ok();
          res["image"] = Convert.ToBase64String(ms.ToArray());
          res["width"] = sw; res["height"] = sh; res["screenWidth"] = w; res["screenHeight"] = h;
          return res;
        }
      }
    }
  }

  static void Mouse(uint flags, uint data) {
    var i = new INPUT[1];
    i[0].type = INPUT_MOUSE; i[0].u.mi.dwFlags = flags; i[0].u.mi.mouseData = data;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }

  static void Click(int x, int y, string button, bool twice) {
    SetCursorPos(x, y);
    Thread.Sleep(40);
    uint down = LEFTDOWN, up = LEFTUP;
    if (button == "right") { down = RIGHTDOWN; up = RIGHTUP; }
    if (button == "middle") { down = MIDDLEDOWN; up = MIDDLEUP; }
    for (int n = 0; n < (twice ? 2 : 1); n++) {
      Mouse(down, 0); Thread.Sleep(30); Mouse(up, 0); Thread.Sleep(60);
    }
  }

  static void Drag(int x1, int y1, int x2, int y2) {
    SetCursorPos(x1, y1); Thread.Sleep(50);
    Mouse(LEFTDOWN, 0); Thread.Sleep(80);
    for (int s = 1; s <= 12; s++) {
      SetCursorPos(x1 + (x2 - x1) * s / 12, y1 + (y2 - y1) * s / 12);
      Thread.Sleep(20);
    }
    Thread.Sleep(60); Mouse(LEFTUP, 0);
  }

  static void Key(ushort vk, bool up) {
    var i = new INPUT[1];
    i[0].type = INPUT_KEYBOARD; i[0].u.ki.wVk = vk;
    uint flags = up ? KEYUP : 0;
    if (vk == 0x25 || vk == 0x26 || vk == 0x27 || vk == 0x28 || vk == 0x2D || vk == 0x2E || vk == 0x21 || vk == 0x22 || vk == 0x23 || vk == 0x24) flags |= EXTENDED;
    i[0].u.ki.dwFlags = flags;
    SendInput(1, i, Marshal.SizeOf(typeof(INPUT)));
  }

  [DllImport("user32.dll")] static extern short VkKeyScanEx(char ch, IntPtr layout);
  [DllImport("user32.dll")] static extern IntPtr GetKeyboardLayout(uint thread);

  // Characters the current keyboard layout can type are sent as real key
  // presses (some apps, like the new Notepad, drop fast Unicode input);
  // anything else goes as a Unicode character. A short pause between keys.
  static void TypeText(string text) {
    IntPtr layout = GetKeyboardLayout(GetWindowThreadProcessId(GetForegroundWindow(), out _unusedPid));
    foreach (char c in text.Replace("\r\n", "\n")) {
      if (c == '\n') { Key(0x0D, false); Key(0x0D, true); Thread.Sleep(15); continue; }
      if (c == '\t') { Key(0x09, false); Key(0x09, true); Thread.Sleep(15); continue; }
      short scan = c < 128 ? VkKeyScanEx(c, layout) : (short)-1;
      int mods = scan == -1 ? 0 : (scan >> 8) & 0xff;
      if (scan != -1 && (mods & 6) == 0) {
        ushort vk = (ushort)(scan & 0xff);
        if ((mods & 1) != 0) Key(0x10, false);
        Key(vk, false); Thread.Sleep(10); Key(vk, true);
        if ((mods & 1) != 0) Key(0x10, true);
      } else {
        var i = new INPUT[2];
        i[0].type = INPUT_KEYBOARD; i[0].u.ki.wScan = c; i[0].u.ki.dwFlags = UNICODE;
        i[1].type = INPUT_KEYBOARD; i[1].u.ki.wScan = c; i[1].u.ki.dwFlags = UNICODE | KEYUP;
        SendInput(2, i, Marshal.SizeOf(typeof(INPUT)));
      }
      // After a space or punctuation some apps (the new Notepad) check spelling and can miss a fast key.
      Thread.Sleep(c == ' ' || char.IsPunctuation(c) ? 60 : 25);
    }
  }

  static uint _unusedPid;

  static ushort VirtualKey(string name) {
    switch (name) {
      case "ctrl": case "control": return 0x11;
      case "alt": return 0x12;
      case "shift": return 0x10;
      case "win": case "windows": case "meta": case "super": return 0x5B;
      case "enter": case "return": return 0x0D;
      case "tab": return 0x09;
      case "esc": case "escape": return 0x1B;
      case "backspace": return 0x08;
      case "delete": case "del": return 0x2E;
      case "insert": return 0x2D;
      case "space": return 0x20;
      case "up": return 0x26; case "down": return 0x28; case "left": return 0x25; case "right": return 0x27;
      case "home": return 0x24; case "end": return 0x23;
      case "pageup": return 0x21; case "pagedown": return 0x22;
    }
    if (name.Length > 1 && name[0] == 'f') {
      int n;
      if (int.TryParse(name.Substring(1), out n) && n >= 1 && n <= 12) return (ushort)(0x70 + n - 1);
    }
    if (name.Length == 1) {
      char c = char.ToUpperInvariant(name[0]);
      if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return c;
    }
    throw new Exception("Unknown key \"" + name + "\". Use names like ctrl, alt, shift, win, enter, tab, esc, a-z, 0-9, f1-f12, up, down, home, end.");
  }

  static void Keys(string combo) {
    var parts = combo.ToLowerInvariant().Replace(" ", "").Split('+');
    var vks = new List<ushort>();
    foreach (var p in parts) if (p != "") vks.Add(VirtualKey(p));
    if (vks.Count == 0) throw new Exception("No keys were given.");
    foreach (var vk in vks) { Key(vk, false); Thread.Sleep(20); }
    for (int n = vks.Count - 1; n >= 0; n--) { Key(vks[n], true); Thread.Sleep(20); }
  }

  static Dictionary<string, object> WindowInfo(IntPtr hwnd, bool focus) {
    var res = Ok();
    uint pid;
    GetWindowThreadProcessId(hwnd, out pid);
    var title = new StringBuilder(512);
    GetWindowText(hwnd, title, 512);
    string name = "";
    try { name = Process.GetProcessById((int)pid).ProcessName; } catch (Exception) { }
    res["hwnd"] = hwnd.ToInt64(); res["pid"] = (long)pid; res["process"] = name; res["title"] = title.ToString();
    if (focus) {
      bool password = false;
      try {
        var el = AutomationElement.FocusedElement;
        if (el != null) password = el.Current.IsPassword;
      } catch (Exception) { }
      res["password"] = password;
    }
    return res;
  }

  static bool IsLocked() {
    IntPtr desk = OpenInputDesktop(0, false, 0x0001);
    if (desk == IntPtr.Zero) return true;
    try {
      var name = new StringBuilder(256);
      int needed;
      if (!GetUserObjectInformation(desk, 2, name, 512, out needed)) return true;
      return !string.Equals(name.ToString(), "Default", StringComparison.OrdinalIgnoreCase);
    } finally {
      CloseDesktop(desk);
    }
  }
}
