using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Security.AccessControl;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

// One mutex covers checking and repair. A waiter reads the ACL again after acquisition.
class AdaDataDirectory
{
    static Stopwatch Clock;
    static Process Owner;
    static bool OwnerExited() { return Owner != null && Owner.HasExited; }
    static void Report(string stage)
    {
        Console.WriteLine("{\"stage\":\"" + stage + "\",\"elapsedMs\":" + Clock.ElapsedMilliseconds + "}");
        Console.Out.Flush();
    }

    static void Validate(string path)
    {
        for (var current = new DirectoryInfo(path); current != null; current = current.Parent)
            if ((current.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException("Data directory cannot use a link.");
        if (String.Equals(path, Path.GetPathRoot(path), StringComparison.OrdinalIgnoreCase))
            throw new IOException("Choose a dedicated folder for Ada data.");
    }

    static bool Valid(DirectorySecurity acl, HashSet<string> expected)
    {
        var rules = acl.GetAccessRules(true, true, typeof(SecurityIdentifier));
        var found = new HashSet<string>();
        if (!acl.AreAccessRulesProtected || rules.Count != 3) return false;
        foreach (FileSystemAccessRule rule in rules)
        {
            string sid = rule.IdentityReference.Value;
            if (!expected.Contains(sid) || !found.Add(sid) || rule.IsInherited ||
                rule.AccessControlType != AccessControlType.Allow || rule.FileSystemRights != FileSystemRights.FullControl ||
                rule.InheritanceFlags != (InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit) ||
                rule.PropagationFlags != PropagationFlags.None) return false;
        }
        return found.Count == 3;
    }

    static int Main(string[] arguments)
    {
        Clock = Stopwatch.StartNew();
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        try
        {
            if (arguments.Length == 1)
            {
                Owner = Process.GetProcessById(Int32.Parse(arguments[0]));
                var ownerHandle = Owner.Handle;
            }
            Report("validating");
            var path = Path.GetFullPath(new JavaScriptSerializer().Deserialize<string>(Console.In.ReadToEnd()));
            Validate(path);
            path = path.TrimEnd(Path.DirectorySeparatorChar);
            string digest;
            using (var hash = SHA256.Create()) digest = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(path.ToLowerInvariant()))).Replace("-", "").ToLowerInvariant();
            using (var mutex = new Mutex(false, "Global\\Ada-data-directory-" + digest))
            {
                bool held = false;
                try
                {
                    try
                    {
                        held = mutex.WaitOne(0);
                        if (!held)
                        {
                            Report("waiting");
                            var deadline = Clock.ElapsedMilliseconds + 300000;
                            while (!held && Clock.ElapsedMilliseconds < deadline)
                            {
                                if (OwnerExited()) return 1;
                                held = mutex.WaitOne(250);
                            }
                        }
                    }
                    catch (AbandonedMutexException) { held = true; }
                    if (!held) throw new IOException("Data permission ownership timed out.");
                    if (OwnerExited()) return 1;
                    Validate(path);
                    Report("checking");
                    var user = WindowsIdentity.GetCurrent().User;
                    var expected = new HashSet<string>(new[] { user.Value, "S-1-5-18", "S-1-5-32-544" });
                    var acl = Directory.GetAccessControl(path);
                    if (!Valid(acl, expected))
                    {
                        if (OwnerExited()) return 1;
                        Report("repairing");
                        acl.SetAccessRuleProtection(true, false);
                        foreach (FileSystemAccessRule rule in acl.GetAccessRules(true, true, typeof(SecurityIdentifier))) acl.RemoveAccessRuleSpecific(rule);
                        foreach (var sid in expected)
                            acl.AddAccessRule(new FileSystemAccessRule(new SecurityIdentifier(sid), FileSystemRights.FullControl,
                                InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
                        Directory.SetAccessControl(path, acl);
                        Report("verifying");
                        if (!Valid(Directory.GetAccessControl(path), expected)) throw new IOException("Data permissions could not be verified.");
                    }
                    Report("complete");
                    return 0;
                }
                finally { if (held) mutex.ReleaseMutex(); }
            }
        }
        catch (Exception) { Console.Error.WriteLine("Windows could not protect Ada data permissions."); return 1; }
    }
}
