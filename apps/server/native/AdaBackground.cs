// Experimental native workspace. No desktop switch, global input injection or host cursor writes.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Automation;

internal static partial class AdaBackground
{
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 24000000 };
    static IntPtr Desktop, Job;
    static string Workspace;
    static readonly Dictionary<string, Frame> Frames = new Dictionary<string, Frame>();
    static void Check(bool value) { if (!value) throw new Win32Exception(Marshal.GetLastWin32Error()); }
    static void Emit(object value) { Console.WriteLine(Json.Serialize(value)); Console.Out.Flush(); }
    static string Text(IntPtr window) { var text = new StringBuilder(1024); GetWindowText(window, text, text.Capacity); return text.ToString(); }
    static string Class(IntPtr window) { var text = new StringBuilder(256); GetClassName(window, text, text.Capacity); return text.ToString(); }
    static string Quote(string value) {
        var result = new StringBuilder("\""); int slashes = 0;
        foreach (char c in value) { if (c == '\\') { slashes++; continue; } result.Append('\\', c == '"' ? slashes * 2 + 1 : slashes).Append(c); slashes = 0; }
        return result.Append('\\', slashes * 2).Append('"').ToString();
    }
    static bool Owned(IntPtr window) {
        if (Existing) return AttachedWindow(window);
        if (!IsWindow(window)) return false;
        uint pid; GetWindowThreadProcessId(window, out pid);
        IntPtr root = GetAncestor(window, 2); bool onDesktop = false;
        EnumDesktopWindows(Desktop, (candidate, ignored) => { if (candidate == root) onDesktop = true; return !onDesktop; }, IntPtr.Zero);
        if (!onDesktop) return false;
        return OwnedProcess(pid);
    }
    static bool OwnedProcess(uint pid) {
        if (Existing) return AttachedProcess(pid);
        IntPtr process = OpenProcess(0x1000, false, pid); if (process == IntPtr.Zero) return false;
        try { bool inside; return IsProcessInJob(process, Job, out inside) && inside; } finally { CloseHandle(process); }
    }
    static object Describe(IntPtr window) {
        uint pid; GetWindowThreadProcessId(window, out pid); Rect bounds; Check(GetWindowRect(window, out bounds));
        var client = new Point(); Check(ClientToScreen(window, ref client));
        using (var process = Process.GetProcessById((int)pid)) return new { window = window.ToInt64().ToString(), pid, processStartedAt = process.StartTime.ToUniversalTime().ToString("O"), title = Text(window), className = Class(window), bounds, clientOffset = new { x = client.X - bounds.Left, y = client.Y - bounds.Top } };
    }
    static IntPtr Target(Request request) {
        long value; if (!long.TryParse(request.window, out value)) throw new InvalidOperationException("Choose a workspace window.");
        var target = new IntPtr(value); if (!Owned(target)) throw new InvalidOperationException("The target is not owned by this private workspace."); return target;
    }
    static object Launch(Request request) {
        if (Existing) throw new InvalidOperationException("An attached workspace cannot launch or own application processes.");
        if (!Path.IsPathRooted(request.executable) || !Path.IsPathRooted(request.cwd) || !File.Exists(request.executable) || request.arguments == null) throw new InvalidOperationException("Use an existing absolute executable and working directory.");
        IntPtr attributes = IntPtr.Zero, jobs = IntPtr.Zero; bool initialized = false; ProcessInfo process = new ProcessInfo();
        try {
            IntPtr size = IntPtr.Zero; InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
            attributes = Marshal.AllocHGlobal(size); Check(InitializeProcThreadAttributeList(attributes, 1, 0, ref size)); initialized = true;
            jobs = Marshal.AllocHGlobal(IntPtr.Size); Marshal.WriteIntPtr(jobs, Job);
            Check(UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x2000d), jobs, new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero));
            var start = new StartupInfoEx(); start.Startup.Size = Marshal.SizeOf(typeof(StartupInfoEx)); start.Startup.Desktop = Workspace; start.Attributes = attributes;
            var command = new StringBuilder(Quote(request.executable)); foreach (string argument in request.arguments) command.Append(' ').Append(Quote(argument));
            // Job membership is atomic with process creation, before either child or cancellation can run.
            Check(CreateProcess(request.executable, command, IntPtr.Zero, IntPtr.Zero, false, 0x08080004, IntPtr.Zero, request.cwd, ref start, out process));
            if (ResumeThread(process.Thread) != 1) { TerminateProcess(process.Process, 125); throw new InvalidOperationException("Could not resume workspace child."); }
            return new { pid = process.ProcessId, launched = true, goalVerified = false };
        } finally { if (process.Thread != IntPtr.Zero) CloseHandle(process.Thread); if (process.Process != IntPtr.Zero) CloseHandle(process.Process); if (initialized) DeleteProcThreadAttributeList(attributes); if (jobs != IntPtr.Zero) Marshal.FreeHGlobal(jobs); if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes); }
    }
    static object Capture(Request request) {
        var target = Target(request); Rect bounds; Check(GetWindowRect(target, out bounds));
        int width = bounds.Right - bounds.Left, height = bounds.Bottom - bounds.Top;
        if (width < 1 || height < 1 || width > 4096 || height > 4096 || (long)width * height > 12000000) throw new InvalidOperationException("Unsupported workspace capture size.");
        string png;
        using (var bitmap = new Bitmap(width, height)) {
            using (var graphics = Graphics.FromImage(bitmap)) { IntPtr dc = graphics.GetHdc(); try { Check(PrintWindow(target, dc, 2)); } finally { graphics.ReleaseHdc(dc); } }
            using (var bytes = new MemoryStream()) { bitmap.Save(bytes, ImageFormat.Png); png = Convert.ToBase64String(bytes.ToArray()); }
        }
        string token=Snapshot(target,bounds);
        return new { observation = token, target = Describe(target), observedAt = DateTime.UtcNow.ToString("O"), scope = Existing ? "existing-application-window" : "private-workspace-window", png, renderingVerified = false };
    }
    static string Snapshot(IntPtr target,Rect bounds,bool retainPrevious=false) {
        // Target identity alone does not establish fresh rendered pixels or a completed action.
        string token = Guid.NewGuid().ToString(); uint pid; GetWindowThreadProcessId(target, out pid);
        long started; using (var process = Process.GetProcessById((int)pid)) started = process.StartTime.ToUniversalTime().Ticks;
        if(!retainPrevious||Frames.Count>=8)Frames.Clear(); Frames[token] = new Frame { Window = target, Bounds = bounds, Pid = pid, Started = started, Created = DateTime.UtcNow };
        return token;
    }
    static IntPtr Guard(Request request) {
        var target = Target(request); Frame frame;
        if (request.observation == null || !Frames.TryGetValue(request.observation, out frame) || frame.Window != target || (DateTime.UtcNow - frame.Created).TotalSeconds > 120) throw new InvalidOperationException("Observe this workspace window again before acting.");
        Rect bounds; Check(GetWindowRect(target, out bounds)); uint pid; GetWindowThreadProcessId(target, out pid);
        using (var process = Process.GetProcessById((int)pid)) if (pid != frame.Pid || process.StartTime.ToUniversalTime().Ticks != frame.Started || !bounds.Equals(frame.Bounds)) throw new InvalidOperationException("The workspace target changed. Observe again.");
        Frames.Clear(); return target;
    }
    static IntPtr At(IntPtr root, int x, int y) {
        Rect bounds; Check(GetWindowRect(root, out bounds));
        if (x < 0 || y < 0 || x >= bounds.Right - bounds.Left || y >= bounds.Bottom - bounds.Top) throw new InvalidOperationException("Point is outside the observed window.");
        var point = new Point { X = bounds.Left + x, Y = bounds.Top + y }; IntPtr current = root;
        for (int count = 0; count < 32; count++) {
            var local = point; Check(ScreenToClient(current, ref local));
            IntPtr child = ChildWindowFromPointEx(current, local, 7);
            if (child == IntPtr.Zero || child == current) break;
            if (!Owned(child)) throw new InvalidOperationException("The child target is outside this workspace.");
            current = child;
        }
        return current;
    }
    static IntPtr Position(IntPtr root, IntPtr target, int x, int y) {
        Rect bounds; Check(GetWindowRect(root, out bounds)); var point = new Point { X = bounds.Left + x, Y = bounds.Top + y }; Check(ScreenToClient(target, ref point));
        return new IntPtr((point.Y << 16) | (point.X & 65535));
    }
    static void Send(IntPtr target, uint message, IntPtr wparam, IntPtr lparam) {
        if (Class(target).StartsWith("Chrome", StringComparison.OrdinalIgnoreCase)) { Check(PostMessage(target, message, wparam, lparam)); return; }
        UIntPtr result; if (SendMessageTimeout(target, message, wparam, lparam, 2, 1500, out result) == IntPtr.Zero) throw new InvalidOperationException("Workspace message timed out. Effects may have occurred; observe before retrying.");
    }
    static bool Semantic(IntPtr root, Request request) {
        if (request.action != "click" && request.action != "text") return false;
        var elements = AutomationElement.FromHandle(root).FindAll(TreeScope.Descendants, Condition.TrueCondition);
        if (elements.Count > 5000) throw new InvalidOperationException("The private accessibility tree is too large.");
        Rect bounds; Check(GetWindowRect(root, out bounds)); double x = bounds.Left + request.x, y = bounds.Top + request.y;
        AutomationElement selected = null; object pattern = null; double area = double.MaxValue;
        foreach (AutomationElement element in elements) {
            var rectangle = element.Current.BoundingRectangle;
            if (rectangle.IsEmpty || !rectangle.Contains(x,y) || rectangle.Width * rectangle.Height >= area) continue;
            if (!OwnedProcess((uint)element.Current.ProcessId)) continue;
            object found;
            if (request.action == "click") { if (!element.TryGetCurrentPattern(InvokePattern.Pattern, out found)) continue; }
            else if (element.Current.ControlType != ControlType.Edit || !element.TryGetCurrentPattern(ValuePattern.Pattern, out found)) continue;
            selected = element; pattern = found; area = rectangle.Width * rectangle.Height;
        }
        if (selected == null) return false;
        if (request.action == "click") ((InvokePattern)pattern).Invoke();
        else { var value = (ValuePattern)pattern; if (value.Current.IsReadOnly) throw new InvalidOperationException("This control does not allow value changes."); value.SetValue(value.Current.Value + request.text); }
        return true;
    }
    static object Act(Request request) {
        CheckAttachedInputIdle();
        if (request.delivery != null && request.delivery != "auto" && request.delivery != "windowMessage") throw new InvalidOperationException("Choose automatic or targeted window-message delivery.");
        if (Patterns.ContainsKey(request.action) && request.delivery == "windowMessage") throw new InvalidOperationException("Window-message delivery needs a coordinate action, not an accessibility control action.");
        if (Patterns.ContainsKey(request.action)) return PatternAct(Guard(request),request);
        // Validate unsupported operations before consuming a frame or dispatching input.
        var keys = new Dictionary<string, int> { {"Enter",13},{"Tab",9},{"Escape",27},{"Backspace",8},{"Delete",46},{"ArrowLeft",37},{"ArrowUp",38},{"ArrowRight",39},{"ArrowDown",40},{"Home",36},{"End",35},{"Space",32} };
        if (!new List<string> { "click", "doubleClick", "rightClick", "text", "key", "scroll", "drag", "selectAll" }.Contains(request.action)) throw new InvalidOperationException("Unsupported private input. Modifier chords, clipboard operations, real hover and global input are unavailable.");
        if (request.action == "key" && (request.key == null || !keys.ContainsKey(request.key))) throw new InvalidOperationException("This background method cannot send that key chord. Use an inspected accessibility action or brief native screen interaction for the same app.");
        if (request.action == "text" && (request.text == null || request.text.Length > 16000)) throw new InvalidOperationException("Invalid workspace text.");
        var root = Guard(request); var target = At(root, request.x, request.y); var position = Position(root, target, request.x, request.y);
        string method = "targeted-window-message";var foreground=GetForegroundWindow();
        if (request.delivery != "windowMessage" && Class(root).StartsWith("Chrome", StringComparison.OrdinalIgnoreCase) && Semantic(root, request)) method = "UI-Automation-pattern";
        else if (request.action == "selectAll") {
            if (Class(target) != "Edit") throw new InvalidOperationException("Select all is qualified only for classic edit controls.");
            Send(target, 0xB1, IntPtr.Zero, new IntPtr(-1));
        } else if (request.action == "text") {
            foreach (char c in request.text) Send(target, 0x102, new IntPtr(c), new IntPtr(1));
        } else if (request.action == "key") {
            int key = keys[request.key]; Send(target, 0x100, new IntPtr(key), new IntPtr(1)); Send(target, 0x101, new IntPtr(key), new IntPtr(unchecked((int)0xc0000001)));
        } else if (request.action == "scroll") {
            if (request.delta < -1200 || request.delta > 1200 || request.delta == 0) throw new InvalidOperationException("Scroll delta must be between -1200 and 1200 and nonzero.");
            Rect bounds; Check(GetWindowRect(root, out bounds)); Send(target, 0x20A, new IntPtr(request.delta << 16), new IntPtr(((bounds.Top + request.y) << 16) | ((bounds.Left + request.x) & 65535)));
        } else {
            bool right = request.action == "rightClick"; uint down = right ? 0x204u : 0x201u, up = right ? 0x205u : 0x202u; int held = right ? 2 : 1;
            Send(target, 0x200, IntPtr.Zero, position); Send(target, down, new IntPtr(held), position);
            try {
                if (request.action == "drag") { At(root, request.toX, request.toY); position = Position(root, target, request.toX, request.toY); Send(target, 0x200, new IntPtr(held), position); }
            } finally { Send(target, up, IntPtr.Zero, position); }
            if (request.action == "doubleClick") { Send(target, 0x203, new IntPtr(held), position); Send(target, up, IntPtr.Zero, position); }
        }
        return new { accepted = true, effectMayHaveOccurred = true, goalVerified = false, target = Describe(root), dispatchClass = Class(target), method,foregroundChanged=GetForegroundWindow()!=foreground };
    }
    public static int Main(string[] arguments) {
        Console.InputEncoding = new UTF8Encoding(false); Console.OutputEncoding = new UTF8Encoding(false);
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        if (arguments.Length == 2 && arguments[0] == "--probe") {
            Guid probe; if (!Guid.TryParseExact(arguments[1], "N", out probe)) return 125;
            IntPtr job = OpenJobObject(4, false, "Local\\Ada.Background." + probe.ToString("N"));
            if (job == IntPtr.Zero) { int error = Marshal.GetLastWin32Error(); Emit(new { released = error == 2 || error == 3 }); return 0; }
            try { Accounting accounting; uint returned; Check(QueryInformationJobObject(job, 1, out accounting, (uint)Marshal.SizeOf(typeof(Accounting)), out returned)); Emit(new { released = accounting.ActiveProcesses == 0 }); return 0; } finally { CloseHandle(job); }
        }
        string id = null;
        try {
            Existing = arguments.Length == 1 && arguments[0] == "--existing";
            if (arguments.Length != 0 && !Existing) throw new InvalidOperationException("Unknown background worker mode.");
            Workspace = (Existing ? "AdaExisting_" : "AdaWorkspace_") + Guid.NewGuid().ToString("N");
            if (!Existing) {
                Desktop = CreateDesktop(Workspace, IntPtr.Zero, IntPtr.Zero, 0, 0xc7, IntPtr.Zero); Check(Desktop != IntPtr.Zero);
                Check(SetThreadDesktop(Desktop));
                Job = CreateJobObject(IntPtr.Zero, "Local\\Ada.Background." + Workspace.Substring("AdaWorkspace_".Length)); Check(Job != IntPtr.Zero);
                var limits = new ExtendedLimit(); limits.BasicLimit.LimitFlags = 0x2000; Check(SetInformationJobObject(Job, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimit))));
            }
            string line; while ((line = Console.ReadLine()) != null) {
                id = null;
                try {
                    if (line.Length > 1000000) throw new InvalidOperationException("Workspace request is too large.");
                    var request = Json.Deserialize<Request>(line); if (request == null || request.id == null) throw new InvalidOperationException("Missing request identity."); id = request.id;
                    object result;
                    if (Existing && Attached != IntPtr.Zero) RefreshAttachedProcesses();
                    if (request.operation == "attach") result = Attach(request);
                    else if (request.operation == "launch") result = Launch(request);
                    else if (request.operation == "windows") {
                        var windows = new List<object>(); EnumDesktopWindows(Desktop, (window, ignored) => { try { if (Owned(window) && IsWindowVisible(window) && windows.Count < 200) windows.Add(Describe(window)); } catch { /* A window may close during enumeration. */ } return true; }, IntPtr.Zero); result = new { windows };
                    } else if (request.operation == "capture") result = Capture(request);
                    else if (request.operation == "inspect") result=Inspect(request);
                    else if (request.operation == "act") result = Act(request);
                    else if (request.operation == "close") { Emit(new { id, ok = true, workspace = Workspace, value = new { closed = true } }); break; }
                    else if (request.operation == "identity") result = new { desktop = Workspace, mode = Existing ? "existing-window" : "private-desktop", ownsApplication = !Existing, switchAllowed = false, systemInput = false };
                    else throw new InvalidOperationException("Unknown workspace operation.");
                    Emit(new { id, ok = true, workspace = Workspace, value = result });
                } catch (Exception error) { Emit(new { id, ok = false, workspace = Workspace, error = String.IsNullOrWhiteSpace(error.Message) ? error.GetType().Name : error.Message, effectMayHaveOccurred = true }); }
            }
            return 0;
        } catch (Exception error) { Emit(new { id, ok = false, error = error.Message }); return 125; }
        finally {
            if (Job != IntPtr.Zero) {
                TerminateJobObject(Job, 0);
                for (int i=0;i<300;i++) { Accounting accounting; uint returned; if (!QueryInformationJobObject(Job, 1, out accounting, (uint)Marshal.SizeOf(typeof(Accounting)), out returned) || accounting.ActiveProcesses == 0) break; System.Threading.Thread.Sleep(10); }
                CloseHandle(Job);
            }
            if (!Existing && Desktop != IntPtr.Zero) CloseDesktop(Desktop);
        }
    }
    class Request { public string id, operation, executable, cwd, window, observation, action, text, key, processStartedAt, observedAt, desktop,control,horizontal,vertical,delivery; public string[] arguments; public int x,y,toX,toY,delta,pid; public double? value; }
    class Frame { public IntPtr Window; public Rect Bounds; public uint Pid; public long Started; public DateTime Created; }
    [StructLayout(LayoutKind.Sequential)] struct Point { public int X,Y; }
    [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left,Top,Right,Bottom; }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct StartupInfo { public int Size; public string Reserved,Desktop,Title; public int X,Y,Width,Height,CharsX,CharsY,Fill,Flags; public short Show,ReservedSize; public IntPtr ReservedPointer,Input,Output,Error; }
    [StructLayout(LayoutKind.Sequential)] struct StartupInfoEx { public StartupInfo Startup; public IntPtr Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process,Thread; public uint ProcessId,ThreadId; }
    [StructLayout(LayoutKind.Sequential)] struct BasicLimit { public long ProcessTime,JobTime; public uint LimitFlags; public UIntPtr MinWorkingSet,MaxWorkingSet; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint Priority,Scheduling; }
    [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong ReadOperationCount,WriteOperationCount,OtherOperationCount,ReadTransferCount,WriteTransferCount,OtherTransferCount; }
    [StructLayout(LayoutKind.Sequential)] struct ExtendedLimit { public BasicLimit BasicLimit; public IoCounters Io; public UIntPtr ProcessMemoryLimit,JobMemoryLimit,PeakProcessMemoryUsed,PeakJobMemoryUsed; }
    [StructLayout(LayoutKind.Sequential)] struct Accounting { public long UserTime,KernelTime,PeriodUserTime,PeriodKernelTime; public uint PageFaults,TotalProcesses,ActiveProcesses,TerminatedProcesses; }
    delegate bool EnumWindowsProc(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll",EntryPoint="CreateDesktopW",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateDesktop(string name,IntPtr device,IntPtr mode,uint flags,uint access,IntPtr security);
    [DllImport("user32.dll",SetLastError=true)] static extern bool SetThreadDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern bool EnumDesktopWindows(IntPtr desktop,EnumWindowsProc callback,IntPtr parameter);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window,uint flags);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window,out uint process);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr window,StringBuilder text,int length);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window,StringBuilder text,int length);
    [DllImport("user32.dll",SetLastError=true)] static extern bool GetWindowRect(IntPtr window,out Rect bounds);
    [DllImport("user32.dll",SetLastError=true)] static extern bool ScreenToClient(IntPtr window,ref Point point);
    [DllImport("user32.dll",SetLastError=true)] static extern bool ClientToScreen(IntPtr window,ref Point point);
    [DllImport("user32.dll")] static extern IntPtr ChildWindowFromPointEx(IntPtr window,Point point,uint flags);
    [DllImport("user32.dll",SetLastError=true)] static extern bool PrintWindow(IntPtr window,IntPtr dc,uint flags);
    [DllImport("user32.dll",EntryPoint="SendMessageTimeoutW",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr SendMessageTimeout(IntPtr window,uint message,IntPtr wparam,IntPtr lparam,uint flags,uint timeout,out UIntPtr result);
    [DllImport("user32.dll",EntryPoint="PostMessageW",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool PostMessage(IntPtr window,uint message,IntPtr wparam,IntPtr lparam);
    [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr security,string name);
    [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr OpenJobObject(uint access,bool inherit,string name);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int type,ref ExtendedLimit limits,uint size);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr size);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list,int flags,IntPtr attribute,IntPtr value,IntPtr size,IntPtr previous,IntPtr returned);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateJobObject(IntPtr job,uint code);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr job,int type,out Accounting value,uint size,out uint returned);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool IsProcessInJob(IntPtr process,IntPtr job,out bool result);
    [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr OpenProcess(uint access,bool inherit,uint id);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool TerminateProcess(IntPtr process,uint code);
    [DllImport("kernel32.dll",SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll",EntryPoint="CreateProcessW",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string application,StringBuilder command,IntPtr processSecurity,IntPtr threadSecurity,bool inherit,uint flags,IntPtr environment,string cwd,ref StartupInfoEx startup,out ProcessInfo process);
}
