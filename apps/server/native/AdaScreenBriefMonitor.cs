using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

internal static partial class AdaScreen
{
    sealed class BriefMonitor : IDisposable {
        [StructLayout(LayoutKind.Sequential)] struct MouseHook { public Point point; public uint data, flags, time; public UIntPtr extra; }
        [StructLayout(LayoutKind.Sequential)] struct KeyboardHook { public uint key, scan, flags, time; public UIntPtr extra; }
        [StructLayout(LayoutKind.Sequential)] struct Message { public IntPtr window; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public Point point; public uint unused; }
        delegate IntPtr Hook(int code, IntPtr message, IntPtr data);
        [DllImport("user32.dll", SetLastError=true)] static extern IntPtr SetWindowsHookExW(int kind, Hook callback, IntPtr module, uint thread);
        [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr hook);
        [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
        [DllImport("user32.dll")] static extern bool PeekMessageW(out Message message, IntPtr window, uint first, uint last, uint remove);
        [DllImport("user32.dll")] static extern bool TranslateMessage(ref Message message);
        [DllImport("user32.dll")] static extern IntPtr DispatchMessageW(ref Message message);
        [DllImport("user32.dll")] static extern uint MsgWaitForMultipleObjectsEx(uint count, IntPtr handles, uint timeout, uint wakeMask, uint flags);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
        internal readonly AdaBriefPolicy.Activity Activity = new AdaBriefPolicy.Activity();
        // A DWORD-sized tag survives the mouse input path as well as keyboard hooks.
        internal readonly UIntPtr Tag = new UIntPtr(BitConverter.ToUInt32(Guid.NewGuid().ToByteArray(), 0) | 1U);
        readonly Stopwatch clock;
        readonly ManualResetEventSlim ready = new ManualResetEventSlim();
        readonly Thread thread;
        volatile bool stop, running, failed;
        long heartbeat;
        Hook mouseCallback, keyboardCallback;
        internal bool Healthy { get { return running && !failed && clock.ElapsedMilliseconds < 4000 && clock.ElapsedMilliseconds - Interlocked.Read(ref heartbeat) < 100; } }
        internal BriefMonitor(Stopwatch deadline) {
            clock = deadline;
            thread = new Thread(Pump) { IsBackground = true, Name = "Ada brief input guard" };
            thread.Start();
            if (!ready.Wait(300) || !Healthy) {
                Dispose();
                throw new InvalidOperationException("The brief input guard could not start. No foreground access was requested.");
            }
        }
        void Pump() {
            IntPtr mouse = IntPtr.Zero, keyboard = IntPtr.Zero;
            try {
                Message message; PeekMessageW(out message, IntPtr.Zero, 0, 0, 0);
                mouseCallback = delegate(int code, IntPtr kind, IntPtr data) {
                    if (code == 0) {
                        var value = (MouseHook)Marshal.PtrToStructure(data, typeof(MouseHook));
                        Activity.Record((value.flags & 1) != 0, value.extra == Tag);
                    }
                    return CallNextHookEx(IntPtr.Zero, code, kind, data);
                };
                keyboardCallback = delegate(int code, IntPtr kind, IntPtr data) {
                    if (code == 0) {
                        var value = (KeyboardHook)Marshal.PtrToStructure(data, typeof(KeyboardHook));
                        Activity.Record((value.flags & 0x10) != 0, value.extra == Tag);
                    }
                    return CallNextHookEx(IntPtr.Zero, code, kind, data);
                };
                IntPtr module = GetModuleHandle(null);
                keyboard = SetWindowsHookExW(13, keyboardCallback, module, 0);
                mouse = SetWindowsHookExW(14, mouseCallback, module, 0);
                if (keyboard == IntPtr.Zero || mouse == IntPtr.Zero) { failed = true; return; }
                Interlocked.Exchange(ref heartbeat, clock.ElapsedMilliseconds);
                running = true; ready.Set();
                // Independent of the operation thread, including a stalled capture/provider.
                while (!stop && clock.ElapsedMilliseconds < 4000) {
                    while (PeekMessageW(out message, IntPtr.Zero, 0, 0, 1)) {
                        TranslateMessage(ref message); DispatchMessageW(ref message);
                        if (stop || clock.ElapsedMilliseconds >= 4000) break;
                    }
                    Interlocked.Exchange(ref heartbeat, clock.ElapsedMilliseconds);
                    // Wake immediately for hook delivery rather than adding a sleep
                    // to each event in a Unicode batch. The wait itself stays bounded.
                    if (MsgWaitForMultipleObjectsEx(0, IntPtr.Zero, 10, 0x4ff, 4) == 0xffffffff) { failed = true; break; }
                }
            } catch { failed = true; }
            finally {
                running = false;
                if (mouse != IntPtr.Zero && !UnhookWindowsHookEx(mouse)) failed = true;
                if (keyboard != IntPtr.Zero && !UnhookWindowsHookEx(keyboard)) failed = true;
                ready.Set();
            }
        }
        public void Dispose() {
            stop = true;
            // Never join the hook thread indefinitely. Its own lifetime is capped too.
            if (thread.Join(200)) ready.Dispose();
        }
    }
}
