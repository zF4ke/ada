using System;
using System.Threading;

internal static class AdaBriefPolicy
{
    internal struct State { public int X,Y; public bool Held; public long OwnerActivity; }
    // Counts only. No key values, text, pointer history or event log is retained.
    internal sealed class Activity {
        long owner, own;
        internal long Owner { get { return Interlocked.Read(ref owner); } }
        internal long Own { get { return Interlocked.Read(ref own); } }
        internal void Record(bool injected, bool matchingTag) {
            if (injected && matchingTag) Interlocked.Increment(ref own);
            else Interlocked.Increment(ref owner);
        }
    }
    internal static bool Unchanged(State expected,State current) {
        return !current.Held&&expected.OwnerActivity==current.OwnerActivity;
    }
    internal static bool CanRestore(bool ownerIdentityValid,bool targetStillForeground,State expected,State current) {
        return ownerIdentityValid&&targetStillForeground&&Unchanged(expected,current);
    }
    internal static bool CanAct(long elapsedMs, bool cancelled) { return elapsedMs < 3300 && !cancelled; }
    internal static bool CanReturn(long elapsedMs) { return elapsedMs < 3900; }
    internal static bool Settled(long expectedOwn, long observedOwn, bool held, int expectedX, int expectedY, int x, int y) {
        return observedOwn >= expectedOwn && !held && Math.Abs(x - expectedX) <= 1 && Math.Abs(y - expectedY) <= 1;
    }
}
