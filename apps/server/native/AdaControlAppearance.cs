using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Drawing.Text;

internal static class AdaControlAppearance
{
    // Native equivalents of Ada's surface, text and action tokens.
    static readonly Color Accent = Color.FromArgb(182, 224, 218);
    static readonly Color Surface = Color.FromArgb(10, 10, 10);
    static readonly string Typeface = ChooseTypeface();
    static string ChooseTypeface()
    {
        // Match --font-ui in the renderer, including its fallback order.
        foreach (var name in new[] { "Segoe UI Variable", "Segoe UI" })
            try { using (var family = new FontFamily(name)) return family.Name; } catch (ArgumentException) { }
        return FontFamily.GenericSansSerif.Name;
    }
    public static Font StatusFont(float scale)
    {
        // Segoe's semibold face matches the renderer's 600-weight labels.
        try { using (var family = new FontFamily(Typeface + " Semibold")) return new Font(family, 13 * scale, FontStyle.Regular, GraphicsUnit.Pixel); }
        catch (ArgumentException) { return new Font(Typeface, 13 * scale, FontStyle.Bold, GraphicsUnit.Pixel); }
    }
    public static string Label(string phase) { return phase == "acting" ? "Controlling" : phase == "waiting" ? "Waiting" : phase == "viewing" ? "Viewing" : "Thinking"; }
    public static Rectangle BadgeBounds(Size size, float scale, string phase)
    {
        float textWidth;
        using (var bitmap = new Bitmap(1, 1)) using (var graphics = Graphics.FromImage(bitmap)) using (var font = StatusFont(scale))
            textWidth = graphics.MeasureString(Label(phase), font, PointF.Empty, StringFormat.GenericTypographic).Width;
        int width = Math.Min(size.Width - 24, (int)Math.Ceiling(Math.Max(120 * scale, textWidth + 54 * scale)));
        return new Rectangle(Math.Max(12, (size.Width - width) / 2), (int)(18 * scale), width, (int)(36 * scale));
    }
    static GraphicsPath Round(RectangleF rectangle, float radius)
    {
        var path = new GraphicsPath(); float diameter = radius * 2;
        path.AddArc(rectangle.Left, rectangle.Top, diameter, diameter, 180, 90);
        path.AddArc(rectangle.Right - diameter, rectangle.Top, diameter, diameter, 270, 90);
        path.AddArc(rectangle.Right - diameter, rectangle.Bottom - diameter, diameter, diameter, 0, 90);
        path.AddArc(rectangle.Left, rectangle.Bottom - diameter, diameter, diameter, 90, 90); path.CloseFigure(); return path;
    }
    public static Bitmap Render(Size size, float scale, string phase, Point? target, bool effects, bool highContrast)
    {
        var bitmap = new Bitmap(size.Width, size.Height, PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(bitmap)) {
            g.Clear(Color.Transparent); g.SmoothingMode = SmoothingMode.AntiAlias; g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            var accent = highContrast ? SystemColors.Highlight : Accent;
            if (phase != "waiting") {
                int edge = Math.Max(3, (int)(14 * scale));
                for (int inset = edge - 1; inset >= 0; inset--) {
                    double falloff = Math.Pow(1.0 - (double)inset / edge, 2.4);
                    int alpha = effects && !highContrast ? (int)(155 * falloff) : inset < 3 * scale ? 255 : 0;
                    using (var pen = new Pen(Color.FromArgb(alpha, accent)))
                        g.DrawRectangle(pen, inset, inset, size.Width - inset * 2 - 1, size.Height - inset * 2 - 1);
                }
            }
            var badge = BadgeBounds(size, scale, phase); bool waiting = phase == "waiting";
            using (var shape = Round(badge, badge.Height / 2f)) {
                if (effects && !highContrast) {
                    for (int radius = 10; radius >= 1; radius--) using (var halo = new Pen(Color.FromArgb(waiting ? 1 : 2, accent), radius * 2 * scale)) g.DrawPath(halo, shape);
                }
                var top = highContrast ? SystemColors.Window : Color.FromArgb(effects ? 238 : 255, waiting ? 19 : 22, waiting ? 23 : 37, waiting ? 23 : 35);
                var bottom = highContrast ? SystemColors.Window : Color.FromArgb(effects ? 242 : 255, Surface);
                using (var fill = new LinearGradientBrush(badge, top, bottom, 90f)) g.FillPath(fill, shape);
                using (var edge = new LinearGradientBrush(badge, Color.FromArgb(highContrast ? 255 : waiting ? 34 : 95, accent), Color.FromArgb(highContrast ? 255 : 20, accent), 90f))
                using (var pen = new Pen(edge, scale)) g.DrawPath(pen, shape);
            }
            var text = highContrast ? SystemColors.WindowText : waiting ? Color.FromArgb(172, 190, 185) : Color.FromArgb(219, 239, 232);
            using (var font = StatusFont(scale)) using (var brush = new SolidBrush(text)) using (var format = new StringFormat(StringFormat.GenericTypographic))
            using (var letters = new GraphicsPath()) {
                letters.AddString(Label(phase), font.FontFamily, (int)font.Style, font.Size, PointF.Empty, format);
                var ink = letters.GetBounds();
                float groupLeft = badge.X + (badge.Width - ink.Width - 22 * scale) / 2;
                DrawMark(g, new RectangleF(groupLeft, badge.Y + (badge.Height - 14 * scale) / 2, 14 * scale, 14 * scale), accent, waiting ? 160 : 255);
                using (var placement = new Matrix()) {
                    placement.Translate(groupLeft + 22 * scale - ink.X, badge.Y + (badge.Height - ink.Height) / 2 - ink.Y + scale);
                    letters.Transform(placement); g.FillPath(brush, letters);
                }
            }
            if (target.HasValue) DrawTarget(g, target.Value, scale, accent, effects && !highContrast);
        }
        return bitmap;
    }
    static void DrawMark(Graphics g, RectangleF box, Color color, int alpha)
    {
        using (var mark = new GraphicsPath()) {
            // The same path as apps/desktop/assets/ada.svg.
            mark.AddBezier(368, 154, 333, 181, 310, 251, 283, 303); mark.AddBezier(283, 303, 261, 345, 236, 361, 207, 353);
            mark.AddBezier(207, 353, 163, 342, 138, 310, 144, 264); mark.AddBezier(144, 264, 150, 214, 183, 172, 226, 171);
            mark.AddBezier(226, 171, 280, 170, 298, 229, 318, 283); mark.AddBezier(318, 283, 335, 331, 356, 355, 385, 343);
            using (var pen = new Pen(Color.FromArgb(alpha, color), 40)) {
                pen.StartCap = pen.EndCap = LineCap.Round; pen.LineJoin = LineJoin.Round;
                using (var outline = (GraphicsPath)mark.Clone()) {
                    outline.Widen(pen);
                    var bounds = outline.GetBounds(); float fit = Math.Min(box.Width / bounds.Width, box.Height / bounds.Height);
                    var saved = g.Save();
                    g.TranslateTransform(box.X + box.Width / 2, box.Y + box.Height / 2); g.ScaleTransform(fit, fit);
                    g.TranslateTransform(-bounds.X - bounds.Width / 2, -bounds.Y - bounds.Height / 2);
                    g.DrawPath(pen, mark); g.Restore(saved);
                }
            }
        }
    }
    static void DrawTarget(Graphics g, Point p, float scale, Color accent, bool effects)
    {
        if (effects) using (var halo = new Pen(Color.FromArgb(28, accent), 7 * scale)) g.DrawEllipse(halo, p.X - 12 * scale, p.Y - 12 * scale, 24 * scale, 24 * scale);
        using (var ring = new Pen(Color.FromArgb(170, accent), 1.5f * scale)) g.DrawEllipse(ring, p.X - 12 * scale, p.Y - 12 * scale, 24 * scale, 24 * scale);
        var arrow = new[] { new PointF(p.X, p.Y), new PointF(p.X + 2 * scale, p.Y + 22 * scale), new PointF(p.X + 8 * scale, p.Y + 16 * scale), new PointF(p.X + 16 * scale, p.Y + 15 * scale) };
        using (var fill = new SolidBrush(accent)) g.FillPolygon(fill, arrow);
        using (var outline = new Pen(Color.FromArgb(230, Surface), 1.5f * scale)) { outline.LineJoin = LineJoin.Round; g.DrawPolygon(outline, arrow); }
        var label = new RectangleF(p.X + 20 * scale, p.Y + 16 * scale, 34 * scale, 22 * scale);
        using (var shape = Round(label, 11 * scale)) using (var fill = new SolidBrush(Color.FromArgb(235, Surface))) g.FillPath(fill, shape);
        using (var font = new Font(Typeface, 11 * scale, FontStyle.Regular, GraphicsUnit.Pixel)) using (var fill = new SolidBrush(accent)) using (var format = new StringFormat(StringFormat.GenericTypographic)) {
            format.Alignment = StringAlignment.Center; format.LineAlignment = StringAlignment.Center;
            g.DrawString("Ada", font, fill, label, format);
        }
    }
}
