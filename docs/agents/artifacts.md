# Development output

Keep current source, maintained guides, ADRs and release verification. Superseded investigations and diagrams belong in Git history. Use immutable commit links when their evidence still matters.

Use disposable profiles for tests. Close their processes and remove generated installations, extracted packages and dependency copies in `finally`. Keep a small report and the minimal reproduction when a failure needs investigation. Retaining an entire test home is an explicit debugging choice.

Keep the current candidate and latest verified installer locally. Older published binaries can be removed after their remote asset hashes match. Preserve verification reports, checksums and source patches. Registered worktrees, active investigations and the installed Ada data directory are outside routine artifact cleanup.

Before recursive cleanup, verify absolute paths remain under the intended output directory. Remove links without following them. Record the selected paths and retained evidence so a later reader can account for what was trimmed.
