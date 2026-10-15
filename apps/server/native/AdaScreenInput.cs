using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

internal static partial class AdaScreen
{
    const int MaximumWheelSteps = 20, WheelDelta = 120, DragSegments = 24, MaximumTextLength = 1000;
    const uint MouseMoveAbsoluteVirtual = 0xC001, KeyUp = 2, AncestorRoot = 2, AncestorRootOwner = 3;
    [StructLayout(LayoutKind.Sequential)] struct Mouse { public int x, y; public uint data, flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct Keyboard { public ushort key, scan; public uint flags, time; public UIntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct Union { [FieldOffset(0)] public Mouse mouse; [FieldOffset(0)] public Keyboard keyboard; }
    [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public Union value; }
    [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint count, Input[] inputs, int size);
    static Input KeyInput(ushort key, uint flags) { return new Input { type=1, value = new Union { keyboard = new Keyboard { key=key, flags=flags } } }; }
    static Input MouseInput(uint flags, uint data = 0) { return new Input { value = new Union { mouse = new Mouse { flags=flags, data=data } } }; }
    static void Send(Input[] inputs) { if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(Input))) != inputs.Length) throw new InvalidOperationException("Windows did not accept all input events."); }
    static bool IsObservedPointerTarget(IntPtr root, IntPtr ownerRoot, uint processId, Observation observation)
    {
        string observed = observation.window;
        return processId == observation.pid && (root.ToInt64().ToString() == observed || ownerRoot.ToInt64().ToString() == observed);
    }
    static Input PointerMove(Observation observation, int imageX, int imageY)
    {
        Rect r = observation.bounds;
        if (imageX < 0 || imageY < 0 || imageX >= r.right-r.left || imageY >= r.bottom-r.top) throw new InvalidOperationException("The point lies outside the captured window.");
        Point point = new Point { x = r.left+imageX, y = r.top+imageY };
        IntPtr root = GetAncestor(WindowFromPoint(point), AncestorRoot); uint processId;
        GetWindowThreadProcessId(root, out processId);
        if (!IsObservedPointerTarget(root, GetAncestor(root, AncestorRootOwner), processId, observation)) throw new InvalidOperationException("Another window covers that point. Only this window and its same-process owned popups inside the capture are available.");
        int x = (int)Math.Round((point.x-GetSystemMetrics(76))*65535.0/(GetSystemMetrics(78)-1));
        int y = (int)Math.Round((point.y-GetSystemMetrics(77))*65535.0/(GetSystemMetrics(79)-1));
        return new Input { value = new Union { mouse = new Mouse { x=x, y=y, flags=MouseMoveAbsoluteVirtual } } };
    }
    static uint ButtonFlag(string name, bool release)
    {
        uint down = name == null || name == "left" ? 2u : name == "right" ? 8u : name == "middle" ? 0x20u : 0;
        if (down == 0) throw new InvalidOperationException("Choose the left, right or middle mouse button.");
        return release ? down*2 : down;
    }
    static void SendBatch(Request request, List<Input> actions, List<Input> releases, ref bool dispatched)
    {
        List<Input> batch = Modifiers(request.modifiers, false); batch.AddRange(actions); batch.AddRange(Modifiers(request.modifiers, true));
        Check(request.observation); dispatched = true;
        try { Send(batch.ToArray()); }
        catch {
            // Release every key/button this batch could have pressed after a partial SendInput result.
            releases.AddRange(Modifiers(request.modifiers, true));
            if (releases.Count > 0) SendInput((uint)releases.Count, releases.ToArray(), Marshal.SizeOf(typeof(Input)));
            throw;
        }
    }
    static void PerformInput(Request request, ref bool dispatched)
    {
        List<Input> actions = new List<Input>(), releases = new List<Input>();
        if (request.action == "type") {
            if (request.modifiers != null && request.modifiers.Length > 0) throw new InvalidOperationException("Literal text cannot include held modifiers. Use key for shortcuts.");
            if (request.text == null || request.text.Length > MaximumTextLength) throw new InvalidOperationException("Type at most 1000 UTF-16 units per action.");
            foreach (char character in request.text) {
                Check(request.observation, true); dispatched = true;
                Send(new[] { new Input { type=1, value = new Union { keyboard = new Keyboard { scan=character, flags=4 } } }, new Input { type=1, value = new Union { keyboard = new Keyboard { scan=character, flags=6 } } } });
            }
            return;
        }
        if (request.action == "key") {
            ushort key = KeyCode(request.key); uint flags = KeyFlags(request.key, key);
            actions.Add(KeyInput(key, flags)); actions.Add(KeyInput(key, flags|KeyUp)); releases.Add(KeyInput(key, flags|KeyUp));
        } else if (request.action == "click" || request.action == "move" || request.action == "drag" || request.action == "scroll") {
            actions.Add(PointerMove(request.observation, request.x, request.y));
            if (request.action == "click") {
                int count = request.clickCount ?? 1; if (count < 1 || count > 2) throw new InvalidOperationException("Click once or twice.");
                uint down = ButtonFlag(request.button, false), up = ButtonFlag(request.button, true); releases.Add(MouseInput(up));
                for (int i=0; i<count; i++) { actions.Add(MouseInput(down)); actions.Add(MouseInput(up)); }
            } else if (request.action == "drag") {
                uint up = ButtonFlag(request.button, true); releases.Add(MouseInput(up)); actions.Add(MouseInput(ButtonFlag(request.button, false)));
                for (int i=1; i<=DragSegments; i++) actions.Add(PointerMove(request.observation,
                    (int)Math.Round(request.x+(request.toX-request.x)*(double)i/DragSegments), (int)Math.Round(request.y+(request.toY-request.y)*(double)i/DragSegments)));
                actions.Add(MouseInput(up));
            } else if (request.action == "scroll") {
                if (Math.Abs((long)request.deltaX) > MaximumWheelSteps || Math.Abs((long)request.deltaY) > MaximumWheelSteps || request.deltaX == 0 && request.deltaY == 0) throw new InvalidOperationException("Supply nonzero wheel steps, at most 20 per axis.");
                if (request.deltaY != 0) actions.Add(MouseInput(0x0800, unchecked((uint)(-request.deltaY*WheelDelta))));
                if (request.deltaX != 0) actions.Add(MouseInput(0x1000, unchecked((uint)(request.deltaX*WheelDelta))));
            }
        } else throw new InvalidOperationException("Unknown screen action.");
        SendBatch(request, actions, releases, ref dispatched);
    }
}
