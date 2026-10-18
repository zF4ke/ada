using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

// Test process only. Hold the real production mutex until stdin closes, or this process dies.
class DataDirectoryLock
{
    static void Main()
    {
        var path = Path.GetFullPath(new JavaScriptSerializer().Deserialize<string>(Console.ReadLine())).TrimEnd(Path.DirectorySeparatorChar);
        string digest;
        using (var hash = SHA256.Create()) digest = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(path.ToLowerInvariant()))).Replace("-", "").ToLowerInvariant();
        using (var mutex = new Mutex(false, "Global\\Ada-data-directory-" + digest))
        {
            try { mutex.WaitOne(); } catch (AbandonedMutexException) { }
            try { Console.WriteLine("held"); Console.Out.Flush(); Console.In.ReadToEnd(); }
            finally { mutex.ReleaseMutex(); }
        }
    }
}
