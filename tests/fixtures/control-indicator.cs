using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
internal static class AdaScreen {
 public struct Rect { public int left,top,right,bottom; }
 public class Observation { public Rect bounds; }
}
internal static class IndicatorCheck {
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls,string title);
 [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd,int n);
 [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr hwnd,uint flags);
 [STAThread] static int Main() {
  var area=Screen.PrimaryScreen.Bounds; var before=GetForegroundWindow(); IntPtr window;
  using(var indicator=AdaControlIndicator.Show(new AdaScreen.Observation { bounds=new AdaScreen.Rect {left=area.Left,top=area.Top,right=area.Right,bottom=area.Bottom} })) {
   window=FindWindow(null,"Ada computer use"); Console.WriteLine("window="+window+" visible="+IsWindowVisible(window)+" enabled="+IsWindowEnabled(window)); if(window==IntPtr.Zero || !IsWindowVisible(window) || IsWindowEnabled(window)) throw new Exception("Border must be visible and non-interactive.");
   var flags=GetWindowLong(window,-20); if((flags & 0x08000020)!=0x08000020)throw new Exception("Border must not activate or intercept input.");
   if(GetForegroundWindow()!=before)throw new Exception("Border stole foreground focus.");
   SetWindowDisplayAffinity(window,0); Thread.Sleep(100);
   using(var corner=new Bitmap(160,100)) {
    using(var graphics=Graphics.FromImage(corner))graphics.CopyFromScreen(area.Left,area.Top,0,0,corner.Size);
    for(int y=6;y<corner.Height;y++)for(int x=6;x<corner.Width;x++)corner.SetPixel(x,y,Color.Black);
    corner.Save("artifacts/control-indicator-corner.png");
    var pixel=corner.GetPixel(2,2); Console.WriteLine("Border pixel "+pixel);
    if(pixel.G<=pixel.R+15 || pixel.G<40)throw new Exception("The visible border did not render aqua.");
   }
   SetWindowDisplayAffinity(window,0x11);
   Thread.Sleep(100);
  }
  if(FindWindow(null,"Ada computer use")!=IntPtr.Zero)throw new Exception("Border did not close.");
  Console.WriteLine("Visible click-through monitor border preserved foreground focus and closed after disposal."); return 0;
 }
}
