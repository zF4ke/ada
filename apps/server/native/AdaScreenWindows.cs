using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Automation;

internal static partial class AdaScreen
{
    const int MaximumWindowInventory = 128;
    public class WindowIdentity { public string window, processStartedAt, executable, title, observedAt, desktop; public int pid; public bool minimized; }
    delegate bool WindowVisitor(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowVisitor visitor, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr window, int command);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr window);
    [DllImport("user32.dll", SetLastError=true)] static extern bool AttachThreadInput(uint first, uint second, bool attach);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [StructLayout(LayoutKind.Sequential)] struct ActivationMessage { public IntPtr window; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public Point point; public uint unused; }
    [DllImport("user32.dll", EntryPoint="PeekMessageW")] static extern bool PeekActivationMessage(out ActivationMessage message, IntPtr window, uint first, uint last, uint remove);
    static object FocusEvidence;
    static bool AwaitForeground(Func<bool> ready, int maximumMs)
    {
        Stopwatch clock = Stopwatch.StartNew();
        do { CheckBriefCancellation();if (ready()) return true; Thread.Sleep(10); } while (clock.ElapsedMilliseconds < maximumMs);
        return ready();
    }
    static bool AttachedActivation(IntPtr selected, Action guard = null, Action<string> trace = null)
    {
        // AttachThreadInput requires both threads to have a message queue. A fresh
        // bounded worker has none until it calls PeekMessage.
        ActivationMessage message; PeekActivationMessage(out message, IntPtr.Zero, 0, 0, 0);
        IntPtr foreground = GetForegroundWindow(); if (foreground == IntPtr.Zero) { if (trace != null) trace("no-foreground"); return false; }
        uint unused, foregroundThread = GetWindowThreadProcessId(foreground, out unused), own = GetCurrentThreadId();
        if (foregroundThread == 0 || foregroundThread == own) { if (trace != null) trace("no-foreign-thread"); return false; }
        if (guard != null) guard();
        if (!AttachThreadInput(own, foregroundThread, true)) { if (trace != null) trace("attach-refused-" + Marshal.GetLastWin32Error()); return false; }
        uint targetThread = GetWindowThreadProcessId(selected, out unused); bool targetAttached = false;
        // This can block on the other queue. The owning process enforces a deadline.
        // No UIA calls, capture or input run while the queues are attached.
        try {
            if (targetThread != 0 && targetThread != own && targetThread != foregroundThread) {
                targetAttached = AttachThreadInput(own, targetThread, true);
                if (!targetAttached) { if (trace != null) trace("target-attach-refused-" + Marshal.GetLastWin32Error()); return false; }
            }
            if (guard != null) guard();
            BringWindowToTop(selected);
            if (guard != null) guard();
            bool accepted = GetForegroundWindow() == selected || SetForegroundWindow(selected); if (trace != null) trace(accepted ? "focus-accepted" : "focus-refused"); return accepted;
        }
        finally {
            bool detached = !targetAttached || AttachThreadInput(own, targetThread, false);
            detached = AttachThreadInput(own, foregroundThread, false) && detached;
            if (!detached) throw new InvalidOperationException("The foreground input queues could not be detached. No capture or input was performed.");
        }
    }
    static WindowIdentity Identify(IntPtr window)
    {
        StringBuilder title = new StringBuilder(2048); GetWindowText(window, title, title.Capacity);
        if (title.Length == 0) return null;
        uint pid; GetWindowThreadProcessId(window, out pid);
        try {
            using (Process process = Process.GetProcessById((int)pid)) return new WindowIdentity { window = window.ToInt64().ToString(), pid = (int)pid,
                processStartedAt = process.StartTime.ToUniversalTime().ToString("o"), executable = Path.GetFullPath(process.MainModule.FileName), title = title.ToString(),
                observedAt = DateTime.UtcNow.ToString("o"), minimized = IsIconic(window), desktop = DesktopName() };
        } catch (System.ComponentModel.Win32Exception) { return null; }
        catch (InvalidOperationException) { return null; }
        catch (ArgumentException) { return null; }
    }
    static string DesktopName() {
        var name=new StringBuilder(256);uint needed;
        if(!GetUserObjectInformation(GetThreadDesktop(GetCurrentThreadId()),2,name,(uint)(name.Capacity*2),out needed)) throw new InvalidOperationException("The window desktop could not be inspected.");
        return name.ToString();
    }
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("user32.dll",EntryPoint="GetUserObjectInformationW",CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr handle,int index,StringBuilder value,uint length,out uint needed);
    static void ListWindows()
    {
        List<WindowIdentity> windows = new List<WindowIdentity>(); bool truncated = false;
        if (!EnumWindows(delegate(IntPtr window, IntPtr parameter) {
            if (!IsWindowVisible(window)) return true;
            WindowIdentity identity = Identify(window); if (identity == null) return true;
            if (windows.Count == MaximumWindowInventory) { truncated = true; return true; }
            windows.Add(identity); return true;
        }, IntPtr.Zero)) throw new InvalidOperationException("Open windows could not be inspected.");
        Console.WriteLine(Json.Serialize(new { windows, truncated }));
    }
    static WindowIdentity AdaWindow(string executable)
    {
        if (String.IsNullOrEmpty(executable) || !Path.IsPathRooted(executable) || !String.Equals(Path.GetFileName(executable), "Ada.exe", StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("Installed Ada executable identity is unavailable.");
        string expected = Path.GetFullPath(executable); List<WindowIdentity> matches = new List<WindowIdentity>();
        if (!EnumWindows(delegate(IntPtr window, IntPtr parameter) {
            WindowIdentity identity = Identify(window);
            if (identity != null && Regex.IsMatch(identity.title, @"^Ada(?: \([0-9]+\))?$") && String.Equals(identity.executable, expected, StringComparison.OrdinalIgnoreCase)) matches.Add(identity);
            return true;
        }, IntPtr.Zero)) throw new InvalidOperationException("Ada windows could not be inspected.");
        if (matches.Count == 0) throw new InvalidOperationException("The installed Ada chat window is not running on this server PC. No app was launched.");
        if (matches.Count != 1) throw new InvalidOperationException("More than one installed Ada chat window matched. No window was focused.");
        return matches[0];
    }
    static IntPtr CheckSelection(WindowIdentity expected, bool allowTitleChange = false)
    {
        if (expected == null || DateTime.UtcNow - DateTime.Parse(expected.observedAt).ToUniversalTime() > TimeSpan.FromMinutes(2)) throw new InvalidOperationException("Refresh screen_windows before selecting a window.");
        long handle; if (!Int64.TryParse(expected.window, out handle)) throw new InvalidOperationException("Invalid selected window identity.");
        IntPtr window = new IntPtr(handle); WindowIdentity current = Identify(window);
        if (current == null || current.pid != expected.pid || current.processStartedAt != expected.processStartedAt || !allowTitleChange && current.title != expected.title ||
            !String.Equals(current.executable, expected.executable, StringComparison.OrdinalIgnoreCase)) throw new InvalidOperationException("The selected window changed or closed. Refresh screen_windows.");
        return window;
    }
    static string AccessibilityFocus(WindowIdentity expected)
    {
        string failure = null;
        Thread worker = new Thread(delegate() {
            try {
                IntPtr selected = CheckSelection(expected, true);
                AutomationElement root = AutomationElement.FromHandle(selected), focus = root;
                if (!root.Current.IsKeyboardFocusable) focus = root.FindFirst(TreeScope.Descendants, new AndCondition(
                    new PropertyCondition(AutomationElement.IsKeyboardFocusableProperty, true),
                    new PropertyCondition(AutomationElement.IsEnabledProperty, true),
                    new PropertyCondition(AutomationElement.IsOffscreenProperty, false),
                    new PropertyCondition(AutomationElement.IsPasswordProperty, false)));
                if (focus == null) throw new InvalidOperationException("The app exposes no focusable accessibility control.");
                focus.SetFocus();
            } catch (Exception error) { failure = error.GetType().Name + ": " + error.Message; }
        });
        worker.IsBackground = true; worker.SetApartmentState(ApartmentState.MTA); worker.Start();
        if (!worker.Join(AccessibilityTimeoutMs)) return "The selected app's accessibility focus provider timed out.";
        return failure;
    }
    static IntPtr SelectWindow(WindowIdentity expected, ref bool focusRequested)
    {
        IntPtr selected = CheckSelection(expected); CheckHeldInput();
        CheckBriefCancellation();
        if (GetForegroundWindow() == selected) return selected;
        focusRequested = true;
        Stopwatch clock = Stopwatch.StartNew();
        // A queued brief show must not activate later, after restoration has finished.
        ShowWindowAsync(selected, Brief != null ? 4 : IsIconic(selected) ? 9 : 5);
        CheckBriefCancellation();
        bool accepted = Brief == null ? SetForegroundWindow(selected) : ActivateBrief(Brief, selected, false, false);
        if (Brief != null && Brief.ActivationPending) throw new InvalidOperationException("The bounded activation request timed out. No input was performed.");
        string method = "standard";
        bool settled = AwaitForeground(() => GetForegroundWindow() == selected, 300);
        if (!settled) {
            if (Brief != null) {
                method = "bounded-attached-input-queues";
                ActivateBrief(Brief, selected, false);
                if (Brief.ActivationPending || !AwaitForeground(() => GetForegroundWindow() == selected, 100)) {
                    FocusEvidence = new { method, standardAccepted = accepted, activationFailure = Brief.ActivationFailure, pending = Brief.ActivationPending };
                    throw new InvalidOperationException("Windows did not grant bounded brief foreground access. No input was performed. Inspect the native application's accessibility controls or retry after the owner is idle.");
                }
                settled = true;
            }
        }
        if (!settled) {
            CheckSelection(expected, true); CheckHeldInput();
            method = "attached-input-queues";
            bool attached = AttachedActivation(selected);
            settled = AwaitForeground(() => GetForegroundWindow() == selected, 300);
            FocusEvidence = new { method, standardAccepted = accepted, attachedAccepted = attached, elapsedMs = clock.ElapsedMilliseconds };
        }
        if (!settled) {
            method = "accessibility";
            string failure = AccessibilityFocus(expected);
            if (!AwaitForeground(() => GetForegroundWindow() == selected, 300)) throw new InvalidOperationException("Windows did not grant the selected app foreground focus after bounded activation and accessibility requests. " +
                (failure == null ? "The app did not become foreground." : failure) + " No capture or input was performed.");
        }
        FocusEvidence = new { method, standardAccepted = accepted, elapsedMs = clock.ElapsedMilliseconds };
        CheckSelection(expected, true);
        if (GetForegroundWindow() != selected) throw new InvalidOperationException("The selected window lost foreground focus before capture.");
        return selected;
    }
    static bool SelectionRequiresFocus(string mode, bool foreground)
    {
        CheckObservationMode(mode);
        if (foreground) return false;
        if (mode == "interactive") return true;
        throw new InvalidOperationException("The selected window is not foreground. Live verification is deferred; use isolated background checks and report the remaining limitation.");
    }
}
