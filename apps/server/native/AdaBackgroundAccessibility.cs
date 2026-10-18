using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Windows.Automation;

internal static partial class AdaBackground
{
    class ControlReference {
        public AutomationElement Element; public IntPtr Window; public int[] Runtime; public string Name,Type;
        public System.Windows.Rect Bounds; public DateTime Observed;
    }
    static readonly Dictionary<string,ControlReference> Controls=new Dictionary<string,ControlReference>();
    static readonly Dictionary<string,AutomationPattern> Patterns=new Dictionary<string,AutomationPattern> {
        {"invoke",InvokePattern.Pattern},{"setValue",ValuePattern.Pattern},{"toggle",TogglePattern.Pattern},
        {"select",SelectionItemPattern.Pattern},
        {"expand",ExpandCollapsePattern.Pattern},{"collapse",ExpandCollapsePattern.Pattern},{"scrollControl",ScrollPattern.Pattern},
        {"scrollIntoView",ScrollItemPattern.Pattern},{"setRangeValue",RangeValuePattern.Pattern}
    };
    static object Inspect(Request request) {
        var root=Target(request); Controls.Clear(); var output=new List<object>(); var clock=Stopwatch.StartNew(); bool truncated=false;
        Walk(AutomationElement.FromHandle(root),root,output,clock,0,new Dictionary<int,bool>(),ref truncated);
        Rect bounds;Check(GetWindowRect(root,out bounds));
        return new { observation=Snapshot(root,bounds,true),target=Describe(root),observedAt=DateTime.UtcNow.ToString("O"),controls=output,truncated,
            scope=Existing?"existing-application-window":"private-workspace-window",actionsRequire="Use this observation and an inspected control for accessibility actions. Verify the resulting application state." };
    }
    static void Walk(AutomationElement element,IntPtr root,List<object> output,Stopwatch clock,int depth,Dictionary<int,bool> processScope,ref bool truncated) {
        if(element==null)return;
        if(output.Count>=200||depth>24||clock.ElapsedMilliseconds>1200){truncated=true;return;}
        var current=element.Current;
        // Reuse identity validation within this read-only traversal. Reopening the
        // same process for every node exhausted the budget in larger native apps.
        // Each action still checks fresh process and control identities separately.
        bool owned; if(!processScope.TryGetValue(current.ProcessId,out owned)) {
            owned=OwnedProcess((uint)current.ProcessId); processScope[current.ProcessId]=owned;
        }
        if(!owned)return;
        string name=current.IsPassword?"Password field":current.Name??"";
        if(name.Length>300)name=name.Substring(0,300);
        var actions=new List<string>(); object pattern; var state=new Dictionary<string,object>();
        foreach(var item in Patterns)if(element.TryGetCurrentPattern(item.Value,out pattern)) {
            if(item.Key=="setValue"&&((ValuePattern)pattern).Current.IsReadOnly)continue;
            if(item.Key=="setRangeValue"&&((RangeValuePattern)pattern).Current.IsReadOnly)continue;
            actions.Add(item.Key);
            if(item.Key=="setValue"&&!current.IsPassword){string value=((ValuePattern)pattern).Current.Value;state["value"]=value.Length>1000?value.Substring(0,1000):value;state["valueTruncated"]=value.Length>1000;}
            if(item.Key=="toggle")state["toggle"]=((TogglePattern)pattern).Current.ToggleState.ToString();
            if(item.Key=="select")state["selected"]=((SelectionItemPattern)pattern).Current.IsSelected;
            if(item.Key=="expand")state["expanded"]=((ExpandCollapsePattern)pattern).Current.ExpandCollapseState.ToString();
            if(item.Key=="setRangeValue")state["value"]=((RangeValuePattern)pattern).Current.Value;
            if(item.Key=="scrollControl"){var scroll=((ScrollPattern)pattern).Current;state["horizontalScrollPercent"]=scroll.HorizontalScrollPercent;state["verticalScrollPercent"]=scroll.VerticalScrollPercent;state["horizontalScrollable"]=scroll.HorizontallyScrollable;state["verticalScrollable"]=scroll.VerticallyScrollable;}
        }
        string id=Guid.NewGuid().ToString(); var bounds=current.BoundingRectangle;
        Controls[id]=new ControlReference { Element=element,Window=root,Runtime=element.GetRuntimeId(),Name=current.Name,Type=current.ControlType.ProgrammaticName,Bounds=bounds,Observed=DateTime.UtcNow };
        output.Add(new { control=id,name,type=current.ControlType.ProgrammaticName,enabled=current.IsEnabled,offscreen=current.IsOffscreen,actions,state,
            x=bounds.IsEmpty?(double?)null:bounds.X,y=bounds.IsEmpty?(double?)null:bounds.Y,width=bounds.IsEmpty?(double?)null:bounds.Width,height=bounds.IsEmpty?(double?)null:bounds.Height,
            bounds=bounds.IsEmpty?null:new { x=bounds.X,y=bounds.Y,width=bounds.Width,height=bounds.Height } });
        if(current.IsPassword)return;
        var walker=TreeWalker.ControlViewWalker; var child=walker.GetFirstChild(element);
        while(child!=null){Walk(child,root,output,clock,depth+1,processScope,ref truncated);if(truncated)return;child=walker.GetNextSibling(child);}
    }
    static object PatternAct(IntPtr root,Request request) {
        ControlReference reference;
        if(request.control==null||!Controls.TryGetValue(request.control,out reference)||reference.Window!=root||(DateTime.UtcNow-reference.Observed).TotalSeconds>120)
            throw new InvalidOperationException("Inspect this window again before using that control.");
        var element=reference.Element; var current=element.Current;
        if(!OwnedProcess((uint)current.ProcessId)||!element.GetRuntimeId().SequenceEqual(reference.Runtime)||current.Name!=reference.Name||current.ControlType.ProgrammaticName!=reference.Type||current.BoundingRectangle!=reference.Bounds)
            throw new InvalidOperationException("The accessibility control changed. Inspect and observe again.");
        if(!current.IsEnabled)throw new InvalidOperationException("This accessibility control is disabled.");
        object pattern;
        if(!element.TryGetCurrentPattern(Patterns[request.action],out pattern))throw new InvalidOperationException("The control no longer supports this action.");
        Controls.Clear();var foreground=GetForegroundWindow();
        switch(request.action) {
            case "invoke": ((InvokePattern)pattern).Invoke();break;
            case "setValue": if(request.text==null||request.text.Length>16000)throw new InvalidOperationException("Enter a value of at most 16000 characters.");((ValuePattern)pattern).SetValue(request.text);break;
            case "toggle": ((TogglePattern)pattern).Toggle();break;
            case "select": ((SelectionItemPattern)pattern).Select();break;
            case "expand": ((ExpandCollapsePattern)pattern).Expand();break;
            case "collapse": ((ExpandCollapsePattern)pattern).Collapse();break;
            case "scrollIntoView": ((ScrollItemPattern)pattern).ScrollIntoView();break;
            case "scrollControl": var horizontal=ScrollAmountFor(request.horizontal);var vertical=ScrollAmountFor(request.vertical);if(horizontal==ScrollAmount.NoAmount&&vertical==ScrollAmount.NoAmount)throw new InvalidOperationException("Choose a scroll direction.");((ScrollPattern)pattern).Scroll(horizontal,vertical);break;
            case "setRangeValue": if(!request.value.HasValue||Double.IsNaN(request.value.Value)||Double.IsInfinity(request.value.Value))throw new InvalidOperationException("Enter a finite range value.");((RangeValuePattern)pattern).SetValue(request.value.Value);break;
        }
        return new { accepted=true,effectMayHaveOccurred=true,goalVerified=false,method="UI-Automation-pattern",action=request.action,target=Describe(root),foregroundChanged=GetForegroundWindow()!=foreground };
    }
    static ScrollAmount ScrollAmountFor(string value){switch(value??"none"){case "none":return ScrollAmount.NoAmount;case "back":return ScrollAmount.SmallDecrement;case "forward":return ScrollAmount.SmallIncrement;case "pageBack":return ScrollAmount.LargeDecrement;case "pageForward":return ScrollAmount.LargeIncrement;default:throw new InvalidOperationException("Choose a supported scroll direction.");}}
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
}
