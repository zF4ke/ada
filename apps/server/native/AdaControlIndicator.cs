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
        static readonly Color Accent = Color.FromArgb(182, 224, 218);
        string phase;
        Point? point;
        readonly System.Windows.Forms.Timer markerExpiry = new System.Windows.Forms.Timer { Interval = 900 };
        Rectangle badge;
        float scale = 1;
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
            BackColor = Color.Magenta; TransparencyKey = BackColor; Opacity = .99; DoubleBuffered = true;
            Bounds = marker == null ? Screen.FromRectangle(target).Bounds : Screen.FromPoint(new Point(marker.x, marker.y)).Bounds; phase = state;
            if (marker != null) point = new Point(marker.x, marker.y);
            markerExpiry.Tick += (sender, args) => { markerExpiry.Stop(); point = null; UpdateRegion(); Invalidate(); };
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
            UpdateRegion(); Refresh();
        }
        void UpdateRegion()
        {
            int edge = Math.Max(3, (int)(6 * scale));
            var next = new Region(); next.MakeEmpty();
            if (phase != "waiting") {
                next.Union(new Rectangle(0, 0, Width, Height));
                next.Exclude(new Rectangle(edge, edge, Math.Max(0, Width - edge * 2), Math.Max(0, Height - edge * 2)));
            }
            int width = Math.Min(Width - 24, (int)(160 * scale)), height = (int)(32 * scale);
            badge = new Rectangle(Math.Max(12, (Width - width) / 2), Math.Min(12, Math.Max(0, Height - height)), width, height);
            next.Union(badge);
            if (point.HasValue) { var p = LocalPoint(); next.Union(new Rectangle(p.X - (int)(18 * scale), p.Y - (int)(18 * scale), (int)(82 * scale), (int)(65 * scale))); }
            var previous = Region; Region = next; if (previous != null) previous.Dispose();
        }
        Point LocalPoint() { return new Point(point.Value.X - Left, point.Value.Y - Top); }
        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e); var g = e.Graphics;
            if (phase != "waiting") for (int inset = 0; inset < (int)(6 * scale); inset++)
                using (var pen = new Pen(Color.FromArgb(Math.Max(25, Accent.R - inset * 18), Math.Max(40, Accent.G - inset * 21), Math.Max(40, Accent.B - inset * 20))))
                    g.DrawRectangle(pen, inset, inset, Width - inset * 2 - 1, Height - inset * 2 - 1);
            using (var fill = new SolidBrush(Color.FromArgb(10, 10, 10))) g.FillRectangle(fill, badge);
            using (var pen = new Pen(phase == "waiting" ? Color.FromArgb(80, 80, 80) : Accent)) g.DrawRectangle(pen, badge.X, badge.Y, badge.Width - 1, badge.Height - 1);
            string label = phase == "acting" ? "Ada controlling" : phase == "waiting" ? "Ada waiting" : phase == "viewing" ? "Ada viewing" : "Ada thinking";
            using (var font = new Font("Segoe UI", 13 * scale, FontStyle.Regular, GraphicsUnit.Pixel))
                TextRenderer.DrawText(g, label, font, badge, Color.FromArgb(245, 245, 245), TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
            if (point.HasValue) {
                var p = LocalPoint(); g.SmoothingMode = SmoothingMode.None;
                using (var halo = new Pen(Accent, 2 * scale)) g.DrawEllipse(halo, p.X - 12 * scale, p.Y - 12 * scale, 24 * scale, 24 * scale);
                var arrow = new[] { new PointF(p.X, p.Y), new PointF(p.X + 2 * scale, p.Y + 22 * scale), new PointF(p.X + 8 * scale, p.Y + 16 * scale), new PointF(p.X + 16 * scale, p.Y + 15 * scale) };
                using (var fill = new SolidBrush(Accent)) g.FillPolygon(fill, arrow);
                using (var outline = new Pen(Color.Black, 2 * scale)) g.DrawPolygon(outline, arrow);
                using (var font = new Font("Segoe UI", 13 * scale, FontStyle.Regular, GraphicsUnit.Pixel))
                    TextRenderer.DrawText(g, "Ada", font, new Point(p.X + (int)(22 * scale), p.Y + (int)(18 * scale)), Accent, Color.FromArgb(10, 10, 10));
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
                    border = view; view.Shown += (sender, args) => { view.Refresh(); ready.Set(); };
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
