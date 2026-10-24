# Plugins and source patches share a personal release

Ada plugins package supported contributions and optional source patches under one immutable identity. Supported contributions can change tools, connections, views and themes without editing their hosts. Source patches retain the owner's ability to change any Ada code, but require the existing staged build, evaluation and adoption process. A plugin library alone cannot replace that process.

Resolve exact package versions, dependencies and patch order into a recorded composition. Bind patched builds to that composition, retain previous inputs and reject incompatible updates before stopping the working release. Rebuild from the base and remaining patches when disabling a source patch. Reversing an arbitrary patch against a changed tree is too fragile. This reduces ordinary merge work without promising that arbitrary core changes never conflict.

Plugin processes provide crash and timeout isolation, not an operating-system sandbox. Ada's managed APIs enforce grants and admitted-operation checks. Trusted executable plugins and source patches can exercise the owner's host privileges. Client and server remain one owner-managed personal release under [ADR 0006](0006-personal-release-ownership.md); pairing grants no remote source authority.
