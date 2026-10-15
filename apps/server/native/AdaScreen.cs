using System;
using System.Diagnostics;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

internal static class AdaScreen
{
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 32000000 };
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
    public class Observation { public string window, focusedControl, processStartedAt, title, observedAt; public int pid; public uint dpi; public Rect bounds; }
    public class Request { public string action, text, key, target, expectedExecutable; public int x, y, deltaX, deltaY; public Observation observation; }
    const int MaximumWheelSteps = 20, WheelDelta = 120;
    [StructLayout(LayoutKind.Sequential)] struct Mouse { public int x, y; public uint data, flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct Keyboard { public ushort key, scan; public uint flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct Union { [FieldOffset(0)] public Mouse mouse; [FieldOffset(0)] public Keyboard keyboard; }
    [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public Union value; }
    [StructLayout(LayoutKind.Sequential)] struct Point { public int x, y; }
    [StructLayout(LayoutKind.Sequential)] struct GuiThread { public int size; public uint flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret; public Rect caretRect; }
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    delegate bool WindowVisitor(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowVisitor visitor, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rectangle);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, uint attribute, out Rect rectangle, int size);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GuiThread info);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int count);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint flag);
    [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint count, Input[] inputs, int size);
    static Observation Observe()
    {
        IntPtr window = GetForegroundWindow(); uint pid; Rect bounds;
        if (window == IntPtr.Zero || !IsWindowVisible(window) || IsIconic(window) || !GetWindowRect(window, out bounds)) throw new InvalidOperationException("No capturable foreground window.");
        Rect frame; if (DwmGetWindowAttribute(window, 9, out frame, Marshal.SizeOf(typeof(Rect))) == 0) bounds = frame;
        uint thread = GetWindowThreadProcessId(window, out pid);
        GuiThread gui = new GuiThread { size = Marshal.SizeOf(typeof(GuiThread)) };
        if (!GetGUIThreadInfo(thread, ref gui)) throw new InvalidOperationException("The target focus could not be inspected.");
        StringBuilder title = new StringBuilder(2048); GetWindowText(window, title, title.Capacity);
        using (Process process = Process.GetProcessById((int)pid)) return new Observation { window = window.ToInt64().ToString(), focusedControl = gui.focus.ToInt64().ToString(), pid = (int)pid,
            processStartedAt = process.StartTime.ToUniversalTime().ToString("o"), title = title.ToString(), bounds = bounds,
            dpi = GetDpiForWindow(window), observedAt = DateTime.UtcNow.ToString("o") };
    }
    static void Check(Observation expected, bool allowTitleChange = false)
    {
        if (expected == null || DateTime.UtcNow - DateTime.Parse(expected.observedAt).ToUniversalTime() > TimeSpan.FromMinutes(2)) throw new InvalidOperationException("Observe the target again before acting.");
        Observation current = Observe();
        if (current.window != expected.window || current.focusedControl != expected.focusedControl || current.pid != expected.pid || current.processStartedAt != expected.processStartedAt || !allowTitleChange && current.title != expected.title || current.dpi != expected.dpi ||
            !current.bounds.Equals(expected.bounds)) throw new InvalidOperationException("The foreground target changed. Observe it again.");
        CheckHeldInput();
    }
    static void CheckHeldInput()
    {
        foreach (int key in new[] { 1, 2, 4, 16, 17, 18, 91, 92 }) if ((GetAsyncKeyState(key) & 0x8000) != 0) throw new InvalidOperationException("An input button or modifier is held. Wait for the owner.");
    }
    static bool IsAdaWindow(IntPtr window, string expectedExecutable)
    {
        StringBuilder title = new StringBuilder(2048); GetWindowText(window, title, title.Capacity);
        if (!Regex.IsMatch(title.ToString(), @"^Ada(?: \([0-9]+\))?$")) return false;
        uint pid; GetWindowThreadProcessId(window, out pid);
        try {
            using (Process process = Process.GetProcessById((int)pid))
                return String.Equals(Path.GetFullPath(process.MainModule.FileName), expectedExecutable, StringComparison.OrdinalIgnoreCase);
        } catch (System.ComponentModel.Win32Exception) { return false; }
        catch (InvalidOperationException) { return false; }
        catch (ArgumentException) { return false; }
    }
    static IntPtr AdaWindow(string executable)
    {
        if (String.IsNullOrEmpty(executable) || !Path.IsPathRooted(executable) || !String.Equals(Path.GetFileName(executable), "Ada.exe", StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("Installed Ada executable identity is unavailable.");
        string expected = Path.GetFullPath(executable);
        List<IntPtr> matches = new List<IntPtr>();
        if (!EnumWindows(delegate(IntPtr window, IntPtr parameter) { if (IsAdaWindow(window, expected)) matches.Add(window); return true; }, IntPtr.Zero)) throw new InvalidOperationException("Ada windows could not be inspected.");
        if (matches.Count == 0) throw new InvalidOperationException("The installed Ada chat window is not running on this server PC. No app was launched.");
        if (matches.Count != 1) throw new InvalidOperationException("More than one installed Ada chat window matched. No window was focused.");
        return matches[0];
    }
    static void Send(Input[] inputs) { if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) != inputs.Length) throw new InvalidOperationException("Windows did not accept all input events."); }
    static Input PointerMove(Request request)
    {
        Rect r = request.observation.bounds;
        if (request.x < 0 || request.y < 0 || request.x >= r.right-r.left || request.y >= r.bottom-r.top) throw new InvalidOperationException("The point lies outside the captured window.");
        Point point = new Point { x = r.left+request.x, y = r.top+request.y };
        if (GetAncestor(WindowFromPoint(point), 2).ToInt64().ToString() != request.observation.window) throw new InvalidOperationException("Another window covers that point.");
        int x = (int)Math.Round((point.x-GetSystemMetrics(76))*65535.0/(GetSystemMetrics(78)-1));
        int y = (int)Math.Round((point.y-GetSystemMetrics(77))*65535.0/(GetSystemMetrics(79)-1));
        return new Input { value = new Union { mouse = new Mouse { x=x, y=y, flags=0xC001 } } };
    }
    static ushort NavigationKey(string key)
    {
        switch (key) {
            case "Escape": return 0x1B; case "Enter": return 0x0D; case "Tab": return 0x09; case "Space": return 0x20;
            case "ArrowUp": return 0x26; case "ArrowDown": return 0x28; case "ArrowLeft": return 0x25; case "ArrowRight": return 0x27;
            case "Home": return 0x24; case "End": return 0x23; case "PageUp": return 0x21; case "PageDown": return 0x22;
            case "Backspace": return 0x08; case "Delete": return 0x2E;
            default: throw new InvalidOperationException("Supply an available navigation key. Keyboard shortcuts are not supported.");
        }
    }
    public static int Main()
    {
        bool dispatched = false, focusRequested = false;
        try {
            Console.InputEncoding = new UTF8Encoding(false); Console.OutputEncoding = new UTF8Encoding(false);
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) throw new InvalidOperationException("Physical-pixel DPI awareness is unavailable.");
            Request request = Json.Deserialize<Request>(Console.In.ReadToEnd());
            if (request == null) throw new InvalidOperationException("Invalid screen request.");
            if (request.action == "observe") {
                IntPtr selected = IntPtr.Zero;
                if (request.target == "ada") {
                    selected = AdaWindow(request.expectedExecutable); CheckHeldInput();
                    if (!IsAdaWindow(selected, Path.GetFullPath(request.expectedExecutable))) throw new InvalidOperationException("Ada's window changed before focus. Observe it again.");
                    focusRequested = true;
                    ShowWindow(selected, IsIconic(selected) ? 9 : 5);
                    if (!SetForegroundWindow(selected) && GetForegroundWindow() != selected) throw new InvalidOperationException("Windows did not grant Ada foreground focus. No capture or input was performed.");
                    if (GetForegroundWindow() != selected || !IsAdaWindow(selected, Path.GetFullPath(request.expectedExecutable))) throw new InvalidOperationException("Ada lost focus or its process changed before capture. Observe it again.");
                } else if (request.target != null && request.target != "foreground") throw new InvalidOperationException("Choose the foreground window or Ada.");
                Observation observation = Observe(); Rect r = observation.bounds;
                if (selected != IntPtr.Zero && observation.window != selected.ToInt64().ToString()) throw new InvalidOperationException("Ada lost foreground focus before capture.");
                int width = r.right-r.left, height = r.bottom-r.top;
                int sx = GetSystemMetrics(76), sy = GetSystemMetrics(77), sw = GetSystemMetrics(78), sh = GetSystemMetrics(79);
                if (width < 1 || height < 1 || (long)width*height > 16000000 || r.left < sx || r.top < sy || r.right > sx+sw || r.bottom > sy+sh) throw new InvalidOperationException("Move the complete target window onto the visible desktop before capturing it.");
                using (Bitmap bitmap = new Bitmap(width, height, PixelFormat.Format32bppArgb)) {
                    using (Graphics graphics = Graphics.FromImage(bitmap)) graphics.CopyFromScreen(r.left, r.top, 0, 0, new Size(width,height));
                    Check(observation);
                    using (MemoryStream stream = new MemoryStream()) { bitmap.Save(stream, ImageFormat.Png); Console.WriteLine(Json.Serialize(new { observation, png = Convert.ToBase64String(stream.ToArray()), scope = "foreground-window-screen-rectangle" })); }
                }
                return 0;
            }
            Check(request.observation);
            if (request.action == "click") {
                Input move = PointerMove(request);
                Check(request.observation); dispatched = true;
                Send(new[] { move, new Input { value = new Union { mouse = new Mouse { flags=2 } } }, new Input { value = new Union { mouse = new Mouse { flags=4 } } } });
            } else if (request.action == "scroll") {
                if (Math.Abs((long)request.deltaX) > MaximumWheelSteps || Math.Abs((long)request.deltaY) > MaximumWheelSteps || request.deltaX == 0 && request.deltaY == 0) throw new InvalidOperationException("Supply nonzero wheel steps, at most 20 per axis.");
                Input move = PointerMove(request);
                Check(request.observation); dispatched = true;
                Send(new[] { move });
                Check(request.observation);
                if (request.deltaY != 0) Send(new[] { new Input { value = new Union { mouse = new Mouse { data=unchecked((uint)(-request.deltaY*WheelDelta)), flags=0x0800 } } } });
                Check(request.observation);
                if (request.deltaX != 0) Send(new[] { new Input { value = new Union { mouse = new Mouse { data=unchecked((uint)(request.deltaX*WheelDelta)), flags=0x1000 } } } });
            } else if (request.action == "key") {
                ushort key = NavigationKey(request.key);
                // Navigation keys use extended-key events; other listed keys do not.
                uint flags = key >= 0x21 && key <= 0x28 || key == 0x2E ? 1u : 0u;
                Check(request.observation); dispatched = true;
                Send(new[] { new Input { type=1, value = new Union { keyboard = new Keyboard { key=key, flags=flags } } }, new Input { type=1, value = new Union { keyboard = new Keyboard { key=key, flags=flags|2 } } } });
            } else if (request.action == "type") {
                if (request.text == null || request.text.Length > 1000) throw new InvalidOperationException("Type at most 1000 UTF-16 units per action.");
                foreach (char character in request.text) {
                    Check(request.observation, true); dispatched = true;
                    Send(new[] { new Input { type=1, value = new Union { keyboard = new Keyboard { scan=character, flags=4 } } }, new Input { type=1, value = new Union { keyboard = new Keyboard { scan=character, flags=6 } } } });
                }
            } else throw new InvalidOperationException("Unknown screen action.");
            Console.WriteLine(Json.Serialize(new { accepted = true, effectMayHaveOccurred = dispatched, goalVerified = false })); return 0;
        } catch (Exception error) { Console.WriteLine(Json.Serialize(new { error = error.Message, effectMayHaveOccurred = dispatched, focusMayHaveChanged = focusRequested })); return 1; }
    }
}
