using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Collections.Generic;
using System.Text;

internal class DesktopCoexistence
{
    [StructLayout(LayoutKind.Sequential)] struct Point { public int X,Y; }
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool GetCursorPos(out Point point);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("user32.dll",EntryPoint="GetUserObjectInformationW",CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr handle,int index,StringBuilder value,uint length,out uint needed);
    static int Main(string[] args) {
        if((args.Length!=1&&args.Length!=2)||!Path.IsPathRooted(args[0]))return 2;
        Process parent=args.Length==2?Process.GetProcessById(Int32.Parse(args[1])):null;
        var clock=Stopwatch.StartNew();long last=0,maxGap=0;int samples=0,focusChanges=0,pointerChanges=0,failures=0;
        IntPtr foreground=GetForegroundWindow();Point pointer; if(!GetCursorPos(out pointer))return 3;
        var classes=new Dictionary<string,int>();
        Console.WriteLine("ready");Console.Out.Flush();
        while(!File.Exists(args[0])&&clock.ElapsedMilliseconds<900000&&(parent==null||!parent.HasExited)) {
            IntPtr next=GetForegroundWindow();Point position;
            if(!GetCursorPos(out position))failures++;
            else { if(position.X!=pointer.X||position.Y!=pointer.Y)pointerChanges++;pointer=position; }
            if(next!=foreground){
                focusChanges++;
                uint pid,needed;uint thread=GetWindowThreadProcessId(next,out pid);var name=new StringBuilder(256);
                string desktop=GetUserObjectInformation(GetThreadDesktop(thread),2,name,512,out needed)?name.ToString():"unavailable";
                string app="other";try{using(var process=Process.GetProcessById((int)pid)){string found=process.ProcessName;if(Array.IndexOf(new[]{"Fixture","Code","Discord","chrome","msedge","electron","Ada","T3 Code","OpenConsole","pwsh"},found)>=0)app=found;}}catch{}
                string category=(desktop.StartsWith("AdaWorkspace_")?"private-fixture":desktop=="Default"?"input-desktop":"other-desktop")+"/"+app;
                int count;classes.TryGetValue(category,out count);classes[category]=count+1;
            }foreground=next;
            long now=clock.ElapsedMilliseconds;maxGap=Math.Max(maxGap,now-last);last=now;samples++;Thread.Sleep(5);
        }
        // Counts only. No window identities, titles, keystrokes or pointer history.
        var categories=new StringBuilder();foreach(var item in classes){if(categories.Length>0)categories.Append(',');categories.Append('"').Append(item.Key).Append("\":").Append(item.Value);}
        Console.WriteLine("{\"samples\":"+samples+",\"foregroundChanges\":"+focusChanges+",\"foregroundCategories\":{"+categories+"},\"pointerChanges\":"+pointerChanges+",\"readFailures\":"+failures+",\"maximumSampleGapMs\":"+maxGap+",\"elapsedMs\":"+clock.ElapsedMilliseconds+"}");
        if(parent!=null)parent.Dispose();
        return 0;
    }
}
