# Tools, screens and personal applications

Desktop navigation includes targeted scrolling and navigation keys such as Escape, PageUp and PageDown. Each action still consumes a fresh observation and must be checked afterward. Ordinary image inspection inherits the task's model. Alternatives remain available when needed, with charging and price evidence; they do not require a new owner approval step. Nested inspection uses a separate native session so it does not replace the task's working thread.

For Ada's own interface, `screen_observe` can target the existing installed Ada window and request focus before capturing it. The model can then scroll or dismiss an ordinary popup through the observed-window controls. Missing or ambiguous windows and Windows focus refusal return explicit failures. This does not launch Ada or select an arbitrary background application.

[Guide index](../../README.md) | [Complete tool reference](tool-reference.md)

Ask for the outcome through chat. Ada chooses structured tools within a task, validates current intent and records their results. Tool availability is not a promise that every website, file format or native application will work.

## Files and processes

Ada can list, inspect, read and write task-workspace files, retain imported bytes, run shell commands and verify produced artifacts. Workspace operations check paths and identities. Shell execution is a powerful development capability, not a universal sandbox. Its owned process tree remains tied to task control.

Example: "Create a CSV from these notes, check the row count, and give me the resulting file." A delivered artifact is associated with its task and retained identity. The artifact viewer does not execute arbitrary HTML as application code.

## Installed skills

Ada can use conventional `SKILL.md` packages through `list_skills` and `read_skill`. Discovery returns names, descriptions and exact installed identities. Ada reads the selected instructions and relevant references progressively. Skill bodies are not inserted into every model call.

Packages installed through [skills.sh](https://skills.sh/docs/cli) work with their usual folders and links. You can ask Ada to use a named skill, or to install a specific package with its existing shell and npm tools. Installation runs on the server host. A client on another PC uses that server's library; its own skill folders are not transferred automatically.

A skill can describe a workflow for a tool that is absent from Ada's current run. The skill does not supply that tool or change its permissions. Ada must use an available capability or build and verify the missing one when authorized. Installed instructions also remain subordinate to your request. See [skill installation and configuration](development.md#installed-skills) for folders and commands.

## Browser work

Ada-managed browser sessions use isolated temporary profiles. The browser can observe pages, retain source/screenshot evidence, click current targets, fill fields, handle tested dialogs, use tabs/frames, upload verified files and retain downloads. Observations identify the current page and targets. A stale target must be observed again before acting.

Example: "Research these three specifications and save the original source links with the comparison." Page text is source material; it cannot grant authority to perform a new owner action.

If sign-in or another personal interaction is needed, Ada can hand the task's own browser to you. **Open browser** makes that session visible. Ada waits without polling models or continuing browser actions. **Continue** resumes the same live session. **Stop** closes it. An arbitrary signed-in personal browser profile is not reused. Temporary session state is not promised to survive a browser restart.

## Images and documents

Ada can retain supplied images and ask a verified enabled vision model to inspect them. Image bytes, labels and observations remain associated with the task. Text-only models cannot silently substitute for vision.

PDF tools extract text and page evidence or render a selected page. Scanned pages require visual/OCR interpretation and retain uncertainty. Discord export preparation preserves original messages and attachment references before import. These are explicit tools, not claims of universal format support.

## Screensharing versus computer use

| Capability | What it does | How to start or stop |
| --- | --- | --- |
| Selected screen/window sharing | Keeps an owner-selected local video source available; tasks request fresh frames when needed | Choose a source from the sharing control. Stop in the launcher or tray. |
| Native screen observation | Captures a current Windows target with timestamp, dimensions and scope | Ask an explicit task to inspect the relevant screen/window |
| Native input | Performs tested coordinate click/typing actions against a fresh validated observation | Request the action; task Stop cancels further execution |

A shared source being live does not mean Ada watches it continuously or sends idle frames to a model. Each requested observation is fresh, retained as evidence and routed explicitly to vision when analysis is needed. No audio is captured. Sharing does not itself grant mouse or keyboard control.

Source closure, Stop, renderer reload, cancellation and expired observation identity invalidate availability. Screen sharing must be selected again after a desktop restart. Protected, unavailable or differently scaled targets can fail; Ada should expose the failure instead of using an old frame. The native fixture passed on the tested display, while mixed-monitor, secure-desktop and hardware edge cases remain listed in [validation](validation.md).

## Personal toolkit

A toolkit application has a stable identity, a checked release, versioned operational state, schemas for actions and optional custom views. Its data belongs to that application. Ada retains references and relevant interpretations rather than copying the entire app database into memory.

Ask: "Build a reading list that remembers my page, verify it, then add this book and set the page to 37." Ada can create child development work, register the checked program, then let the original task use its declared actions. This path passed a live delegated fixture.

Open **Apps** for registered applications. Schemas support forms/actions and state inspection. A custom view comes from the retained active release and uses a narrow application bridge. Pin a supported application to keep its window available while using the main chat. App identity and task state remain shared with the server.

Restoring an app version preserves compatible newer app data and refuses an incompatible restoration. A successful tool build alone does not satisfy the original task; the parent must use and verify the capability.

The suggested finance, book-reader and thesis apps are possibilities to build when needed, not preinstalled products. Install a client on another PC and pair it with a trusted server over Tailscale. Separate servers can sync knowledge; runnable tasks and personal toolkit applications stay on their host. See [devices and sync](../devices.md).
