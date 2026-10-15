using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Threading;
using System.Windows.Automation;

internal static partial class AdaScreen
{
    const int MaximumControls = 256, MaximumControlDepth = 12, MaximumControlName = 512, AccessibilityTimeoutMs = 1500;
    static object Accessibility(Observation observation)
    {
        object result = null;
        // UI Automation providers can stall. Never hold the screenshot or coordinator indefinitely.
        Thread worker = new Thread(delegate() {
            try {
                List<object> controls = new List<object>(); bool truncated = false;
                Stopwatch clock = Stopwatch.StartNew();
                WalkControls(AutomationElement.FromHandle(new IntPtr(Int64.Parse(observation.window))), observation.bounds,
                    controls, -1, 0, clock, ref truncated);
                result = new { status = "available", controls, truncated, qualification = "Names and rectangles are observed UI data. Use this observation's coordinates, then refresh after acting. Password values are not read." };
            } catch { result = new { status = "unavailable", reason = "This application did not expose a readable accessibility tree. Use its screenshot." }; }
        });
        worker.IsBackground = true; worker.SetApartmentState(ApartmentState.MTA); worker.Start();
        if (!worker.Join(AccessibilityTimeoutMs)) return new { status = "unavailable", reason = "The application's accessibility provider did not respond promptly. Use its screenshot." };
        return result;
    }
    static void WalkControls(AutomationElement element, Rect origin, List<object> controls, int parent, int depth, Stopwatch clock, ref bool truncated)
    {
        if (element == null) return;
        if (controls.Count >= MaximumControls || depth > MaximumControlDepth || clock.ElapsedMilliseconds >= AccessibilityTimeoutMs) { truncated = true; return; }
        AutomationElement.AutomationElementInformation current = element.Current;
        int index = controls.Count; var bounds = current.BoundingRectangle;
        string name = current.IsPassword ? "Password field" : current.Name ?? "";
        bool nameTruncated = name.Length > MaximumControlName;
        controls.Add(new { index, parent, type = current.ControlType.ProgrammaticName, name = nameTruncated ? name.Substring(0, MaximumControlName) : name,
            nameTruncated, focused = current.HasKeyboardFocus, enabled = current.IsEnabled, offscreen = current.IsOffscreen,
            bounds = bounds.IsEmpty ? null : new { x = bounds.X-origin.left, y = bounds.Y-origin.top, width = bounds.Width, height = bounds.Height } });
        if (current.IsPassword) return;
        AutomationElement child = TreeWalker.ControlViewWalker.GetFirstChild(element);
        while (child != null) {
            WalkControls(child, origin, controls, index, depth+1, clock, ref truncated);
            if (controls.Count >= MaximumControls || clock.ElapsedMilliseconds >= AccessibilityTimeoutMs) { truncated = true; return; }
            child = TreeWalker.ControlViewWalker.GetNextSibling(child);
        }
    }
}
