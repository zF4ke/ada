using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Threading;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;

internal sealed class AdaControlIndicator : IDisposable
{
    public class Marker { public int x, y; }
    public class Command { public string id, phase; public AdaScreen.Rect bounds; public Marker point; }
    sealed class Border : Form
    {
        string phase;
        Point? point;
        readonly System.Windows.Forms.Timer markerExpiry = new System.Windows.Forms.Timer { Interval = 900 };
        Rectangle badge;
        float scale = 1;
        [StructLayout(LayoutKind.Sequential)] struct Position { public int x, y; }
        [StructLayout(LayoutKind.Sequential)] struct PixelSize { public int width, height; }
        [StructLayout(LayoutKind.Sequential, Pack = 1)] struct Blend { public byte operation, flags, opacity, format; }
        [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr window);
        [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr window, IntPtr dc);
        [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
        [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
        [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr value);
        [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr value);
        [DllImport("user32.dll", SetLastError = true)] static extern bool UpdateLayeredWindow(IntPtr window, IntPtr screen, ref Position destination, ref PixelSize size, IntPtr source, ref Position origin, uint key, ref Blend blend, uint flags);
        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams { get { var value = base.CreateParams; value.ExStyle |= 0x08000000 | 0x80 | 0x20 | 0x80000; return value; } }
        [DllImport("user32.dll", SetLastError = true)] static extern bool SetWindowDisplayAffinity(IntPtr window, uint affinity);
        [DllImport("user32.dll")] static extern bool EnableWindow(IntPtr window, bool enabled);
        [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int width, int height, uint flags);
        [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr window);
        public Border(Rectangle target, string state, Marker marker)
        {
            StartPosition = FormStartPosition.Manual; FormBorderStyle = FormBorderStyle.None;
            Text = "Ada computer use"; ShowInTaskbar = false; TopMost = true; Enabled = false;
            DoubleBuffered = true;
            Bounds = marker == null ? Screen.FromRectangle(target).Bounds : Screen.FromPoint(new Point(marker.x, marker.y)).Bounds; phase = state;
            if (marker != null) point = new Point(marker.x, marker.y);
            markerExpiry.Tick += (sender, args) => { markerExpiry.Stop(); point = null; UpdateRegion(); Present(); };
        }
        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e); EnableWindow(Handle, false);
            if (!SetWindowDisplayAffinity(Handle, 0x11)) throw new InvalidOperationException("Computer-use feedback could not be excluded from capture.");
            scale = Math.Max(1, GetDpiForWindow(Handle) / 96f); UpdateRegion();
            if (point.HasValue) markerExpiry.Start();
        }
        public void Update(Rectangle target, string state, Marker marker)
        {
            var location = marker != null ? new Point(marker.x, marker.y) : point;
            var area = location.HasValue ? Screen.FromPoint(location.Value).Bounds : Screen.FromRectangle(target).Bounds;
            SetWindowPos(Handle, new IntPtr(-1), area.Left, area.Top, area.Width, area.Height, 0x10);
            scale = Math.Max(1, GetDpiForWindow(Handle) / 96f); phase = state;
            if (marker != null) { point = new Point(marker.x, marker.y); markerExpiry.Stop(); markerExpiry.Start(); }
            if (state == "waiting") { point = null; markerExpiry.Stop(); }
            AccessibleName = "Ada " + AdaControlAppearance.Label(state).ToLowerInvariant();
            UpdateRegion(); Present();
        }
        void UpdateRegion()
        {
            int edge = Math.Max(3, (int)(14 * scale));
            var next = new Region(); next.MakeEmpty();
            if (phase != "waiting") {
                next.Union(new Rectangle(0, 0, Width, Height));
                next.Exclude(new Rectangle(edge, edge, Math.Max(0, Width - edge * 2), Math.Max(0, Height - edge * 2)));
            }
            badge = AdaControlAppearance.BadgeBounds(ClientSize, scale, phase);
            var glow = badge; glow.Inflate((int)(12 * scale), (int)(12 * scale)); next.Union(glow);
            if (point.HasValue) { var p = LocalPoint(); next.Union(new Rectangle(p.X - (int)(20 * scale), p.Y - (int)(20 * scale), (int)(100 * scale), (int)(80 * scale))); }
            var previous = Region; Region = next; if (previous != null) previous.Dispose();
        }
        Point LocalPoint() { return new Point(point.Value.X - Left, point.Value.Y - Top); }
        static bool EffectsEnabled()
        {
            try { return !Object.Equals(Microsoft.Win32.Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", "EnableTransparency", 1), 0); }
            catch (System.Security.SecurityException) { return false; }
        }
        Bitmap Render() { return AdaControlAppearance.Render(ClientSize, scale, phase, point.HasValue ? (Point?)LocalPoint() : null, EffectsEnabled(), SystemInformation.HighContrast); }
        protected override void OnPaintBackground(PaintEventArgs e) { }
        protected override void OnPaint(PaintEventArgs e) { using (var frame = Render()) e.Graphics.DrawImageUnscaled(frame, 0, 0); }
        public void Present()
        {
            using (var frame = Render()) {
                IntPtr screen = GetDC(IntPtr.Zero), memory = CreateCompatibleDC(screen), bitmap = IntPtr.Zero, previous = IntPtr.Zero;
                try {
                    bitmap = frame.GetHbitmap(Color.FromArgb(0)); previous = SelectObject(memory, bitmap);
                    var position = new Position { x = Left, y = Top }; var origin = new Position();
                    var size = new PixelSize { width = Width, height = Height }; var blend = new Blend { opacity = 255, format = 1 };
                    if (!UpdateLayeredWindow(Handle, screen, ref position, ref size, memory, ref origin, 0, ref blend, 2)) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "The computer-use feedback could not render.");
                } finally {
                    if (previous != IntPtr.Zero) SelectObject(memory, previous);
                    if (bitmap != IntPtr.Zero) DeleteObject(bitmap);
                    if (memory != IntPtr.Zero) DeleteDC(memory);
                    if (screen != IntPtr.Zero) ReleaseDC(IntPtr.Zero, screen);
                }
            }
        }
        protected override void Dispose(bool disposing) { if (disposing) markerExpiry.Dispose(); base.Dispose(disposing); }
    }
    readonly Thread thread;
    readonly ManualResetEventSlim ready = new ManualResetEventSlim();
    Border border;
    Exception failure;
    AdaControlIndicator(Rectangle target, string phase, Marker point)
    {
        thread = new Thread(() => {
            try {
                using (var view = new Border(target, phase, point)) {
                    border = view; view.Shown += (sender, args) => { view.Present(); ready.Set(); };
                    Application.Run(view);
                }
            } catch (Exception error) { failure = error; }
            finally { ready.Set(); }
        });
        thread.IsBackground = true; thread.SetApartmentState(ApartmentState.STA); thread.Start();
        if (!ready.Wait(2000) || failure != null || border == null || border.IsDisposed) { Dispose(); throw new InvalidOperationException("The computer-use indicator could not start.", failure); }
    }
    static Rectangle Target(AdaScreen.Rect bounds) { return new Rectangle(bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top); }
    public static AdaControlIndicator Show(AdaScreen.Observation observation) { return new AdaControlIndicator(Target(observation.bounds), "acting", null); }
    public static AdaControlIndicator Show(Command command) { return new AdaControlIndicator(Target(command.bounds), command.phase, command.point); }
    public void Update(Command command) { border.Invoke(new Action(() => border.Update(Target(command.bounds), command.phase, command.point))); }
    public static int RunSession()
    {
        var json = new JavaScriptSerializer { MaxJsonLength = 4096 };
        AdaControlIndicator indicator = null;
        try {
            string line;
            while ((line = Console.ReadLine()) != null) {
                var command = json.Deserialize<Command>(line);
                if (command == null || String.IsNullOrEmpty(command.id) || command.id.Length > 64 ||
                    (command.phase != "thinking" && command.phase != "acting" && command.phase != "viewing" && command.phase != "waiting") ||
                    command.bounds.right <= command.bounds.left || command.bounds.bottom <= command.bounds.top) throw new InvalidOperationException("Invalid computer-use feedback.");
                if (indicator == null) indicator = Show(command);
                else indicator.Update(command);
                Console.WriteLine(json.Serialize(new { id = command.id, visible = true })); Console.Out.Flush();
            }
            return 0;
        } catch (Exception error) { Console.WriteLine(json.Serialize(new { error = error.Message })); return 1; }
        finally { if (indicator != null) indicator.Dispose(); }
    }
    public void Dispose()
    {
        var view = border;
        if (view != null && !view.IsDisposed && view.IsHandleCreated) {
            try { view.BeginInvoke(new Action(() => view.Close())); } catch (InvalidOperationException) { }
        }
        if (thread != Thread.CurrentThread) thread.Join(2000);
    }
}
