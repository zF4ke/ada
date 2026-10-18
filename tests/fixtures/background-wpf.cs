using System;
using System.IO;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Threading;

internal class BackgroundWpf : Window
{
    readonly TextBox edit = new TextBox { Width = 360 };
    readonly CheckBox check = new CheckBox { Content = "Fixture toggle" };
    readonly Button apply = new Button { Content = "Fixture apply", Width = 160 };
    readonly ListBox choices = new ListBox { Height = 64 };
    readonly Slider range = new Slider { Minimum = 0, Maximum = 10 };
    int clicks;
    BackgroundWpf(string[] args) {
        Title = args[0]; Width = 500; Height = 320;
        var panel = new StackPanel { Margin = new Thickness(24) }; Content = panel;
        AutomationProperties.SetName(edit, "Fixture text");
        AutomationProperties.SetName(choices, "Fixture choices");
        AutomationProperties.SetName(range, "Fixture range");
        choices.Items.Add("First"); choices.Items.Add("Second");
        foreach (var control in new Control[] { edit, check, apply, choices, range }) panel.Children.Add(control);
        apply.Click += (sender, value) => clicks++;
        var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(40) };
        timer.Tick += (sender, value) => {
            File.WriteAllText(args[1], edit.Text);
            File.WriteAllText(args[1] + ".controls", check.IsChecked + "|" + clicks + "|" + choices.SelectedIndex + "|" + range.Value);
        };
        timer.Start();
    }
    [STAThread] static void Main(string[] args) { new Application().Run(new BackgroundWpf(args)); }
}
