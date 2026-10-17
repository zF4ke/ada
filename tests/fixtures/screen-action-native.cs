using System;
using System.Diagnostics;
using System.Drawing;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal class ScreenActionNative
{
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    class QuietForm : Form { protected override bool ShowWithoutActivation { get { return true; } } }
    static void Check(bool value, string error) { if (!value) throw new Exception(error); }
    [STAThread] static void Main(string[] args)
    {
        Check((Environment.GetEnvironmentVariable("ADA_CHECK_DESKTOP") ?? "").StartsWith("AdaCheck_"), "Use the private desktop runner.");
        IntPtr foreground = GetForegroundWindow(); Point pointer; GetCursorPos(out pointer);
        Type helper = Assembly.LoadFrom(args[0]).GetType("AdaScreen", true), observation = helper.GetNestedType("Observation");
        MethodInfo guard = helper.GetMethod("CheckPostInputTarget", BindingFlags.Static | BindingFlags.NonPublic);
        Check(guard != null, "The production post-input guard is missing.");
        using (var form = new QuietForm()) {
            form.ClientSize = new Size(200, 60); form.FormBorderStyle = FormBorderStyle.None;
            form.Show(); Application.DoEvents();
            Func<object> current = () => {
                object value = Activator.CreateInstance(observation);
                observation.GetField("window").SetValue(value, form.Handle.ToInt64().ToString());
                observation.GetField("pid").SetValue(value, Process.GetCurrentProcess().Id);
                observation.GetField("processStartedAt").SetValue(value, Process.GetCurrentProcess().StartTime.ToUniversalTime().ToString("o"));
                return value;
            };
            object expected = current(); int frames = 0, refusals = 0;
            for (int count = 0; count <= 4; count++) {
                form.BackColor = Color.FromArgb(count * 40, 20, 30); form.Refresh(); Application.DoEvents();
                guard.Invoke(null, new object[] { expected, current() });
                using (var bitmap = new Bitmap(200, 60)) { form.DrawToBitmap(bitmap, new Rectangle(0, 0, 200, 60)); Check(bitmap.GetPixel(20, 20).R == count * 40, "Owned native frame did not show its state change."); frames++; }
            }
            foreach (string field in new[] { "window", "pid", "processStartedAt" }) {
                object changed = current(); observation.GetField(field).SetValue(changed, field == "pid" ? (object)0 : "changed");
                try { guard.Invoke(null, new object[] { expected, changed }); throw new Exception("Changed " + field + " was accepted."); }
                catch (TargetInvocationException) { refusals++; }
            }
            Point after; GetCursorPos(out after); Check(after == pointer && GetForegroundWindow() == foreground, "Native fixture changed owner input or focus.");
            Console.WriteLine("Native owned-window fixture verified " + frames + " rendered states and " + refusals + " production identity refusals without SendInput, desktop switching or focus changes.");
        }
    }
}
