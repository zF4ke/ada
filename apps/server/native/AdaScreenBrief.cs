using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

internal static partial class AdaScreen
{
    [StructLayout(LayoutKind.Sequential)] struct LastInput { public uint Size, Time; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput value);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    sealed class BriefContext {
        public WindowIdentity Owner, Target;
        public AdaBriefPolicy.State Initial;
        public string Cancel;
        public Stopwatch Clock;
        public BriefMonitor Monitor;
        public long ExpectedOwn;
        public bool Settled = true;
        public volatile bool ActivationPending;
        public string ActivationFailure;
        public Point Pointer;
    }
    static BriefContext Brief;
    static object LastRestoration;
    static AdaBriefPolicy.State BriefState(BriefContext context) {
        Point point;
        if (!GetCursorPos(out point)) throw new InvalidOperationException("The shared pointer could not be inspected.");
        bool held = false;
        for (int key = 1; key < 255; key++) if (key != 3 && (GetAsyncKeyState(key) & 0x8000) != 0) { held = true; break; }
        return new AdaBriefPolicy.State { X = point.x, Y = point.y, Held = held, OwnerActivity = context.Monitor.Activity.Owner };
    }
    static void CheckBriefActivity(BriefContext context) {
        var current = BriefState(context);
        if (!context.Monitor.Healthy || !context.Settled || !AdaBriefPolicy.Unchanged(context.Initial, current) ||
            current.X != context.Pointer.x || current.Y != context.Pointer.y)
            throw new InvalidOperationException("The shared input changed or its guard is unavailable. No further input was sent.");
    }
    static void CheckBriefCancellation() {
        if (Brief == null) return;
        CheckBriefCancellation(Brief);
    }
    static void CheckBriefCancellation(BriefContext context) {
        // Reserve the last 700 ms of the four-second lifetime for cleanup and restoration.
        if (!AdaBriefPolicy.CanAct(context.Clock.ElapsedMilliseconds, !String.IsNullOrEmpty(context.Cancel) && File.Exists(context.Cancel)))
            throw new InvalidOperationException("Brief interaction stopped before further input.");
        CheckBriefActivity(context);
    }
    static CaptureResult RunBriefRead(Func<CaptureResult> read, Action check) {
        check();
        CaptureResult result = null; Exception failure = null;
        var worker = new Thread(delegate() {
            try { result = read(); } catch (Exception error) { failure = error; }
        }) { IsBackground = true, Name = "Ada brief read" };
        worker.Start();
        while (!worker.Join(5)) check();
        check();
        if (failure != null) throw failure;
        return result;
    }
    static CaptureResult CaptureBriefValue(BriefContext context, bool includeAccessibility, Observation afterInput = null) {
        // A stalled read cannot hold focus past the action deadline. This worker has
        // no activation or input calls, and each later capture stage rechecks the guard.
        return RunBriefRead(() => CaptureValue(new IntPtr(Int64.Parse(context.Target.window)), includeAccessibility, afterInput,
            () => CheckBriefCancellation(context)), () => CheckBriefCancellation(context));
    }
    static bool BriefTargetForeground(BriefContext context) { return BriefTargetForeground(context, GetForegroundWindow()); }
    static bool BriefTargetForeground(BriefContext context, IntPtr foreground) {
        IntPtr selected = CheckSelection(context.Target, true);
        uint pid; GetWindowThreadProcessId(foreground, out pid);
        return pid == context.Target.pid && (foreground == selected || GetAncestor(foreground, AncestorRootOwner) == selected);
    }
    static void BeforeBriefInput() {
        if (Brief == null) return;
        CheckBriefCancellation();
        if (!BriefTargetForeground(Brief)) throw new InvalidOperationException("The brief target lost foreground focus. No further input was sent.");
        CheckBriefActivity(Brief);
    }
    static void TagBriefInputs(Input[] inputs, BriefContext context) {
        TagInputs(inputs, context.Monitor.Tag);
    }
    static void TagInputs(Input[] inputs, UIntPtr tag) {
        for (int index = 0; index < inputs.Length; index++) {
            if (inputs[index].type == 1) inputs[index].value.keyboard.extra = tag;
            else inputs[index].value.mouse.extra = tag;
        }
    }
    static void ExpectBriefPointer(BriefContext context, Input[] inputs, uint count) {
        for (int index = 0; index < count; index++) {
            if (inputs[index].type != 0 || (inputs[index].value.mouse.flags & MouseMoveAbsoluteVirtual) != MouseMoveAbsoluteVirtual) continue;
            var mouse = inputs[index].value.mouse;
            context.Pointer = new Point {
                x = GetSystemMetrics(76) + (int)Math.Round(mouse.x * (GetSystemMetrics(78) - 1) / 65535.0),
                y = GetSystemMetrics(77) + (int)Math.Round(mouse.y * (GetSystemMetrics(79) - 1) / 65535.0)
            };
        }
    }
    static bool SettleBriefInput(BriefContext context, int maximumMs) {
        Stopwatch wait = Stopwatch.StartNew(); int stable = 0;
        while (wait.ElapsedMilliseconds < maximumMs && context.Clock.ElapsedMilliseconds < 4000 && context.Monitor.Healthy) {
            // Hook callbacks run before asynchronous key state updates. The acknowledgement
            // alone is insufficient. Wait for released keys and the final pointer too.
            var state = BriefState(context);
            if (AdaBriefPolicy.Settled(context.ExpectedOwn, context.Monitor.Activity.Own, state.Held,
                context.Pointer.x, context.Pointer.y, state.X, state.Y)) {
                if (++stable >= 2) {
                    context.Pointer = new Point { x = state.X, y = state.Y };
                    context.Settled = true; return true;
                }
            } else stable = 0;
            Thread.Sleep(5);
        }
        return false;
    }
    static BriefContext BeginBrief(Request request, WindowIdentity target) {
        var context = new BriefContext { Target = target, Cancel = request.cancelFile, Clock = Stopwatch.StartNew() };
        context.Monitor = new BriefMonitor(context.Clock);
        try {
            context.Initial = BriefState(context);
            context.Pointer = new Point { x = context.Initial.X, y = context.Initial.Y };
            var input = new LastInput { Size = (uint)Marshal.SizeOf(typeof(LastInput)) };
            if (!GetLastInputInfo(ref input)) throw new InvalidOperationException("Shared input idle time is unavailable.");
            uint idle = unchecked((uint)Environment.TickCount - input.Time);
            if (context.Initial.OwnerActivity != 0 || context.Initial.Held || idle < 500)
                throw new InvalidOperationException("The shared input is active. Wait for an idle moment before brief interaction.");
            context.Owner = Identify(GetForegroundWindow());
            if (context.Owner == null) throw new InvalidOperationException("The original foreground application could not be identified for restoration.");
            Brief = context; CheckBriefCancellation(); return context;
        } catch { Brief = null; context.Monitor.Dispose(); throw; }
    }
    static bool CanReturnBrief(BriefContext context, IntPtr original, bool ownerForeground) {
        if (!AdaBriefPolicy.CanReturn(context.Clock.ElapsedMilliseconds)) return false;
        CheckBriefActivity(context);
        if (CheckSelection(context.Owner, true) != original) return false;
        bool foreground = ownerForeground ? GetForegroundWindow() == original : BriefTargetForeground(context);
        return AdaBriefPolicy.CanRestore(true, foreground, context.Initial, BriefState(context));
    }
    static bool AwaitBriefReturn(BriefContext context, IntPtr original) {
        Stopwatch wait = Stopwatch.StartNew();
        do {
            CheckBriefActivity(context);
            IntPtr foreground = GetForegroundWindow();
            if (foreground == original) return true;
            // A focus transfer can briefly have no foreground window. Observe that
            // transition without issuing another activation or overriding a new app.
            if ((foreground != IntPtr.Zero && !BriefTargetForeground(context, foreground)) || !AdaBriefPolicy.CanReturn(context.Clock.ElapsedMilliseconds)) return false;
            Thread.Sleep(5);
        } while (wait.ElapsedMilliseconds < 150);
        return false;
    }
    static bool ActivateBrief(BriefContext context, IntPtr selected, bool restoring, bool attach = true) {
        IntPtr foreground = GetForegroundWindow(); bool accepted = false;
        if (!restoring && foreground != new IntPtr(Int64.Parse(context.Owner.window)) && foreground != selected)
            throw new InvalidOperationException("The foreground application changed. No further activation or input was requested.");
        Action guard = delegate() {
            if (restoring) {
                if (!CanReturnBrief(context, selected, GetForegroundWindow() == selected)) throw new InvalidOperationException("Restoration is no longer allowed.");
            } else CheckBriefCancellation(context);
            IntPtr current = GetForegroundWindow();
            if (current != foreground && current != selected) throw new InvalidOperationException("Foreground changed before activation.");
        };
        guard(); context.ActivationPending = true;
        var worker = new Thread(delegate() {
            try { guard(); accepted = attach ? AttachedActivation(selected, guard, reason => context.ActivationFailure = reason) : SetForegroundWindow(selected); }
            catch (Exception error) { context.ActivationFailure = error.GetType().Name + ": " + error.Message; }
            finally { context.ActivationPending = false; }
        }) { IsBackground = true, Name = "Ada bounded activation" };
        worker.Start(); var wait = Stopwatch.StartNew();
        while (!worker.Join(5)) {
            // If a foreign input queue hangs, do not restore or send input while an
            // activation is outstanding. This one-shot helper exits and ends the thread.
            if (wait.ElapsedMilliseconds >= 150 || context.Monitor.Activity.Owner != context.Initial.OwnerActivity ||
                !context.Monitor.Healthy || !AdaBriefPolicy.CanReturn(context.Clock.ElapsedMilliseconds)) return false;
        }
        return accepted;
    }
    static object EndBrief(BriefContext context) {
        // Cancellation stops new actions. It must not prevent returning the owner's focus.
        Brief = null;
        string stage = "settling";
        bool? focusRequestAccepted = null;
        try {
            if (context.ActivationPending)
                return new { status = "unconfirmed", focusRestored = false, pointerRestored = false, reason = "activation-timeout" };
            if (context.Monitor.Activity.Owner != context.Initial.OwnerActivity)
                return new { status = "yielded", focusRestored = false, pointerRestored = false };
            if (!context.Settled && !SettleBriefInput(context, 150))
                return new { status = "unconfirmed", focusRestored = false, pointerRestored = false };
            stage = "original-identity";
            IntPtr original = CheckSelection(context.Owner, true);
            bool focused = GetForegroundWindow() == original;
            stage = "restoration-guard";
            if (!CanReturnBrief(context, original, focused)) {
                if (GetForegroundWindow() != original)
                    return new { status = "yielded", focusRestored = false, pointerRestored = false };
                focused = true;
            }
            if (!focused) {
                // No attached queues or UIA focus workers can outlive a brief operation.
                if (!CanReturnBrief(context, original, false)) throw new InvalidOperationException();
                stage = "return-focus";
                focusRequestAccepted = ActivateBrief(context, original, true, false);
                focused = !context.ActivationPending && AwaitBriefReturn(context, original);
                if (!focused && CanReturnBrief(context, original, false)) {
                    stage = "return-focus-attached";
                    ActivateBrief(context, original, true);
                    if (!context.ActivationPending) focused = AwaitBriefReturn(context, original);
                }
            }
            stage = "return-pointer";
            bool pointer = false;
            if (focused && CanReturnBrief(context, original, true)) {
                if (context.Pointer.x == context.Initial.X && context.Pointer.y == context.Initial.Y) pointer = true;
                else {
                    // Aim at the pixel center rather than a normalized pixel boundary.
                    int x = (int)((((long)context.Initial.X - GetSystemMetrics(76)) * 65536 + 32768) / GetSystemMetrics(78));
                    int y = (int)((((long)context.Initial.Y - GetSystemMetrics(77)) * 65536 + 32768) / GetSystemMetrics(79));
                    var inputs = new[] { new Input { value = new Union { mouse = new Mouse { x = x, y = y, flags = MouseMoveAbsoluteVirtual } } } };
                    TagBriefInputs(inputs, context);
                    // Recheck immediately before the restoring injection, including typing/dragging.
                    if (!CanReturnBrief(context, original, true)) throw new InvalidOperationException();
                    context.Settled = false;
                    uint sent = SendInput(1, inputs, Marshal.SizeOf(typeof(Input)));
                    context.ExpectedOwn += sent; ExpectBriefPointer(context, inputs, sent);
                    pointer = sent == 1 && SettleBriefInput(context, 80) && context.Monitor.Activity.Owner == context.Initial.OwnerActivity;
                    Point restored;
                    pointer = pointer && GetCursorPos(out restored) && restored.x == context.Initial.X && restored.y == context.Initial.Y;
                }
            }
            bool unchanged = context.Monitor.Activity.Owner == context.Initial.OwnerActivity;
            // The window can finish returning just after the bounded wait. Report
            // actual final state, rather than retaining that earlier false result.
            Point finalPointer;
            focused = !context.ActivationPending && GetForegroundWindow() == original;
            pointer = GetCursorPos(out finalPointer) && finalPointer.x == context.Initial.X && finalPointer.y == context.Initial.Y;
            focused = focused && GetForegroundWindow() == original;
            unchanged = unchanged && context.Monitor.Activity.Owner == context.Initial.OwnerActivity;
            return new { status = unchanged ? focused ? "returned" : "unconfirmed" : "yielded", focusRestored = focused && unchanged, pointerRestored = pointer && unchanged,
                reason = unchanged ? focused ? "complete" : "focus-refused" : "owner-input", focusRequestAccepted, activationFailure = context.ActivationFailure, elapsedMs = context.Clock.ElapsedMilliseconds };
        } catch { return new { status = context.Monitor.Activity.Owner != context.Initial.OwnerActivity ? "yielded" : "unconfirmed", focusRestored = false, pointerRestored = false,
            reason = stage, focusRequestAccepted, guardHealthy = context.Monitor.Healthy, elapsedMs = context.Clock.ElapsedMilliseconds }; }
        finally { Brief = null; context.Monitor.Dispose(); }
    }
    static void ValidateBriefRequest(Request request) {
        if (Array.IndexOf(new[] { "observe", "type", "key", "click", "move", "drag", "scroll" }, request.action) < 0)
            throw new InvalidOperationException("Unknown brief screen action.");
        if (request.action == "type" && (request.text == null || request.text.Length > 256))
            throw new InvalidOperationException("Brief typing requires text of at most 256 UTF-16 units. Prefer an accessibility value change for longer text.");
        if (!String.IsNullOrEmpty(request.cancelFile)) {
            string full = Path.GetFullPath(request.cancelFile);
            if (!Path.IsPathRooted(request.cancelFile) || !String.Equals(Path.GetPathRoot(request.cancelFile), Path.GetPathRoot(full), StringComparison.OrdinalIgnoreCase))
                throw new InvalidOperationException("Invalid cancellation path. An absolute internal marker is required.");
            if (File.Exists(full)) throw new InvalidOperationException("Brief interaction was cancelled before foreground access.");
        }
        if (request.target != null && request.target != "ada" && request.target != "window" && request.target != "foreground")
            throw new InvalidOperationException("Choose the foreground window, Ada, or a returned window.");
        if (request.target == "window" && request.selection == null) throw new InvalidOperationException("A selected window identity is required.");
    }
    static CaptureResult BriefOperation(Request request, ref bool dispatched, ref bool focusRequested) {
        LastRestoration = new { status = "not-started", focusRestored = false, pointerRestored = false };
        ValidateBriefRequest(request);
        WindowIdentity target = request.selection;
        if (target == null) target = request.target == "ada" ? AdaWindow(request.expectedExecutable) : Identify(GetForegroundWindow());
        CheckSelection(target);
        var context = BeginBrief(request, target); CaptureResult result = null;
        try {
            SelectWindow(target, ref focusRequested); BeforeBriefInput();
            if (request.action != "observe") {
                Check(request.observation);
                using (var indicator = request.feedbackVisible ? null : AdaControlIndicator.Show(request.observation)) PerformInput(request, ref dispatched);
                CheckBriefCancellation();
                try { result = CaptureBriefValue(context, false, request.observation); }
                catch { result = new CaptureResult { captureError = "Input was accepted but a fresh frame is unavailable. Inspect state before another action." }; }
                result.accepted = true;
            } else result = CaptureBriefValue(context, request.includeAccessibility);
            CheckBriefCancellation();
            result.selection = Identify(new IntPtr(Int64.Parse(target.window))); return result;
        } finally {
            LastRestoration = EndBrief(context);
            if (result != null) result.interaction = new { mode = "brief", restoration = LastRestoration };
        }
    }
}
