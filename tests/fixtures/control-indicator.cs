using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using System.Reflection;
using System.Web.Script.Serialization;
internal static class AdaScreen {
 public struct Rect { public int left,top,right,bottom; }
 public class Observation { public Rect bounds; }
}
internal static class IndicatorCheck {
 static void CheckInkAlignment(float scale,string phase) {
  var size=new Size(640,180); var badge=AdaControlAppearance.BadgeBounds(size,scale,phase);
  using(var frame=AdaControlAppearance.Render(size,scale,phase,null,false,false)) {
   int markTop=frame.Height,markBottom=0,textTop=frame.Height,textBottom=0; bool started=false,text=false;
   for(int x=badge.Left+(int)(8*scale);x<badge.Right-(int)(8*scale);x++) {
    bool column=false;
    for(int y=badge.Top+(int)(6*scale);y<badge.Bottom-(int)(6*scale);y++) {
     var pixel=frame.GetPixel(x,y); if(pixel.R<=100||pixel.G<=140)continue;
     column=true;
     if(text){textTop=Math.Min(textTop,y);textBottom=Math.Max(textBottom,y);}
     else {markTop=Math.Min(markTop,y);markBottom=Math.Max(markBottom,y);}
    }
    if(column)started=true; else if(started)text=true;
   }
   if(markTop>markBottom||textTop>textBottom)throw new Exception("Status mark or text did not render.");
   double markCenter=(markTop+markBottom)/2.0,textCenter=(textTop+textBottom)/2.0;
   if(Math.Abs(markCenter+scale-textCenter)>1)throw new Exception("Visible status text lost its intended optical offset from the mark.");
   Console.WriteLine("Visible ink alignment: "+phase+" at "+scale+"x; mark="+markCenter+" text="+textCenter+" intendedOffset="+scale);
  }
 }
 static void RenderTo(Form view,Bitmap destination) {
  using(var frame=(Bitmap)view.GetType().GetMethod("Render",BindingFlags.NonPublic|BindingFlags.Instance).Invoke(view,null))
  using(var graphics=Graphics.FromImage(destination)) { graphics.CompositingMode=System.Drawing.Drawing2D.CompositingMode.SourceCopy; graphics.DrawImageUnscaled(frame,0,0); }
 }
 [StructLayout(LayoutKind.Sequential)] struct Point { public int x,y; }
 [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern IntPtr FindWindow(string cls,string title);
 [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd,int n);
 [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
 [DllImport("user32.dll")] static extern bool SetWindowDisplayAffinity(IntPtr hwnd,uint flags);
 [DllImport("user32.dll")] static extern bool GetWindowDisplayAffinity(IntPtr hwnd,out uint flags);
 [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
 [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd,out uint pid);
 [DllImport("user32.dll")] static extern int GetWindowRgn(IntPtr hwnd,IntPtr region);
 [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int left,int top,int right,int bottom);
 [DllImport("gdi32.dll")] static extern bool PtInRegion(IntPtr region,int x,int y);
 [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr value);
 [STAThread] static int Main(string[] arguments) {
  if(arguments.Length==1 && arguments[0]=="--probe") {
   var hwnd=FindWindow(null,"Ada computer use"); uint affinity=0,pid=0; Point pointer; GetCursorPos(out pointer);
   GetWindowDisplayAffinity(hwnd,out affinity); GetWindowThreadProcessId(hwnd,out pid);
   var region=CreateRectRgn(0,0,0,0); GetWindowRgn(hwnd,region); bool border=PtInRegion(region,2,2); DeleteObject(region);
   Console.WriteLine(new JavaScriptSerializer().Serialize(new {window=hwnd.ToInt64().ToString(),pid,visible=IsWindowVisible(hwnd),enabled=IsWindowEnabled(hwnd),flags=GetWindowLong(hwnd,-20),affinity,foreground=GetForegroundWindow().ToInt64().ToString(),pointer,intercepts=hwnd!=IntPtr.Zero && WindowFromPoint(new Point {x=120,y=120})==hwnd,border})); return 0;
  }
  var area=Screen.PrimaryScreen.Bounds; var before=GetForegroundWindow(); IntPtr window;
  using(var indicator=AdaControlIndicator.Show(new AdaScreen.Observation { bounds=new AdaScreen.Rect {left=area.Left,top=area.Top,right=area.Right,bottom=area.Bottom} })) {
   window=FindWindow(null,"Ada computer use"); Console.WriteLine("window="+window+" visible="+IsWindowVisible(window)+" enabled="+IsWindowEnabled(window)); if(window==IntPtr.Zero || !IsWindowVisible(window) || IsWindowEnabled(window)) throw new Exception("Border must be visible and non-interactive.");
   var flags=GetWindowLong(window,-20); if((flags & 0x08000020)!=0x08000020)throw new Exception("Border must not activate or intercept input.");
   if(GetForegroundWindow()!=before)throw new Exception("Border stole foreground focus.");
   var view = (Form)typeof(AdaControlIndicator).GetField("border",BindingFlags.NonPublic|BindingFlags.Instance).GetValue(indicator);
   Thread.Sleep(350);
   if(!IsWindowVisible(window))throw new Exception("The glow disappeared between actions.");
   using(var corner=new Bitmap(160,100)) {
    view.Invoke(new Action(()=>RenderTo(view,corner)));
    for(int y=14;y<corner.Height;y++)for(int x=14;x<corner.Width;x++)corner.SetPixel(x,y,Color.Black);
    corner.Save("artifacts/control-indicator-corner.png");
    var pixel=corner.GetPixel(2,2); Console.WriteLine("Border pixel "+pixel);
    if(pixel.G<=pixel.R+15 || pixel.G<40)throw new Exception("The visible border did not render aqua.");
   }
   indicator.Update(new AdaControlIndicator.Command {phase="acting",bounds=new AdaScreen.Rect {left=area.Left,top=area.Top,right=area.Right,bottom=area.Bottom},point=new AdaControlIndicator.Marker {x=area.Left+120,y=area.Top+120}});
   using(var marker=new Bitmap(320,240)) {
    view.Invoke(new Action(()=>RenderTo(view,marker)));
    marker.Save("artifacts/control-indicator-target.png");
    var pixel=marker.GetPixel(120,108); if(pixel.G<pixel.R+10)throw new Exception("The target halo did not render at the admitted point.");
   }
   indicator.Update(new AdaControlIndicator.Command {phase="thinking",bounds=new AdaScreen.Rect {left=area.Left,top=area.Top,right=area.Right,bottom=area.Bottom}});
   Thread.Sleep(1100);
   if(!IsWindowVisible(window))throw new Exception("The glow disappeared during model thinking.");
   using(var full=new Bitmap(view.Width,view.Height)) {
    view.Invoke(new Action(()=>RenderTo(view,full)));
    full.Save("artifacts/control-indicator-thinking.png");
    if(full.GetPixel(120,109).A!=0)throw new Exception("The action marker did not expire.");
   }
   indicator.Update(new AdaControlIndicator.Command {phase="waiting",bounds=new AdaScreen.Rect {left=area.Left,top=area.Top,right=area.Right,bottom=area.Bottom}});
   view.Invoke(new Action(()=> { if(view.Region.IsVisible(2,2))throw new Exception("Waiting must not claim active computer control."); }));
   using(var waiting=new Bitmap(view.Width,view.Height)) {
    view.Invoke(new Action(()=>RenderTo(view,waiting)));
    waiting.Save("artifacts/control-indicator-waiting.png");
   }
   view.Invoke(new Action(()=> {
    view.Size=new Size(640,360);
    var reflection=BindingFlags.NonPublic|BindingFlags.Instance;
    view.GetType().GetField("scale",reflection).SetValue(view,1.5f);
    view.GetType().GetMethod("UpdateRegion",reflection).Invoke(view,null);
    var badge=(Rectangle)view.GetType().GetField("badge",reflection).GetValue(view);
    using(var font=AdaControlAppearance.StatusFont(1.5f)) using(var canvas=Graphics.FromHwnd(view.Handle)) {
     var measured=canvas.MeasureString(AdaControlAppearance.Label("waiting"),font,PointF.Empty,StringFormat.GenericTypographic);
     if(measured.Width+72>badge.Width || measured.Height>badge.Height)throw new Exception("Status typography does not fit the narrow scaled fixture.");
     Console.WriteLine("Native typography: "+font.Name+", "+font.Size+" physical px at 150% fixture scale; badge="+badge.Size+" text="+measured);
    }
    using(var narrow=new Bitmap(640,360)) { RenderTo(view,narrow); narrow.Save("artifacts/control-indicator-narrow-150.png"); }
   }));
   if(GetForegroundWindow()!=before)throw new Exception("Updating feedback stole foreground focus.");
  }
  if(FindWindow(null,"Ada computer use")!=IntPtr.Zero)throw new Exception("Border did not close.");
  using(var sheet=new Bitmap(1200,720)) using(var graphics=Graphics.FromImage(sheet)) {
   var backgrounds=new[] {Color.FromArgb(17,20,24),Color.FromArgb(241,242,244),Color.FromArgb(73,43,129)};
   var phases=new[] {"thinking","acting","viewing","waiting"};
   for(int row=0;row<phases.Length;row++)for(int col=0;col<backgrounds.Length;col++) {
    using(var fill=new SolidBrush(backgrounds[col]))graphics.FillRectangle(fill,col*400,row*180,400,180);
    using(var frame=AdaControlAppearance.Render(new Size(400,180),1,phases[row],row==1?(System.Drawing.Point?)new System.Drawing.Point(120,110):null,true,false))
     graphics.DrawImageUnscaled(frame,col*400,row*180);
   }
   sheet.Save("artifacts/control-indicator-appearance.png");
  }
  using(var fallback=AdaControlAppearance.Render(new Size(640,360),1,"thinking",null,false,true))fallback.Save("artifacts/control-indicator-high-contrast.png");
  using(var waiting=AdaControlAppearance.Render(new Size(640,360),1.5f,"waiting",null,true,false))waiting.Save("artifacts/control-indicator-waiting-source.png");
  foreach(var phase in new[] {"thinking","acting","viewing","waiting"})foreach(var scale in new[] {1f,1.5f})CheckInkAlignment(scale,phase);
  Console.WriteLine("Persistent glow, target marker, marker expiry, quiet waiting and cleanup passed without foreground changes. Rendered the real control into owned bitmaps; no desktop capture."); return 0;
 }
}
