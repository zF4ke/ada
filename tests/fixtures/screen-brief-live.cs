using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal class ScreenBriefLive
{
    [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint Size, Time; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput value);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 32000000 };
    static string Stage = "startup";
    sealed class QuietForm : Form {
        internal readonly TextBox Edit = new TextBox { Left = 24, Top = 24, Width = 360, AccessibleName = "Ada live fixture text" };
        internal readonly Button Apply = new Button { Left = 24, Top = 70, Width = 120, Text = "Fixture click" };
        internal readonly Panel Drag = new Panel { Left = 180, Top = 65, Width = 140, Height = 60, BackColor = Color.Teal };
        internal int Clicks, Drags;
        internal bool SawControlA;
        bool dragging;
        protected override bool ShowWithoutActivation { get { return true; } }
        internal QuietForm() {
            Text = "Ada foreground qualification fixture";
            ClientSize = new Size(420, 150); StartPosition = FormStartPosition.Manual;
            var work = Screen.PrimaryScreen.WorkingArea;
            Location = new Point(work.Right - 450, work.Bottom - 210);
            Controls.AddRange(new Control[] { Edit, Apply, Drag }); ActiveControl = Edit;
            Apply.Click += (sender, value) => Clicks++;
            Drag.MouseDown += (sender, value) => dragging = true;
            Drag.MouseMove += (sender, value) => { if (dragging) Drags++; };
            Drag.MouseUp += (sender, value) => dragging = false;
            Edit.KeyDown += (sender, value) => { if (value.Control && value.KeyCode == Keys.A) { SawControlA = true; Edit.SelectAll(); value.SuppressKeyPress = true; } };
        }
    }
    static void Check(bool value, string message) { if (!value) throw new Exception(message); }
    static bool Idle() {
        var last = new LastInput { Size = (uint)Marshal.SizeOf(typeof(LastInput)) };
        if (!GetLastInputInfo(ref last) || unchecked((uint)Environment.TickCount - last.Time) < 700) return false;
        for (int key = 1; key < 255; key++) if (key != 3 && (GetAsyncKeyState(key) & 0x8000) != 0) return false;
        return true;
    }
    static void WaitIdle() {
        var wait = Stopwatch.StartNew();
        while (!Idle()) {
            if (wait.ElapsedMilliseconds >= 120000) {
                var last = new LastInput { Size = (uint)Marshal.SizeOf(typeof(LastInput)) }; bool available = GetLastInputInfo(ref last);
                int held = 0; for (int key = 1; key < 255; key++) if (key != 3 && (GetAsyncKeyState(key) & 0x8000) != 0) held++;
                throw new Exception("Shared input stayed active. Live qualification deferred. Idle milliseconds: " + unchecked((uint)Environment.TickCount - last.Time) + ", held count: " + held + ", available: " + available);
            }
            Application.DoEvents(); Thread.Sleep(25);
        }
    }
    static System.Collections.Generic.Dictionary<string, object> Call(string helper, object request) {
        var start = new ProcessStartInfo(helper) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true,
            RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = new UTF8Encoding(false) };
        using (var process = Process.Start(start)) {
            byte[] input = new UTF8Encoding(false).GetBytes(Json.Serialize(request));
            process.StandardInput.BaseStream.Write(input, 0, input.Length); process.StandardInput.Close();
            var output = process.StandardOutput.ReadToEndAsync();
            var errors = process.StandardError.ReadToEndAsync();
            var clock = Stopwatch.StartNew();
            while (!process.HasExited) {
                if (clock.ElapsedMilliseconds > 6500) { process.Kill(); throw new Exception("Owned brief helper exceeded its hard deadline."); }
                Application.DoEvents(); Thread.Sleep(5);
            }
            return Json.Deserialize<System.Collections.Generic.Dictionary<string, object>>(output.Result);
        }
    }
    static object Field(System.Collections.Generic.Dictionary<string, object> value, string key) { object found; return value.TryGetValue(key, out found) ? found : null; }
    static void Returned(System.Collections.Generic.Dictionary<string, object> value, IntPtr foreground, Point pointer) {
        var interaction = Field(value, "interaction") as System.Collections.Generic.Dictionary<string, object>;
        var restoration = interaction == null ? null : Field(interaction, "restoration") as System.Collections.Generic.Dictionary<string, object>;
        Check(Field(value, "error") == null, "Production brief operation failed: " + Field(value, "error") + "; restoration: " + Json.Serialize(restoration) + "; focus: " + Json.Serialize(Field(value, "focus")));
        Check(restoration != null && Object.Equals(Field(restoration, "focusRestored"), true), "Production helper did not confirm focus restoration: " + Json.Serialize(restoration) + "; independent focus restored: " + (GetForegroundWindow() == foreground));
        Check(Object.Equals(Field(restoration, "pointerRestored"), true), "Production helper did not confirm pointer restoration.");
        Point actual; Check(GetCursorPos(out actual) && actual == pointer, "Independent pointer restoration check failed.");
        Check(GetForegroundWindow() == foreground, "Independent foreground restoration check failed.");
    }
    [STAThread] static int Main(string[] arguments) {
        Check(arguments.Length == 2 && (arguments[0] == "--live" || arguments[0] == "--hooks"), "Run only through the explicit qualification script.");
        SetProcessDpiAwarenessContext(new IntPtr(-4));
        Console.OutputEncoding = new UTF8Encoding(false);
        try {
            if (arguments[0] == "--hooks") {
                var monitorType = Assembly.LoadFrom(arguments[1]).GetType("AdaScreen+BriefMonitor", true);
                var clock = Stopwatch.StartNew();
                using (var monitor = (IDisposable)Activator.CreateInstance(monitorType, BindingFlags.NonPublic | BindingFlags.Instance, null, new object[] { clock }, null)) {
                    var healthy = monitorType.GetProperty("Healthy", BindingFlags.NonPublic | BindingFlags.Instance);
                    int checks = 0;
                    while (clock.ElapsedMilliseconds < 2500) {
                        Check((bool)healthy.GetValue(monitor, null), "The real input hook guard lost its heartbeat."); checks++;
                        Application.DoEvents(); Thread.Sleep(5);
                    }
                    Console.WriteLine(Json.Serialize(new { realHooksHealthy = true, checks, globalInputSent = false, foregroundRequested = false }));
                }
                return 0;
            }
            using (var fixture = new QuietForm()) {
                fixture.Show(); Application.DoEvents();
                WaitIdle();
                var foreground = GetForegroundWindow(); Point pointer = new Point();
                Check(foreground != IntPtr.Zero && GetCursorPos(out pointer), "Original foreground state is unavailable.");
                using (var current = Process.GetCurrentProcess()) {
                    var selection = new { window = fixture.Handle.ToInt64().ToString(), pid = current.Id,
                        processStartedAt = current.StartTime.ToUniversalTime().ToString("o"), executable = current.MainModule.FileName,
                        title = fixture.Text, observedAt = DateTime.UtcNow.ToString("o"), minimized = false };
                    var clock = Stopwatch.StartNew();
                    Stage = "observe"; var observed = Call(arguments[1], new { action = "observe", target = "window", mode = "brief", selection });
                    Returned(observed, foreground, pointer);
                    Check(Field(observed, "png") is string, "No owned fixture frame returned.");
                    WaitIdle();
                    Stage = "type"; var entered = Call(arguments[1], new { action = "type", text = "Caf\u00e9 \u65e5\u672c\u8a9e \ud83d\ude00", mode = "brief", selection,
                        observation = Field(observed, "observation") });
                    Returned(entered, foreground, pointer); Application.DoEvents();
                    Check(fixture.Edit.Text == "Caf\u00e9 \u65e5\u672c\u8a9e \ud83d\ude00", "Accepted input did not reach the exact fixture text: " + Json.Serialize(fixture.Edit.Text));
                    WaitIdle();
                    Stage = "chord"; var selected = Call(arguments[1], new { action = "key", key = "A", modifiers = new[] { "Control" }, mode = "brief", selection, observation = Field(entered, "observation") });
                    Returned(selected, foreground, pointer); Application.DoEvents();
                    Check(fixture.Edit.SelectionLength == fixture.Edit.Text.Length, "The real modifier chord did not select the fixture text. Control+A seen: " + fixture.SawControlA + "; selection length: " + fixture.Edit.SelectionLength);
                    var observation = (System.Collections.Generic.Dictionary<string, object>)Field(selected, "observation");
                    var bounds = (System.Collections.Generic.Dictionary<string, object>)Field(observation, "bounds");
                    Point click = fixture.Apply.PointToScreen(new Point(40, 12));
                    WaitIdle();
                    Stage = "click"; var clicked = Call(arguments[1], new { action = "click", x = click.X - Convert.ToInt32(bounds["left"]), y = click.Y - Convert.ToInt32(bounds["top"]),
                        mode = "brief", selection, observation });
                    Returned(clicked, foreground, pointer); Application.DoEvents(); Check(fixture.Clicks == 1, "The real click did not reach the fixture exactly once.");
                    observation = (System.Collections.Generic.Dictionary<string, object>)Field(clicked, "observation");
                    bounds = (System.Collections.Generic.Dictionary<string, object>)Field(observation, "bounds");
                    Point from = fixture.Drag.PointToScreen(new Point(20, 20)), to = fixture.Drag.PointToScreen(new Point(110, 35));
                    WaitIdle();
                    Stage = "drag"; var dragged = Call(arguments[1], new { action = "drag", x = from.X - Convert.ToInt32(bounds["left"]), y = from.Y - Convert.ToInt32(bounds["top"]),
                        toX = to.X - Convert.ToInt32(bounds["left"]), toY = to.Y - Convert.ToInt32(bounds["top"]), mode = "brief", selection, observation });
                    Returned(dragged, foreground, pointer); Application.DoEvents(); Check(fixture.Drags > 0, "The fixture received no actual drag movement.");
                    string marker = Path.Combine(Path.GetTempPath(), "ada-brief-live-" + Guid.NewGuid().ToString("N"));
                    EventHandler cancel = (sender, value) => File.WriteAllText(marker, "cancelled");
                    fixture.Activated += cancel;
                    try {
                        WaitIdle();
                        Stage = "cancel"; var cancelled = Call(arguments[1], new { action = "observe", target = "window", mode = "brief", selection, cancelFile = marker });
                        Check(Field(cancelled, "error") != null && Object.Equals(Field(cancelled, "effectMayHaveOccurred"), false), "Cancellation did not stop the operation before input.");
                        cancelled.Remove("error"); Returned(cancelled, foreground, pointer);
                    } finally { fixture.Activated -= cancel; File.Delete(marker); }
                    using (var choice = new QuietForm()) {
                        choice.Text = "Ada simulated owner choice"; choice.Show(); Application.DoEvents();
                        EventHandler choose = (sender, value) => SetForegroundWindow(choice.Handle);
                        fixture.Activated += choose;
                        try {
                            WaitIdle(); Stage = "yield-to-new-foreground";
                            var yielded = Call(arguments[1], new { action = "observe", target = "window", mode = "brief", selection });
                            Check(Field(yielded, "error") != null && Object.Equals(Field(yielded, "effectMayHaveOccurred"), false), "A changed foreground allowed further input.");
                            Check(GetForegroundWindow() == choice.Handle, "The helper overrode the simulated owner's foreground choice.");
                        } finally { fixture.Activated -= choose; }
                        Check(SetForegroundWindow(fixture.Handle), "The fixture could not prepare its own already-foreground case."); Application.DoEvents();
                        WaitIdle(); Stage = "already-foreground";
                        var same = Call(arguments[1], new { action = "observe", target = "window", mode = "brief", selection });
                        Returned(same, fixture.Handle, pointer);
                        // This is harness cleanup after a simulated owner choice, not an Ada restoration claim.
                        if (GetForegroundWindow() == fixture.Handle) Check(SetForegroundWindow(foreground), "Fixture cleanup could not return the original application.");
                        Application.DoEvents(); Check(GetForegroundWindow() == foreground, "Fixture cleanup did not return the original application.");
                    }
                    Console.WriteLine(Json.Serialize(new { productionHelper = true, actualUnicodeText = true, actualModifierChord = true, actualClick = true, actualDrag = true, focusRestored = true, pointerRestored = true,
                        cancellationRestored = true, yieldedToNewForeground = true, alreadyForegroundPreserved = true, accountActions = false, ownerTextCollected = false, elapsedMs = clock.ElapsedMilliseconds }));
                }
            }
            return 0;
        } catch (Exception error) { Console.WriteLine(Json.Serialize(new { passed = false, stage = Stage, error = error.Message })); return 1; }
    }
}
