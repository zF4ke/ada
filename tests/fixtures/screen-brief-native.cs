using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Threading;

internal static class BriefNativeTests
{
    static int Main() { AdaScreen.RunBriefChecks(); return 0; }
}

internal static partial class AdaScreen
{
    static int briefChecks;
    static void VerifyBrief(bool value, string message) {
        if (!value) throw new Exception(message);
        briefChecks++;
    }
    static void RefuseBrief(Action action, string message) {
        try { action(); } catch (InvalidOperationException) { briefChecks++; return; }
        throw new Exception(message);
    }
    internal static void RunBriefChecks() {
        string desktop = Environment.GetEnvironmentVariable("ADA_CHECK_DESKTOP");
        VerifyBrief(desktop != null && desktop.StartsWith("AdaCheck_") && DesktopName() == desktop, "Use the isolated desktop runner.");

        var activity = new AdaBriefPolicy.Activity();
        var initial = new AdaBriefPolicy.State { X = 20, Y = 30, OwnerActivity = activity.Owner };
        // Queue acceptance precedes hook delivery and the cursor/key-state updates.
        VerifyBrief(!AdaBriefPolicy.Settled(2, activity.Own, false, 40, 50, 20, 30), "Unacknowledged own input was treated as settled.");
        activity.Record(true, true);
        activity.Record(true, true);
        VerifyBrief(!AdaBriefPolicy.Settled(2, activity.Own, true, 40, 50, 40, 50), "Hook acknowledgement hid a still-held synthetic key.");
        VerifyBrief(!AdaBriefPolicy.Settled(2, activity.Own, false, 40, 50, 20, 30), "Hook acknowledgement hid a delayed pointer update.");
        VerifyBrief(AdaBriefPolicy.Settled(2, activity.Own, false, 40, 50, 40, 50), "Released own input never settled.");
        var delayed = new AdaBriefPolicy.State { X = 40, Y = 50, OwnerActivity = activity.Owner };
        VerifyBrief(AdaBriefPolicy.CanRestore(true, true, initial, delayed), "Delayed Ada input was mistaken for owner activity.");
        VerifyBrief(!AdaBriefPolicy.CanRestore(false, true, initial, delayed), "An invalid original identity allowed restoration.");
        VerifyBrief(!AdaBriefPolicy.CanRestore(true, false, initial, delayed), "Another foreground window allowed restoration.");
        delayed.Held = true;
        VerifyBrief(!AdaBriefPolicy.CanRestore(true, true, initial, delayed), "A held key/button allowed restoration.");
        delayed.Held = false;
        activity.Record(false, false);
        activity.Record(true, true);
        delayed.OwnerActivity = activity.Owner;
        VerifyBrief(activity.Owner == 1 && activity.Own == 3 && !AdaBriefPolicy.CanRestore(true, true, initial, delayed), "Own input masked interleaved owner activity.");
        activity.Record(true, false);
        activity.Record(false, true);
        VerifyBrief(activity.Owner == 3, "Foreign injection or an untrusted tag was ignored.");
        var own = new Thread(() => { for (int index = 0; index < 10000; index++) activity.Record(true, true); });
        var owner = new Thread(() => { for (int index = 0; index < 10000; index++) activity.Record(false, false); });
        own.Start(); owner.Start(); own.Join(); owner.Join();
        VerifyBrief(activity.Owner == 10003 && activity.Own == 10003, "Concurrent owner and Ada counters lost activity.");

        VerifyBrief(AdaBriefPolicy.CanAct(3299, false) && !AdaBriefPolicy.CanAct(3300, false), "Action deadline did not reserve restoration time.");
        VerifyBrief(!AdaBriefPolicy.CanAct(1, true) && AdaBriefPolicy.CanReturn(1), "Cancellation prevented independent restoration.");
        VerifyBrief(AdaBriefPolicy.CanReturn(3899) && !AdaBriefPolicy.CanReturn(3900), "Restoration exceeded its deadline.");
        int readChecks = 0;
        var frame = RunBriefRead(() => new CaptureResult { png = "fake-frame" }, () => readChecks++);
        VerifyBrief(frame.png == "fake-frame" && readChecks >= 2, "The bounded read did not guard both entry and completion.");
        int reads = 0;
        RefuseBrief(() => RunBriefRead(() => { reads++; return new CaptureResult(); }, () => { throw new InvalidOperationException("cancelled"); }), "A cancelled read was started.");
        VerifyBrief(reads == 0, "A cancelled read reached the worker.");
        RefuseBrief(() => RunBriefRead(() => { throw new InvalidOperationException("fake provider refusal"); }, () => {}), "A failed read hid its error.");
        using (var release = new ManualResetEventSlim()) using (var complete = new ManualResetEventSlim()) {
            var deadline = Stopwatch.StartNew();
            try {
                RefuseBrief(() => RunBriefRead(() => {
                    try { release.Wait(); return new CaptureResult(); }
                    finally { complete.Set(); }
                }, () => { if (deadline.ElapsedMilliseconds >= 30) throw new InvalidOperationException("deadline"); }), "A stalled provider held the operation past its deadline.");
                VerifyBrief(deadline.ElapsedMilliseconds < 250, "A stalled read blocked restoration cleanup.");
            } finally { release.Set(); VerifyBrief(complete.Wait(1000), "The fake provider did not finish cleanup."); }
        }

        var key = new[] { KeyInput(0x11, 0), KeyInput(0x41, 0), KeyInput(0x41, KeyUp), KeyInput(0x11, KeyUp) };
        var releases = UnreleasedInputs(key, 2);
        VerifyBrief(releases.Count == 2 && releases[0].value.keyboard.key == 0x41 && releases[1].value.keyboard.key == 0x11, "Partial chord cleanup did not release the main key before modifiers.");
        VerifyBrief(UnreleasedInputs(key, 0).Count == 0 && UnreleasedInputs(key, 4).Count == 0, "Unsent or balanced keys were included in cleanup.");
        VerifyBrief(UnreleasedInputs(key, 3).Count == 1 && UnreleasedInputs(key, 3)[0].value.keyboard.key == 0x11, "A released main key was sent again in cleanup.");
        var unicode = new[] { new Input { type = 1, value = new Union { keyboard = new Keyboard { scan = 0xD83D, flags = 4 } } } };
        releases = UnreleasedInputs(unicode, 1);
        VerifyBrief(releases.Count == 1 && releases[0].value.keyboard.flags == 6 && releases[0].value.keyboard.scan == 0xD83D, "A partial Unicode injection was not released with its original scan code.");
        foreach (uint button in new uint[] { 2, 8, 0x20 }) {
            var mouse = new[] { MouseInput(button), MouseInput(button * 2) };
            releases = UnreleasedInputs(mouse, 1);
            VerifyBrief(releases.Count == 1 && releases[0].value.mouse.flags == button * 2 && UnreleasedInputs(mouse, 2).Count == 0, "A partial mouse press had incorrect cleanup.");
        }
        var drag = new[] { MouseInput(MouseMoveAbsoluteVirtual), MouseInput(2), MouseInput(MouseMoveAbsoluteVirtual), MouseInput(4) };
        releases = UnreleasedInputs(drag, 3);
        VerifyBrief(releases.Count == 1 && releases[0].value.mouse.flags == 4, "Drag cleanup moved the pointer or left its button down.");

        int calls = 0; UIntPtr tag = new UIntPtr(1234567UL);
        bool cleaned = ReleaseSynthesizedInput(key, 2, delegate(Input[] batch) {
            calls++; TagInputs(batch, tag);
            foreach (var input in batch) VerifyBrief(input.type == 1 && (input.value.keyboard.flags & KeyUp) != 0 && input.value.keyboard.extra == tag, "Cleanup emitted an untagged event or new key press.");
            return 1;
        });
        VerifyBrief(cleaned && calls == 2, "A partial cleanup result did not retry only the remaining releases.");
        calls = 0;
        cleaned = ReleaseSynthesizedInput(key, 2, delegate(Input[] batch) { calls++; return 0; });
        VerifyBrief(!cleaned && calls == 2, "Rejected cleanup retried without a bound or claimed success.");
        calls = 0;
        cleaned = ReleaseSynthesizedInput(key, 0, delegate(Input[] batch) { calls++; return 0; });
        VerifyBrief(cleaned && calls == 0, "A pre-send refusal attempted cleanup input.");
        var tagged = new[] { MouseInput(4), KeyInput(0x41, KeyUp), unicode[0] };
        TagInputs(tagged, tag);
        VerifyBrief(tagged[0].value.mouse.extra == tag && tagged[1].value.keyboard.extra == tag && tagged[2].value.keyboard.extra == tag, "Mouse, virtual-key and Unicode events did not share their private tag.");

        ValidateBriefRequest(new Request { action = "type", text = new String('a', 256) });
        RefuseBrief(() => ValidateBriefRequest(new Request { action = "type", text = new String('a', 257) }), "Brief text exceeded 256 units.");
        RefuseBrief(() => ValidateBriefRequest(new Request { action = "observe", target = "window" }), "A missing target identity was accepted.");
        RefuseBrief(() => ValidateBriefRequest(new Request { action = "unknown" }), "An invalid action could reach foreground selection.");
        foreach (string relative in new[] { "marker", "C:marker", "\\marker" })
            RefuseBrief(() => ValidateBriefRequest(new Request { action = "observe", cancelFile = relative }), "A relative cancellation marker was accepted.");
        string marker = Path.Combine(Path.GetTempPath(), "ada-brief-test-" + Guid.NewGuid().ToString("N"));
        try {
            File.WriteAllText(marker, "cancelled");
            RefuseBrief(() => ValidateBriefRequest(new Request { action = "observe", cancelFile = marker }), "Cancellation was not checked before installing hooks/focusing.");
        } finally { File.Delete(marker); }
        VerifyBrief(!SelectionRequiresFocus("passive", true) && SelectionRequiresFocus("interactive", false), "Ordinary selection modes changed.");
        RefuseBrief(() => SelectionRequiresFocus("passive", false), "Passive observation activated a background window.");
        Console.WriteLine("Passed " + briefChecks + " native brief policy, delayed-input, cancellation and fake cleanup checks. No hooks, SendInput, capture or focus activation ran.");
    }
}
