# Windows process ownership for shell work

Checked 2026-09-24 for issue #21. This is an implementation recommendation based on Microsoft documentation, with a read-only check of the local compiler. No helper was implemented or process terminated during this research.

## Recommended boundary

Use one small .NET Framework helper per shell attempt. It owns a Windows Job Object and launches the requested executable inside that job. Ada's TypeScript coordinator owns admission, task revisions, resource claims, and durable observations. The helper owns native handles, redirected bytes, cancellation, and evidence that the job has no remaining processes.

Compile the helper for x64 with the existing Framework compiler. The local machine has `C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe`, which reports version `4.8.9221.0` and C# 5 support. The installed Framework registry reports release `533509` and version `4.8.09221`. Keep the source compatible with C# 5 and Framework APIs. This needs neither a .NET 9 runtime nor an SDK on the destination machine. Validate the required Framework version during packaging and startup. Windows versions ship different Framework versions, so compile against a declared baseline rather than assuming every Windows 10 machine has 4.8.1. [Framework versions and Windows dependencies](https://learn.microsoft.com/en-us/dotnet/framework/install/versions-and-dependencies)

The ownership claim is narrow. Ada can stop the processes in its job and withhold conflicting work until they have exited. A working directory and a Job Object do not restrict filesystem or network access. They are not a security sandbox, and they do not undo completed actions.

## Launch without an orphan window

