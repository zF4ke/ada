// Run a disposable UI check on a private Windows desktop. Never switch the input desktop.
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using System.Web.Script.Serialization;

internal static class NativeBackgroundCheck
{
    static void Check(bool result) { if (!result) throw new Win32Exception(Marshal.GetLastWin32Error()); }
    static string Quote(string value) {
        var result = new StringBuilder("\""); int slashes = 0;
        foreach (char character in value) {
            if (character == '\\') { slashes++; continue; }
            result.Append('\\', character == '"' ? slashes * 2 + 1 : slashes).Append(character); slashes = 0;
        }
        return result.Append('\\', slashes * 2).Append('"').ToString();
    }
    public static int Main(string[] args) {
        IntPtr desktop = IntPtr.Zero, job = IntPtr.Zero, attributes = IntPtr.Zero, jobs = IntPtr.Zero;
        ProcessInfo process = new ProcessInfo(); bool initialized = false;
        try {
            if (args.Length == 1 && args[0] == "--identity") {
                var name = new StringBuilder(256); uint needed;
                Check(GetUserObjectInformation(GetThreadDesktop(GetCurrentThreadId()), 2, name, 512, out needed));
                Console.WriteLine(new JavaScriptSerializer().Serialize(new { desktop = name.ToString(), foreground = GetForegroundWindow().ToInt64() }));
                return 0;
            }
            var request = new JavaScriptSerializer().Deserialize<Request>(Console.ReadLine());
            if (request == null || !System.IO.Path.IsPathRooted(request.executable) || !System.IO.Path.IsPathRooted(request.cwd) || request.arguments == null || request.timeout < 1 || request.timeout > 1800000)
                throw new InvalidOperationException("Invalid background check request.");
            string nameId = "AdaCheck_" + Guid.NewGuid().ToString("N");
            // READOBJECTS | CREATEWINDOW | CREATEMENU | ENUMERATE | WRITEOBJECTS. No SWITCHDESKTOP right.
            desktop = CreateDesktop(nameId, IntPtr.Zero, IntPtr.Zero, 0, 0xc7, IntPtr.Zero);
            Check(desktop != IntPtr.Zero);
            job = CreateJobObject(IntPtr.Zero, null); Check(job != IntPtr.Zero);
            var limits = new ExtendedLimit(); limits.BasicLimit.LimitFlags = 0x2000;
            Check(SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(typeof(ExtendedLimit))));
            IntPtr size = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
            attributes = Marshal.AllocHGlobal(size);
            Check(InitializeProcThreadAttributeList(attributes, 1, 0, ref size)); initialized = true;
            jobs = Marshal.AllocHGlobal(IntPtr.Size); Marshal.WriteIntPtr(jobs, job);
            Check(UpdateProcThreadAttribute(attributes, 0, new IntPtr(0x2000d), jobs, new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero));
            var startup = new StartupInfoEx(); startup.Startup.Size = Marshal.SizeOf(typeof(StartupInfoEx));
            startup.Startup.Desktop = nameId; startup.Startup.Flags = 0x100;
            startup.Startup.Input = GetStdHandle(-10); startup.Startup.Output = GetStdHandle(-11); startup.Startup.Error = GetStdHandle(-12);
            foreach (var handle in new[] { startup.Startup.Input, startup.Startup.Output, startup.Startup.Error }) Check(SetHandleInformation(handle, 1, 1));
            startup.Attributes = attributes;
            var command = new StringBuilder(Quote(request.executable));
            foreach (string argument in request.arguments) command.Append(' ').Append(Quote(argument));
            // Node exposes this to fixtures; it is a qualification hint, not a security boundary.
            Environment.SetEnvironmentVariable("ADA_CHECK_DESKTOP", nameId);
            Check(CreateProcess(request.executable, command, IntPtr.Zero, IntPtr.Zero, true, 0x08080004, IntPtr.Zero, request.cwd, ref startup, out process));
            if (ResumeThread(process.Thread) != 1) throw new InvalidOperationException("Could not start the isolated check.");
            uint waited = WaitForSingleObject(process.Process, (uint)request.timeout);
            if (waited == 0x102) { Console.Error.WriteLine("Background check timed out."); return 124; }
            if (waited != 0) throw new Win32Exception(Marshal.GetLastWin32Error());
            uint code; Check(GetExitCodeProcess(process.Process, out code)); return unchecked((int)code);
        } catch (Exception error) { Console.Error.WriteLine("Background check failed: " + error.Message); return 125; }
        finally {
            // Closing the job kills all descendants, including leftovers after a successful check.
            if (job != IntPtr.Zero) CloseHandle(job);
            if (process.Thread != IntPtr.Zero) CloseHandle(process.Thread);
            if (process.Process != IntPtr.Zero) CloseHandle(process.Process);
            if (initialized) DeleteProcThreadAttributeList(attributes);
            if (attributes != IntPtr.Zero) Marshal.FreeHGlobal(attributes);
            if (jobs != IntPtr.Zero) Marshal.FreeHGlobal(jobs);
            if (desktop != IntPtr.Zero) CloseDesktop(desktop);
        }
    }
    class Request { public string executable; public string[] arguments; public string cwd; public int timeout; }
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct StartupInfo { public int Size; public string Reserved, Desktop, Title; public int X,Y,Width,Height,CharsX,CharsY,Fill,Flags; public short Show,ReservedSize; public IntPtr ReservedPointer,Input,Output,Error; }
    [StructLayout(LayoutKind.Sequential)] struct StartupInfoEx { public StartupInfo Startup; public IntPtr Attributes; }
    [StructLayout(LayoutKind.Sequential)] struct ProcessInfo { public IntPtr Process,Thread; public uint ProcessId,ThreadId; }
    [StructLayout(LayoutKind.Sequential)] struct BasicLimit { public long ProcessTime,JobTime; public uint LimitFlags; public UIntPtr MinWorkingSet,MaxWorkingSet; public uint ActiveProcessLimit; public UIntPtr Affinity; public uint Priority,Scheduling; }
    [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong ReadOperationCount,WriteOperationCount,OtherOperationCount,ReadTransferCount,WriteTransferCount,OtherTransferCount; }
    [StructLayout(LayoutKind.Sequential)] struct ExtendedLimit { public BasicLimit BasicLimit; public IoCounters Io; public UIntPtr ProcessMemoryLimit,JobMemoryLimit,PeakProcessMemoryUsed,PeakJobMemoryUsed; }
    [DllImport("user32.dll",EntryPoint="CreateDesktopW",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr CreateDesktop(string name,IntPtr device,IntPtr mode,uint flags,uint access,IntPtr security);
    [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("user32.dll",EntryPoint="GetUserObjectInformationW",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool GetUserObjectInformation(IntPtr handle,int index,StringBuilder value,uint size,out uint needed);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr security,string name);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job,int type,ref ExtendedLimit limits,uint length);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool InitializeProcThreadAttributeList(IntPtr list,int count,int flags,ref IntPtr size);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool UpdateProcThreadAttribute(IntPtr list,int flags,IntPtr attribute,IntPtr value,IntPtr size,IntPtr previous,IntPtr returned);
    [DllImport("kernel32.dll")] static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll",EntryPoint="CreateProcessW",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool CreateProcess(string application,StringBuilder command,IntPtr processSecurity,IntPtr threadSecurity,bool inherit,uint flags,IntPtr environment,string cwd,ref StartupInfoEx startup,out ProcessInfo process);
    [DllImport("kernel32.dll",SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
    [DllImport("kernel32.dll",SetLastError=true)] static extern uint WaitForSingleObject(IntPtr handle,uint timeout);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool GetExitCodeProcess(IntPtr handle,out uint code);
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int kind);
    [DllImport("kernel32.dll",SetLastError=true)] static extern bool SetHandleInformation(IntPtr handle,uint mask,uint flags);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
}
