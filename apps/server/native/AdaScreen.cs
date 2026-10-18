using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

internal static partial class AdaScreen
{
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 32000000 };
    const int MaximumCapturePixels = 16000000;
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int left, top, right, bottom; }
    public class Observation { public string window, focusedControl, processStartedAt, title, observedAt; public int pid; public uint dpi; public Rect bounds; }
    public class Request { public string action, text, key, target, mode, expectedExecutable, button,cancelFile; public string[] modifiers; public int x, y, toX, toY, deltaX, deltaY; public int? clickCount; public bool includeAccessibility, feedbackVisible; public Observation observation, afterInput; public WindowIdentity selection; }
    public class CaptureResult { public Observation observation;public object accessibility,focus,interaction;public string png,scope,captureError;public WindowIdentity selection;public bool accepted,goalVerified; }
    [StructLayout(LayoutKind.Sequential)] struct Point { public int x, y; }
    [StructLayout(LayoutKind.Sequential)] struct GuiThread { public int size; public uint flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret; public Rect caretRect; }
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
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
        var changed = new System.Collections.Generic.List<string>();
        if (current.window != expected.window) changed.Add("window");
        if (current.focusedControl != expected.focusedControl) changed.Add("focused control");
        if (current.pid != expected.pid || current.processStartedAt != expected.processStartedAt) changed.Add("process identity");
        if (!allowTitleChange && current.title != expected.title) changed.Add("title");
        if (current.dpi != expected.dpi) changed.Add("DPI");
        if (!current.bounds.Equals(expected.bounds)) changed.Add("bounds");
        if (changed.Count > 0) throw new InvalidOperationException("The foreground target changed (" + String.Join(", ", changed) + "). Observe it again.");
        CheckHeldInput();
    }
    static void CheckHeldInput()
    {
        foreach (int key in new[] { 1, 2, 4, 16, 17, 18, 91, 92 }) if ((GetAsyncKeyState(key) & 0x8000) != 0) throw new InvalidOperationException("An input button or modifier is held. Wait for the owner.");
    }
    // This probe never captures pixels, requests focus, restores a window, or moves input.
    static string ScreenStateToken(Request request)
    {
        var held = new System.Collections.Generic.List<int>();
        foreach (int key in new[] { 1, 2, 4, 16, 17, 18, 91, 92 }) if ((GetAsyncKeyState(key) & 0x8000) != 0) held.Add(key);
        Observation foreground = null; try { foreground = Observe(); } catch {}
        object current = foreground == null ? null : new { foreground.window, foreground.focusedControl, foreground.pid, foreground.processStartedAt, foreground.dpi, foreground.bounds };
        object selected = null;
        try {
            WindowIdentity identity = request.target == "ada" ? AdaWindow(request.expectedExecutable) : request.selection;
            if (identity != null) { IntPtr window = CheckSelection(identity, true); Rect bounds; if (GetWindowRect(window, out bounds)) selected = new { identity.window, identity.pid, identity.processStartedAt, bounds, minimized = IsIconic(window) }; }
        } catch {}
        return Json.Serialize(new { current, selected, held });
    }
    static void CheckObservationMode(string mode)
    {
        if (mode != null && mode != "passive" && mode != "interactive"&&mode!="brief") throw new InvalidOperationException("Choose passive observation or authorized interactive/brief computer use.");
    }
    static void CheckPostInputTarget(Observation expected, Observation current)
    {
        if (expected == null || current == null || current.window != expected.window || current.pid != expected.pid || current.processStartedAt != expected.processStartedAt)
            throw new InvalidOperationException("The input target lost foreground focus. Observe again before acting.");
    }
    static void Capture(IntPtr selected, bool includeAccessibility, Observation afterInput = null)
    { Console.WriteLine(Json.Serialize(CaptureValue(selected,includeAccessibility,afterInput))); }
    static CaptureResult CaptureValue(IntPtr selected,bool includeAccessibility,Observation afterInput=null,Action guard=null)
    {
        if (guard != null) guard();
        Observation observation = Observe(); Rect r = observation.bounds;
        if (afterInput != null) CheckPostInputTarget(afterInput, observation);
        if (selected != IntPtr.Zero && observation.window != selected.ToInt64().ToString()) throw new InvalidOperationException("The selected window lost foreground focus before capture.");
        int width = r.right-r.left, height = r.bottom-r.top;
        int sx = GetSystemMetrics(76), sy = GetSystemMetrics(77), sw = GetSystemMetrics(78), sh = GetSystemMetrics(79);
        if (width < 1 || height < 1 || (long)width*height > MaximumCapturePixels || r.left < sx || r.top < sy || r.right > sx+sw || r.bottom > sy+sh) throw new InvalidOperationException("Move the complete target window onto the visible desktop before capturing it.");
        using (Bitmap bitmap = new Bitmap(width, height, PixelFormat.Format32bppArgb)) {
            if (guard != null) guard();
            using (Graphics graphics = Graphics.FromImage(bitmap)) graphics.CopyFromScreen(r.left, r.top, 0, 0, new Size(width,height));
            if (guard != null) guard();
            object accessibility = includeAccessibility ? Accessibility(observation) : null;
            if (guard != null) guard();
            Check(observation);
            if (guard != null) guard();
            using (MemoryStream stream = new MemoryStream()) { bitmap.Save(stream, ImageFormat.Png);return new CaptureResult{observation=observation,accessibility=accessibility,focus=FocusEvidence,png=Convert.ToBase64String(stream.ToArray()),scope="foreground-window-screen-rectangle"}; }
        }
    }
    public static int Main(string[] arguments)
    {
        bool dispatched = false, focusRequested = false; Request request = null;
        try {
            Console.InputEncoding = new UTF8Encoding(false); Console.OutputEncoding = new UTF8Encoding(false);
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) throw new InvalidOperationException("Physical-pixel DPI awareness is unavailable.");
            if (arguments.Length == 1 && arguments[0] == "--indicator-session") return AdaControlIndicator.RunSession();
            if (arguments.Length != 0) throw new InvalidOperationException("Unknown screen-helper mode.");
            request = Json.Deserialize<Request>(Console.In.ReadToEnd());
            if (request == null) throw new InvalidOperationException("Invalid screen request.");
            if (request.action == "windows") { ListWindows(); return 0; }
            if (request.action == "state") { Console.WriteLine(Json.Serialize(new { stateToken = ScreenStateToken(request) })); return 0; }
            if(request.mode=="brief"){Console.WriteLine(Json.Serialize(BriefOperation(request,ref dispatched,ref focusRequested)));return 0;}
            if (request.action == "observe") {
                CheckObservationMode(request.mode);
                IntPtr selected = IntPtr.Zero;
                if (request.afterInput != null) {
                    if (request.mode != "passive" || request.target != "foreground") throw new InvalidOperationException("Post-input capture cannot activate a target.");
                    Observation current = Observe();
                    CheckPostInputTarget(request.afterInput, current);
                    CheckHeldInput(); selected = new IntPtr(Int64.Parse(current.window));
                } else if (request.target == "ada" || request.target == "window") {
                    WindowIdentity identity = request.target == "ada" ? AdaWindow(request.expectedExecutable) : request.selection;
                    selected = CheckSelection(identity);
                    if (SelectionRequiresFocus(request.mode, GetForegroundWindow() == selected)) selected = SelectWindow(identity, ref focusRequested);
                } else if (request.target != null && request.target != "foreground") throw new InvalidOperationException("Choose the foreground window, Ada, or a returned window.");
                Capture(selected, request.includeAccessibility, request.afterInput); return 0;
            }
            Check(request.observation);
            using (var indicator = request.feedbackVisible ? null : AdaControlIndicator.Show(request.observation)) PerformInput(request, ref dispatched);
            Console.WriteLine(Json.Serialize(new { accepted = true, effectMayHaveOccurred = dispatched, goalVerified = false })); return 0;
        } catch (Exception error) { Console.WriteLine(Json.Serialize(new { error = error.Message, effectMayHaveOccurred = dispatched, focusMayHaveChanged = focusRequested, focus = FocusEvidence,
            interaction=LastRestoration==null?null:new{mode="brief",restoration=LastRestoration},deferred = request != null && request.action == "observe", stateToken = request != null && request.action == "observe" ? ScreenStateToken(request) : null })); return 1; }
    }
}
