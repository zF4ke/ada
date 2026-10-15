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
    public class WindowIdentity { public string window, processStartedAt, executable, title, observedAt; public int pid; public bool minimized; }
    delegate bool WindowVisitor(IntPtr window, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowVisitor visitor, IntPtr parameter);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
    static WindowIdentity Identify(IntPtr window)
    {
        StringBuilder title = new StringBuilder(2048); GetWindowText(window, title, title.Capacity);
        if (title.Length == 0) return null;
        uint pid; GetWindowThreadProcessId(window, out pid);
        try {
            using (Process process = Process.GetProcessById((int)pid)) return new WindowIdentity { window = window.ToInt64().ToString(), pid = (int)pid,
                processStartedAt = process.StartTime.ToUniversalTime().ToString("o"), executable = Path.GetFullPath(process.MainModule.FileName), title = title.ToString(),
                observedAt = DateTime.UtcNow.ToString("o"), minimized = IsIconic(window) };
        } catch (System.ComponentModel.Win32Exception) { return null; }
        catch (InvalidOperationException) { return null; }
        catch (ArgumentException) { return null; }
    }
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
                AutomationElement.FromHandle(selected).SetFocus();
            } catch (Exception error) { failure = error.GetType().Name + ": " + error.Message; }
        });
        worker.IsBackground = true; worker.SetApartmentState(ApartmentState.MTA); worker.Start();
        if (!worker.Join(AccessibilityTimeoutMs)) return "The selected app's accessibility focus provider timed out.";
        return failure;
    }
    static IntPtr SelectWindow(WindowIdentity expected, ref bool focusRequested)
    {
        IntPtr selected = CheckSelection(expected); CheckHeldInput();
        if (GetForegroundWindow() == selected) return selected;
        focusRequested = true;
        ShowWindow(selected, IsIconic(selected) ? 9 : 5);
        SetForegroundWindow(selected);
        if (GetForegroundWindow() != selected) {
            // UI Automation is a normal provider-supported focus request, not a foreground bypass.
            string failure = AccessibilityFocus(expected);
            if (GetForegroundWindow() != selected) throw new InvalidOperationException("Windows did not grant the selected app foreground focus after standard and accessibility focus requests. " +
                (failure == null ? "The app did not become foreground." : failure) + " No capture or input was performed.");
        }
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
