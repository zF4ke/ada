using System;
using System.Drawing;
using System.Threading;
using System.Windows.Forms;
using System.Runtime.InteropServices;
using System.Diagnostics;

internal sealed class AdaControlIndicator : IDisposable
{
    sealed class Border : Form
    {
        protected override bool ShowWithoutActivation { get { return true; } }
        protected override CreateParams CreateParams { get { var value = base.CreateParams; value.ExStyle |= 0x08000000 | 0x80 | 0x20; return value; } }
        [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr window, uint affinity);
        [DllImport("user32.dll")] static extern bool EnableWindow(IntPtr window, bool enabled);
        public void MakeNonInteractive() { EnableWindow(Handle, false); }
        public Border(Rectangle bounds)
        {
            Bounds = bounds; StartPosition = FormStartPosition.Manual; FormBorderStyle = FormBorderStyle.None;
            Text = "Ada computer use"; ShowInTaskbar = false; TopMost = true; Enabled = false; BackColor = Color.FromArgb(155, 216, 206); Opacity = .8;
            var region = new Region(new Rectangle(0, 0, bounds.Width, bounds.Height));
            region.Exclude(new Rectangle(6, 6, bounds.Width - 12, bounds.Height - 12)); Region = region;
        }
        protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); SetWindowDisplayAffinity(Handle, 0x11); }
        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            for (int inset = 0; inset < 6; inset++) using (var pen = new Pen(Color.FromArgb(155 - inset * 18, 216 - inset * 21, 206 - inset * 20)))
                e.Graphics.DrawRectangle(pen, inset, inset, Width - inset * 2 - 1, Height - inset * 2 - 1);
        }
    }
    readonly Thread thread;
    readonly ManualResetEventSlim ready = new ManualResetEventSlim();
    readonly Stopwatch visible = new Stopwatch();
    Border border;
    Exception failure;
    AdaControlIndicator(Rectangle target)
    {
        thread = new Thread(() => {
            try {
                using (var view = new Border(Screen.FromRectangle(target).Bounds)) {
                    border = view; view.Shown += (sender, args) => { view.MakeNonInteractive(); view.Refresh(); visible.Start(); ready.Set(); };
                    Application.Run(view);
                }
            } catch (Exception error) { failure = error; }
            finally { ready.Set(); }
        });
        thread.IsBackground = true; thread.SetApartmentState(ApartmentState.STA); thread.Start();
        if (!ready.Wait(2000) || failure != null) { Dispose(); throw new InvalidOperationException("The computer-use indicator could not start.", failure); }
    }
    public static AdaControlIndicator Show(AdaScreen.Observation observation)
    {
        var bounds = observation.bounds;
        return new AdaControlIndicator(new Rectangle(bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top));
    }
    public void Dispose()
    {
        var view = border;
        if (view != null && !view.IsDisposed && view.IsHandleCreated) {
            // Keep a brief key or click visible for several display frames.
            int remaining = 120 - (int)visible.ElapsedMilliseconds;
            if (remaining > 0) Thread.Sleep(remaining);
            try { view.BeginInvoke(new Action(() => view.Close())); } catch (InvalidOperationException) { }
        }
        if (thread != Thread.CurrentThread) thread.Join(2000);
    }
}