The traditional sequence is `CreateProcessW` with `CREATE_SUSPENDED`, `AssignProcessToJobObject`, then `ResumeThread`. Suspension prevents the program from running before assignment, but a helper crash between creation and assignment leaves a suspended orphan outside the job. Microsoft documents this exact race and recommends `PROC_THREAD_ATTRIBUTE_JOB_LIST` on Windows 10 and newer. Use that attribute for Ada's Windows 10/11 target. [Microsoft's explanation of atomic job assignment](https://devblogs.microsoft.com/oldnewthing/20230209-00/?p=107812)

Recommended launch sequence:

1. Persist the attempt identity, worker generation, task revision, and reserved resources before launching the helper. No native operation runs inside the database transaction.
2. The helper creates a fresh job and configures `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` before creating a child. It never enables either breakaway limit.
3. Prepare `STARTUPINFOEXW` with a job list containing this job and an explicit inherited-handle list containing only child standard input, output, and error handles.
4. Call `CreateProcessW` with `CREATE_SUSPENDED | CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT`, an explicit executable path, writable command-line buffer, explicit working directory, and the chosen environment.
5. Report the prepared attempt to Ada while the child is suspended. Ada validates the current task revision and stop state before authorizing resume. The helper rejects duplicate or late resume messages after cancellation.
6. Confirm job membership, resume the initial thread once, and record the result. Close the thread handle promptly. If any setup step fails, terminate the job, establish process exit, and report the error without running the command.

`PROC_THREAD_ATTRIBUTE_JOB_LIST` assigns the listed jobs during process creation. It is separate from `PROC_THREAD_ATTRIBUTE_HANDLE_LIST`; including a job in the former does not require leaking the job handle through the latter. The handle-list entries must be inheritable real handles, and `bInheritHandles` must be true. Keep attribute values alive until the attribute list is deleted. [UpdateProcThreadAttribute](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-updateprocthreadattribute)

Set `StartupInfo.cb` to the size of `STARTUPINFOEXW`. Use pointer-sized fields and `UIntPtr` for `SIZE_T`, with sequential layout and no forced one-byte packing. [STARTUPINFOEXW](https://learn.microsoft.com/en-us/windows/win32/api/winbase/ns-winbase-startupinfoexw)

`CREATE_NO_WINDOW` applies to console executables and is ignored with `CREATE_NEW_CONSOLE` or `DETACHED_PROCESS`. It does not prevent a GUI executable from opening windows. `CREATE_SUSPENDED` keeps the initial thread stopped until resume. Add `CREATE_UNICODE_ENVIRONMENT` when providing a Unicode environment block. [Process creation flags](https://learn.microsoft.com/en-us/windows/win32/procthread/process-creation-flags)

Use a writable `StringBuilder` for the Unicode command line in the C# P/Invoke signature. Supply `lpApplicationName` explicitly to avoid executable-path ambiguity. Treat executable arguments and shell source as different inputs. Ada should choose a known shell and pass its source through a defined encoding or script input contract, rather than applying one quoting rule to every executable. [CreateProcessW](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-createprocessw)

Check `ResumeThread` for `0xFFFFFFFF`, which indicates failure. A normal first resume of the newly suspended initial thread should report a previous suspend count of one. Unexpected counts are an ownership fault to investigate, not an instruction to keep resuming arbitrary threads. [ResumeThread](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-resumethread)

The final revision check does not make a database commit and kernel resume atomic. Ada must serialize cancellation and admission, retain the admitted revision, and describe the remaining race honestly. A stop that arrives after dispatch terminates the job; it cannot retract a write that already occurred.

## Handle ownership and descendants

Create the job with a null security-attributes pointer, or an explicit descriptor with inheritance disabled. Null attributes create a non-inheritable handle with the creator's default security descriptor. A named job must have a fresh, unpredictable attempt-specific name. Reject `ERROR_ALREADY_EXISTS`; never adopt an existing job as a new attempt. The last-handle-close rule only triggers when every job handle has closed. [CreateJobObjectW](https://learn.microsoft.com/en-us/windows/win32/api/jobapi2/nf-jobapi2-createjobobjectw)

The helper must be outside its own attempt job. Its child processes belong to the job, but the helper must remain able to query and report termination. Do not duplicate the job handle into those children. A leaked child handle would keep the job alive after the helper crashes.

Ordinary descendants created through `CreateProcess` inherit job membership. `JOB_OBJECT_LIMIT_BREAKAWAY_OK` and `JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK` change that behavior, so Ada must leave both disabled. Microsoft explicitly excludes children created through `Win32_Process.Create` from this inheritance rule. [Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)

Windows 8 and newer support nested jobs. Ada may itself run inside a job belonging to a terminal, test runner, or host. Assignment can still fail because of incompatible limits, hierarchy, sessions, or permissions. Fail the launch instead of retrying without ownership. A process already in a job can be assigned to a suitable empty job or existing hierarchy, subject to the documented restrictions. [AssignProcessToJobObject](https://learn.microsoft.com/en-us/windows/win32/api/jobapi2/nf-jobapi2-assignprocesstojobobject)

Nested-job accounting includes descendant jobs, and termination applies through the child-job hierarchy. A child cannot escape Ada's non-breakaway job merely by creating its own nested job. Existing ancestor limits may still constrain the command. [Nested jobs](https://learn.microsoft.com/en-us/windows/win32/procthread/nested-jobs)

## Standard input and output

Create separate pipes for the child's stdin, stdout, and stderr. Make only the child ends inheritable. Clear inheritance on the helper's ends with `SetHandleInformation`, set `STARTF_USESTDHANDLES`, and close the helper's copies of the child ends immediately after successful creation. Retaining an unused pipe writer can prevent the reader from observing EOF. [Microsoft's redirected-process example](https://learn.microsoft.com/en-us/windows/win32/procthread/creating-a-child-process-with-redirected-input-and-output)

Use the explicit handle list even in a single-purpose helper. It prevents unrelated inheritable handles from reaching the command. Avoid launching other children concurrently through a path that uses unrestricted inheritance. Such a launch could still inherit the temporary pipe handles. [Microsoft's discussion of concurrent handle inheritance](https://devblogs.microsoft.com/oldnewthing/20200306-00/?p=103538)

Recommended Ada protocol:

- Keep the helper's control stdin separate from the command's stdin. EOF on control input means its owning server connection was lost and requests cancellation.
- Drain child stdout and stderr concurrently. Preserve bytes or incrementally decode a declared encoding. Do not read complete lines as the only output path.
- Send framed control events and bounded output chunks on the helper's stdout. Serialize writes so concurrent readers cannot interleave JSON. Never let child output impersonate a helper event.
- Continue draining after reaching an output-retention limit, or terminate deliberately. Simply stopping reads can deadlock a child blocked on a full pipe.
- Treat a child stdin-close request as closing that pipe's writer. Closing the helper's control pipe has different semantics.
- Protect native handles with deterministic ownership. A `SafeFileHandle` can own a pipe handle for a `FileStream`; do not also manually close the same owned handle. Use an appropriate `SafeHandle` wrapper for job and process handles. [SafeFileHandle](https://learn.microsoft.com/en-us/dotnet/api/microsoft.win32.safehandles.safefilehandle?view=netframework-4.8.1)

## Completion and resource release

Root-process exit alone is insufficient. Its descendants may still be writing files. On cancellation, call `TerminateJobObject`, keep the job handle open, and query until `ActiveProcesses` is zero. The call terminates the job's associated processes and nested jobs without allowing them to defer termination. [TerminateJobObject](https://learn.microsoft.com/en-us/windows/win32/api/jobapi2/nf-jobapi2-terminatejobobject)

Use `QueryInformationJobObject` with `JobObjectBasicAccountingInformation` and the exact job handle. Check the function result and structure length. Never treat a failed query as a zero count. [QueryInformationJobObject](https://learn.microsoft.com/en-us/windows/win32/api/jobapi2/nf-jobapi2-queryinformationjobobject)

`ActiveProcesses` reports the current associated process count. Counts can remain until terminated processes exit and references are released. Capture the root exit code, then close the helper's root-process handle when it is no longer needed. Retain the job handle for the zero-count query. A zero result is evidence for the contained process set once Ada has closed admission to that attempt. It is not evidence that external requests have been reversed. [Basic job accounting](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-jobobject_basic_accounting_information)

Completion-port messages can wake a waiter, but most job notifications have no guaranteed delivery. `JOB_OBJECT_MSG_ACTIVE_PROCESS_ZERO` is useful evidence to trigger a fresh query, not a reason to omit polling or recovery. Process identifiers in notifications can already have been recycled. [Job completion notifications](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-jobobject_associate_completion_port)

Do not assume that requesting termination completes immediately. Windows documents asynchronous termination and pending I/O cancellation for `TerminateProcess`. If containment cannot be confirmed by the observation deadline, retain the resource claims and report recovery required. A timeout is a status transition, not proof of exit. [TerminateProcess](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-terminateprocess)

After confirmed zero, finish draining output, persist the terminal observation and containment evidence, then release claims in Ada's coordinator transaction. Preserve outcomes from an obsolete task revision as observations without allowing them to advance a newer continuation.

## Crash and restart

If the helper alone owns the job handle, its crash closes that handle and activates kill-on-close. If the Node server crashes while the helper survives, the helper must independently notice control-pipe EOF and terminate the job. Do not rely on Node executing a shutdown callback.

Named jobs support `OpenJobObjectW`; unnamed jobs cannot be reopened by name. Opening requires access rights, and recovery should request only query and terminate access. Pass false for handle inheritance. A failed open returns an error, not a reliable process-status answer. [OpenJobObjectW](https://learn.microsoft.com/en-us/windows/win32/api/jobapi2/nf-jobapi2-openjobobjectw)

Ada's recovery policy should distinguish these cases:

| Evidence | Recovery action |
| --- | --- |
| Original helper still owns the attempt and authenticates its generation | Request cancellation or reattach under an explicit protocol, then obtain zero-count evidence. |
| Exact named job opens | Close admission, terminate if required, and query it to zero. Do not retain an extra recovery handle indefinitely. |
| Job cannot be opened because access is denied or another API error occurs | Preserve claims and report uncertain containment. |
| Job name is absent | Establish that the recorded launch generation cannot create or resume work before using absence as evidence. A missing name alone may mean creation had not happened yet. |
| Persisted terminal observation already includes confirmed zero | Restore the observation without replaying the command. |

Never call `CreateJobObjectW` to probe recovery. It may create a new empty job and produce false zero-count evidence. A job name, PID, or elapsed lease alone does not prove ownership. Persist an unambiguous attempt identity and helper process identity, and account for PID reuse. Extra opened job handles also delay kill-on-close, so recovery code must deliberately terminate and promptly close its handle.

The conservative implementation is to require a zero-count observation from an existing handle, or retain an explicit recovery hold. A later design can accept absent-job evidence only after its launch-generation proof is specified and tested. Named objects do not survive reboot as a task journal; SQLite remains the authority for work history.

## What remains outside the job

Job membership is process lifecycle control. The job's ACL governs access to the job object, not every file or service the command can use. Same-user code with sufficient rights is outside a hostile-code containment guarantee. [Job object security and access rights](https://learn.microsoft.com/en-us/windows/win32/procthread/job-object-security-and-access-rights)

Service startup is performed by the Service Control Manager, which starts or communicates with the service process. Killing the requesting shell does not imply that service work has stopped. [Service startup](https://learn.microsoft.com/en-us/windows/win32/services/service-startup)

The same lifecycle limit applies when the command asks an already-running COM server, browser, remote host, scheduler, or HTTP service to act. This is an inference from the ownership boundary, not a claim that every COM activation escapes a job. Any operation delegated outside the contained process set needs its own operation identifier, cancellation contract, and reconciliation evidence. Shell exit or job zero cannot replace those contracts.

## Required implementation checks

Run these against temporary files and fixture processes owned by the test:

1. A command spawns a child and grandchild that append to a file after its root exits. Completion must wait for descendants, and cancellation must stop all later writes before releasing the file claim.
2. Kill the helper at controlled launch points, including before creation, immediately after creation, and before resume. No suspended child remains outside the job. Exercise the job-list path, not only normal assignment.
3. Stop or revise the task while its child is prepared but suspended. It must never execute the fixture's first write. A stop after resume must preserve partial output and report cancellation honestly.
4. Crash the Node owner. The helper must detect control EOF without another Node callback, terminate its tree, and leave recoverable evidence.
5. Run inside an existing non-breakaway outer job. Verify ordinary launch and a child-created nested job. Inject assignment failure and confirm there is no unowned fallback.
6. Attempt explicit breakaway. Confirm the child cannot escape Ada's job. Keep this fixture separate from brokered external actions, which have different semantics.
7. Exercise high-volume simultaneous stdout and stderr, binary bytes, split Unicode, closed stdin, and a descendant holding an output writer. Cancellation must remain responsive under output backpressure.
8. Test query failure, denied recovery access, an absent job before launch, an absent job after helper exit, and an existing-name collision. None may be silently reported as successful containment.
9. Test an accidental extra job-handle copy in the fixture supervisor. It must demonstrate why last-handle ownership matters and be cleaned up explicitly.
10. Verify local handle counts over repeated attempts, exact x64 structure sizes, and execution on the declared minimum Framework and Windows versions. Package the built helper, not a runtime C# compiler invocation.

These checks establish the native adapter's limits. Ada still needs task-revision, duplicate-delivery, and resource-conflict tests around this adapter in the coordinator.
