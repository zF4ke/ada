// Windows-only process ownership. Build with the Framework x64 compiler.
// The child is assigned to its job atomically by CreateProcessW, before it can run.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

internal static class AdaJob
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 8000000 };
    private static readonly object OutputLock = new object();
    private static readonly object JobLock = new object();
    private static IntPtr Job = IntPtr.Zero;
    private static volatile bool Cancelled;
    private static void Emit(object value) { lock (OutputLock) { Console.WriteLine(Json.Serialize(value)); Console.Out.Flush(); } }
    private static void Check(bool success) { if (!success) throw new Win32Exception(Marshal.GetLastWin32Error()); }
    private static void Close(ref IntPtr handle) { if (handle != IntPtr.Zero && handle != new IntPtr(-1)) CloseHandle(handle); handle = IntPtr.Zero; }
    private static void Cancel()
    {
        lock (JobLock) { Cancelled = true; if (Job != IntPtr.Zero) Check(TerminateJobObject(Job, 1223)); }
    }
    private static uint Active()
    {
        BasicAccounting info; uint length;
        Check(QueryInformationJobObject(Job, 1, out info, (uint)Marshal.SizeOf(typeof(BasicAccounting)), out length));
        if (length != Marshal.SizeOf(typeof(BasicAccounting))) throw new InvalidOperationException("Unexpected job accounting size.");
        return info.ActiveProcesses;
    }
    private static string Quote(string value)
    {
        // Microsoft C runtime argv quoting. Shell source is passed separately as an encoded argument.
        StringBuilder result = new StringBuilder("\""); int slashes = 0;
        foreach (char character in value) {
            if (character == '\\') { slashes++; continue; }
            if (character == '"') result.Append('\\', slashes * 2 + 1);
            else result.Append('\\', slashes);
            result.Append(character); slashes = 0;
        }
        return result.Append('\\', slashes * 2).Append('"').ToString();
    }
    private static Task Drain(IntPtr handle, string channel)
    {
        return Task.Run(() => {
            using (FileStream stream = new FileStream(new SafeFileHandle(handle, true), FileAccess.Read)) {
                byte[] bytes = new byte[16384]; int count;
                while ((count = stream.Read(bytes, 0, bytes.Length)) > 0) Emit(new { kind = "output", channel, data = Convert.ToBase64String(bytes, 0, count) });
            }
        });
    }
    private static int Probe(string[] arguments)
    {
        try {
            if (arguments.Length == 1 && arguments[0] == "--idle") {
                int own = System.Diagnostics.Process.GetCurrentProcess().Id;
                foreach (var process in System.Diagnostics.Process.GetProcessesByName("AdaJob")) {
                    using (process) { if (process.Id != own) { Emit(new { idle = false }); return 0; } }
                }
                Emit(new { idle = true }); return 0;
            }
            if (arguments.Length != 2 || arguments[0] != "--probe" || !IsGuid(arguments[1])) throw new InvalidOperationException("Invalid job probe.");
            Job = OpenJobObject(4, false, "Local\\Ada.Work." + arguments[1]);
            int error = Marshal.GetLastWin32Error();
            if (Job == IntPtr.Zero && error != 2 && error != 3) throw new Win32Exception(error);
            Emit(new { released = Job == IntPtr.Zero || Active() == 0 }); return 0;
        } catch (Exception error) { Emit(new { error = error.Message }); return 1; }
        finally { Close(ref Job); }
    }
    public static int Main(string[] arguments)
    {
        Console.InputEncoding = new UTF8Encoding(false); Console.OutputEncoding = new UTF8Encoding(false);
        if (arguments.Length != 0) return Probe(arguments);
        IntPtr stdinRead = IntPtr.Zero, stdinWrite = IntPtr.Zero, stdoutRead = IntPtr.Zero, stdoutWrite = IntPtr.Zero;
        IntPtr stderrRead = IntPtr.Zero, stderrWrite = IntPtr.Zero, attributes = IntPtr.Zero, jobs = IntPtr.Zero, handles = IntPtr.Zero, environment = IntPtr.Zero;
        IntPtr desktop = IntPtr.Zero, desktopNamePointer = IntPtr.Zero;
        ProcessInfo process = new ProcessInfo(); bool attributesInitialized = false, created = false, released = false;
        Task output = null, errorOutput = null, input = null;
        try {
            string line = Console.ReadLine(); if (line == null) return 2;
            Request request = Json.Deserialize<Request>(line);
            if (request == null || !Path.IsPathRooted(request.executable) || !Path.IsPathRooted(request.cwd) ||
                request.job != "Local\\Ada.Work." + request.attempt || !IsGuid(request.attempt) || request.arguments == null || request.environment == null || request.desktop != null && request.desktop != "isolated")
                throw new InvalidOperationException("Invalid launch request.");
            string desktopName = null;
            if (request.desktop == "isolated") {
                desktopName = "AdaCheck_" + Guid.NewGuid().ToString("N");
                // No SWITCHDESKTOP access. Native windows and inherited child processes stay here.
                desktop = CreateDesktop(desktopName, IntPtr.Zero, IntPtr.Zero, 0, 0xc7, IntPtr.Zero);
                Check(desktop != IntPtr.Zero);
                desktopNamePointer = Marshal.StringToHGlobalUni(desktopName);
            }
            Job = CreateJobObject(IntPtr.Zero, request.job);
            int createError = Marshal.GetLastWin32Error();
            if (Job == IntPtr.Zero) throw new Win32Exception(createError);
            if (createError == 183) { Close(ref Job); throw new InvalidOperationException("Job identity already exists."); }
            ExtendedLimit limits = new ExtendedLimit(); limits.BasicLimit.LimitFlags = 0x2000; // KILL_ON_JOB_CLOSE; no breakaway flags.
            Check(SetInformationJobObject(Job, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimit))));
            SecurityAttributes security = new SecurityAttributes { Length = Marshal.SizeOf(typeof(SecurityAttributes)), Inherit = true };
            Check(CreatePipe(out stdinRead, out stdinWrite, ref security, 0));
            Check(CreatePipe(out stdoutRead, out stdoutWrite, ref security, 0));
            Check(CreatePipe(out stderrRead, out stderrWrite, ref security, 0));
            Check(SetHandleInformation(stdinWrite, 1, 0)); Check(SetHandleInformation(stdoutRead, 1, 0)); Check(SetHandleInformation(stderrRead, 1, 0));
            IntPtr size = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref size);
            attributes = Marshal.AllocHGlobal(size); Check(InitializeProcThreadAttributeList(attributes, 2, 0, ref size)); attributesInitialized = true;
            jobs = Marshal.AllocHGlobal(IntPtr.Size); Marshal.WriteIntPtr(jobs, Job);
            handles = Marshal.AllocHGlobal(IntPtr.Size * 3);
            Marshal.WriteIntPtr(handles, 0, stdinRead); Marshal.WriteIntPtr(handles, IntPtr.Size, stdoutWrite); Marshal.WriteIntPtr(handles, IntPtr.Size * 2, stderrWrite);
            Check(UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x2000d), jobs, new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero));
            Check(UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x20002), handles, new IntPtr(IntPtr.Size * 3), IntPtr.Zero, IntPtr.Zero));
            StartupInfoEx startup = new StartupInfoEx(); startup.Startup.Size = Marshal.SizeOf(typeof(StartupInfoEx));
            startup.Startup.Desktop = desktopNamePointer;
            startup.Startup.Flags = 0x100; startup.Startup.StandardInput = stdinRead; startup.Startup.StandardOutput = stdoutWrite; startup.Startup.StandardError = stderrWrite;
            startup.Attributes = attributes;
            StringBuilder command = new StringBuilder(Quote(request.executable));
            foreach (string argument in request.arguments) command.Append(' ').Append(Quote(argument));
            var variables = new SortedDictionary<string, string>(request.environment, StringComparer.OrdinalIgnoreCase);
            variables.Remove("ADA_CHECK_DESKTOP");
            if (desktopName != null) variables["ADA_CHECK_DESKTOP"] = desktopName;
            StringBuilder block = new StringBuilder();
            foreach (var variable in variables) {
                if (String.IsNullOrEmpty(variable.Key) || variable.Key.IndexOfAny(new[] { '=', '\0' }) >= 0 || variable.Value.IndexOf('\0') >= 0) throw new InvalidOperationException("Invalid environment.");
                block.Append(variable.Key).Append('=').Append(variable.Value).Append('\0');
            }
            block.Append('\0'); environment = Marshal.StringToHGlobalUni(block.ToString());
            Check(CreateProcess(request.executable, command, IntPtr.Zero, IntPtr.Zero, true, 0x08080404, environment, request.cwd, ref startup, out process));
            created = true;
            Close(ref stdinRead); Close(ref stdoutWrite); Close(ref stderrWrite);
            bool inJob; Check(IsProcessInJob(process.Process, Job, out inJob)); if (!inJob) throw new InvalidOperationException("Process ownership was not established.");
            output = Drain(stdoutRead, "stdout"); stdoutRead = IntPtr.Zero;
            errorOutput = Drain(stderrRead, "stderr"); stderrRead = IntPtr.Zero;
            IntPtr writer = stdinWrite; stdinWrite = IntPtr.Zero;
            if (!request.duplex) input = Task.Run(() => {
                using (FileStream stream = new FileStream(new SafeFileHandle(writer, true), FileAccess.Write)) {
                    byte[] bytes = Convert.FromBase64String(request.input ?? "");
                    try { stream.Write(bytes, 0, bytes.Length); } catch (IOException) { /* Child closed input. */ }
                }
            });
            Emit(new { kind = "prepared", job = request.job, pid = process.ProcessId, desktop = desktopName });
            string control = Console.ReadLine();
            if (control != "resume") Cancel();
            else {
                uint suspended = ResumeThread(process.Thread);
                if (suspended != 1) throw new InvalidOperationException("The prepared process could not be resumed exactly once.");
                Emit(new { kind = "started" });
            }
            Close(ref process.Thread);
            Task.Run(() => {
                try {
                    if (request.duplex) {
                        using (FileStream stream = new FileStream(new SafeFileHandle(writer, true), FileAccess.Write)) {
                            string next;
                            while ((next = Console.ReadLine()) != null && next != "cancel") {
                                InputFrame frame = Json.Deserialize<InputFrame>(next);
                                if (frame == null || frame.kind != "input" || frame.data == null) throw new InvalidOperationException("Invalid process input frame.");
                                byte[] bytes = Convert.FromBase64String(frame.data);
                                stream.Write(bytes, 0, bytes.Length); stream.Flush();
                            }
                        }
                    } else { string next; do { next = Console.ReadLine(); } while (next != null && next != "cancel"); }
                    Cancel();
                }
                catch { try { Cancel(); } catch { Cancelled = true; } }
            });
            while (Active() != 0) Thread.Sleep(20);
            released = true;
            uint exitCode; Check(GetExitCodeProcess(process.Process, out exitCode)); Close(ref process.Process);
            if (input == null) Task.WaitAll(output, errorOutput); else Task.WaitAll(output, errorOutput, input);
            Emit(new { kind = "finished", exitCode, cancelled = Cancelled, released = true, activeProcesses = 0 });
            return 0;
        } catch (Exception error) {
            try {
                if (created && Job != IntPtr.Zero) {
                    Cancel();
                    var deadline = DateTime.UtcNow.AddSeconds(10);
                    while (Active() != 0 && DateTime.UtcNow < deadline) Thread.Sleep(20);
                    released = Active() == 0;
                }
                Emit(new { kind = "failure", message = error.Message, released = !created || released });
            } catch { /* Broken owner pipe still reaches the job's last-handle-close cleanup. */ }
            return 1;
        } finally {
            Close(ref process.Thread); Close(ref process.Process);
            Close(ref stdinRead); Close(ref stdinWrite); Close(ref stdoutRead); Close(ref stdoutWrite); Close(ref stderrRead); Close(ref stderrWrite);
            if (attributesInitialized) DeleteProcThreadAttributeList(attributes);
            if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes); if (jobs != IntPtr.Zero) Marshal.FreeHGlobal(jobs);
            if (handles != IntPtr.Zero) Marshal.FreeHGlobal(handles); if (environment != IntPtr.Zero) Marshal.FreeHGlobal(environment);
            lock (JobLock) { Close(ref Job); }
            if (desktopNamePointer != IntPtr.Zero) Marshal.FreeHGlobal(desktopNamePointer);
            if (desktop != IntPtr.Zero) CloseDesktop(desktop);
        }
    }
    private static bool IsGuid(string value) { Guid parsed; return Guid.TryParseExact(value, "D", out parsed); }
    public sealed class Request { public string attempt; public string job; public string executable; public string[] arguments; public string cwd; public Dictionary<string, string> environment; public string input; public bool duplex; public string desktop; }
    public sealed class InputFrame { public string kind; public string data; }
    [StructLayout(LayoutKind.Sequential)] private struct SecurityAttributes { public int Length; public IntPtr Descriptor; [MarshalAs(UnmanagedType.Bool)] public bool Inherit; }
    [StructLayout(LayoutKind.Sequential)] private struct StartupInfo { public int Size; public IntPtr Reserved, Desktop, Title; public uint X, Y, XSize, YSize, XCountChars, YCountChars, FillAttribute, Flags; public ushort ShowWindow, Reserved2; public IntPtr ReservedPointer, StandardInput, StandardOutput, StandardError; }
    [StructLayout(LayoutKind.Sequential)] private struct StartupInfoEx { public StartupInfo Startup; public IntPtr Attributes; }
    [StructLayout(LayoutKind.Sequential)] private struct ProcessInfo { public IntPtr Process, Thread; public uint ProcessId, ThreadId; }
    [StructLayout(LayoutKind.Sequential)] private struct BasicLimit { public long ProcessUserTime, JobUserTime; public uint LimitFlags; public UIntPtr MinimumWorkingSet, MaximumWorkingSet; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint PriorityClass, SchedulingClass; }
    [StructLayout(LayoutKind.Sequential)] private struct IoCounters { public ulong ReadOperations, WriteOperations, OtherOperations, ReadBytes, WriteBytes, OtherBytes; }
    [StructLayout(LayoutKind.Sequential)] private struct ExtendedLimit { public BasicLimit BasicLimit; public IoCounters Io; public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory; }
    [StructLayout(LayoutKind.Sequential)] private struct BasicAccounting { public long TotalUser, TotalKernel, PeriodUser, PeriodKernel; public uint PageFaults, TotalProcesses, ActiveProcesses, TerminatedProcesses; }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr OpenJobObject(uint access, bool inherit, string name);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref ExtendedLimit info, uint length);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool QueryInformationJobObject(IntPtr job, int infoClass, out BasicAccounting info, uint length, out uint returned);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool TerminateJobObject(IntPtr job, uint exitCode);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool IsProcessInJob(IntPtr process, IntPtr job, out bool result);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool CreatePipe(out IntPtr read, out IntPtr write, ref SecurityAttributes attributes, uint size);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool SetHandleInformation(IntPtr handle, uint mask, uint flags);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute, IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")] private static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool CreateProcess(string application, StringBuilder command, IntPtr processAttributes, IntPtr threadAttributes, bool inherit, uint flags, IntPtr environment, string directory, ref StartupInfoEx startup, out ProcessInfo process);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);
    [DllImport("user32.dll", EntryPoint = "CreateDesktopW", CharSet = CharSet.Unicode, SetLastError = true)] private static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, uint flags, uint access, IntPtr security);
    [DllImport("user32.dll", SetLastError = true)] private static extern bool CloseDesktop(IntPtr desktop);
}
