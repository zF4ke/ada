using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;

internal static partial class AdaBackground
{
    static bool Existing;
    static IntPtr Attached;
    static uint AttachedPid;
    static long AttachedStarted;
    static string BoundDesktop;
    static readonly Dictionary<uint,long> AttachedProcesses = new Dictionary<uint,long>();
    [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint Size, Time; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput value);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    static void CheckAttachedInputIdle() {
        if (!Existing || !AttachedWindow(GetForegroundWindow())) return;
        var last = new LastInput { Size = (uint)Marshal.SizeOf(typeof(LastInput)) };
        if (!GetLastInputInfo(ref last) || unchecked((uint)Environment.TickCount - last.Time) < 500)
            throw new InvalidOperationException("The owner is using this application. Wait for an idle moment before background input.");
        for (int key = 1; key < 255; key++) if (key != 3 && (GetAsyncKeyState(key) & 0x8000) != 0)
            throw new InvalidOperationException("Shared input is held in this application. Wait before background input.");
    }
    static bool AttachedProcess(uint pid) {
        long started;if (!AttachedProcesses.TryGetValue(pid,out started)) return false;
        try { using (var process = Process.GetProcessById((int)pid)) return process.StartTime.ToUniversalTime().Ticks == started; }
        catch { return false; }
    }
    static void CheckAttached() {
        if (Attached == IntPtr.Zero || !IsWindow(Attached)) throw new InvalidOperationException("The attached window closed. Refresh screen_windows.");
        uint pid; GetWindowThreadProcessId(Attached, out pid);
        using (var process = Process.GetProcessById((int)pid)) if (pid != AttachedPid || process.StartTime.ToUniversalTime().Ticks != AttachedStarted)
            throw new InvalidOperationException("The attached window identity changed. Refresh screen_windows.");
    }
    static bool AttachedWindow(IntPtr window) {
        CheckAttached();
        if (!IsWindow(window)) return false;
        uint pid; GetWindowThreadProcessId(window, out pid);
        if (!AttachedProcess(pid)) return false;
        IntPtr root = GetAncestor(window, 2);
        for (int depth=0;root!=IntPtr.Zero&&depth<32;depth++) { if (root==Attached) return true; root=GetWindow(root,4); }
        return false;
    }
    static object Attach(Request request) {
        if (!Existing || Attached != IntPtr.Zero) throw new InvalidOperationException("Use a new existing-window worker for an exact selection.");
        long handle; DateTime started, observed;
        if (!long.TryParse(request.window,out handle) || request.pid<1 || !DateTime.TryParse(request.processStartedAt,out started) ||
            !DateTime.TryParse(request.observedAt,out observed) || (DateTime.UtcNow-observed.ToUniversalTime()).TotalSeconds>120 ||
            String.IsNullOrEmpty(request.executable) || !Path.IsPathRooted(request.executable)) throw new InvalidOperationException("Refresh screen_windows before attaching.");
        if (!String.IsNullOrEmpty(request.desktop)) {
            if(request.desktop.Length>256 || request.desktop.IndexOfAny(new[]{'\\','/','\0'})>=0)throw new InvalidOperationException("Invalid selected desktop identity.");
            if (BoundDesktop!=null && BoundDesktop!=request.desktop) throw new InvalidOperationException("This worker is bound to another desktop. Use a new worker.");
            if (BoundDesktop==null) {
                Desktop=OpenDesktop(request.desktop,0,false,0xc7);Check(Desktop!=IntPtr.Zero);Check(SetThreadDesktop(Desktop));
                BoundDesktop=request.desktop;
            }
        }
        IntPtr window=new IntPtr(handle); uint pid; uint thread=GetWindowThreadProcessId(window,out pid);
        if (pid!=request.pid || thread==0) throw new InvalidOperationException("The selected window changed.");
        using (var process=Process.GetProcessById((int)pid)) {
            if (process.StartTime.ToUniversalTime().Ticks!=started.ToUniversalTime().Ticks ||
                !String.Equals(Path.GetFullPath(process.MainModule.FileName),Path.GetFullPath(request.executable),StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("The selected process identity changed.");
            AttachedStarted=process.StartTime.ToUniversalTime().Ticks;
        }
        if (Desktop==IntPtr.Zero) { Desktop=GetThreadDesktop(thread); Check(Desktop!=IntPtr.Zero); Check(SetThreadDesktop(Desktop)); }
        if (!IsWindow(window) || GetAncestor(window,2)!=window) throw new InvalidOperationException("The selected window changed on its desktop.");
        Attached=window; AttachedPid=pid; RefreshAttachedProcesses();
        return new { attached=true, ownsApplication=false, target=Describe(window), scope="existing-window-and-owned-dialogs" };
    }
    static void RefreshAttachedProcesses() {
        CheckAttached(); AttachedProcesses.Clear(); AttachedProcesses.Add(AttachedPid,AttachedStarted);
        IntPtr snapshot=CreateToolhelp32Snapshot(2,0); if (snapshot==new IntPtr(-1)) throw new InvalidOperationException("Could not inspect attached process descendants.");
        try {
            var parents=new Dictionary<uint,uint>(); var entry=new ProcessEntry(); entry.Size=(uint)Marshal.SizeOf(typeof(ProcessEntry));
            if (Process32First(snapshot,ref entry)) do { parents[entry.Id]=entry.Parent; entry.Size=(uint)Marshal.SizeOf(typeof(ProcessEntry)); } while(Process32Next(snapshot,ref entry));
            for(int depth=0;depth<32;depth++){
                bool added=false;
                foreach(var process in parents){
                    long parentStarted;if(AttachedProcesses.ContainsKey(process.Key)||!AttachedProcesses.TryGetValue(process.Value,out parentStarted))continue;
                    try{using(var child=Process.GetProcessById((int)process.Key)){long started=child.StartTime.ToUniversalTime().Ticks;if(started<parentStarted)continue;AttachedProcesses.Add(process.Key,started);added=true;}}catch{}
                }
                if(!added)break;
            }
        } finally { CloseHandle(snapshot); }
    }
    [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct ProcessEntry { public uint Size,Usage,Id; public UIntPtr Heap; public uint Module,Threads,Parent; public int Priority; public uint Flags; [MarshalAs(UnmanagedType.ByValTStr,SizeConst=260)] public string Exe; }
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("user32.dll",EntryPoint="OpenDesktopW",CharSet=CharSet.Unicode,SetLastError=true)] static extern IntPtr OpenDesktop(string name,uint flags,bool inherit,uint access);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window,uint command);
    [DllImport("kernel32.dll",SetLastError=true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags,uint process);
    [DllImport("kernel32.dll",EntryPoint="Process32FirstW",CharSet=CharSet.Unicode)] static extern bool Process32First(IntPtr snapshot,ref ProcessEntry entry);
    [DllImport("kernel32.dll",EntryPoint="Process32NextW",CharSet=CharSet.Unicode)] static extern bool Process32Next(IntPtr snapshot,ref ProcessEntry entry);
}
