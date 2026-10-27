# Files, tools and computer use

<p align="center"><img src="../images/banners/tools.png" alt="Files, commands and application controls arranged on a workbench" width="800" /></p>

Ask for the outcome. Ada discovers specialized tools when needed and records their results.

For public research, Ada can search several queries and read several original pages or JSON endpoints together. It retains the responses and identifies unavailable data. Pages needing sign-in, interaction or rendering use the browser.

## Files and commands

Ada has file reads, edits, patches, search and owned shell sessions. It can use `rg`, `Get-Content`, builds and tests on the server PC. The task workspace holds its scratch files and deliverables; Ada's source checkout is a separate location.

A command can return a running session. Ada polls that same session for new output or completion. Stop cancels its owned process tree rather than abandoning a background command.

For calculations that reuse loaded data, Ada can keep variables and imports in a [persistent JavaScript session](javascript.md). Completed evidence stays in task history; variables do not survive a server restart.

To send a file, Ada supplies a verified workspace path, size and hash. Completed images can appear inline in chat. **Open** offers a viewer and **Save a copy**. A path mentioned in prose is not an attachment.

## Documents, PDFs, spreadsheets and presentations

Ada can find exact phrases across up to 200 PDF pages at a time, including appendices, and cite the matched passages. Larger documents continue from the next unread page. Scanned pages and layout still need a visual check.

Ada-owned skills use a managed open-source runtime for DOCX, PDF, XLSX and PPTX work. The runtime returns actual package versions and executable paths. Office rendering uses LibreOffice; PDF page rendering uses PDFium.

Ask for both content and verification:

> Create the spreadsheet, check the formula and cached total, then render it so we can inspect the layout.

Setup is explicit. Discovering a skill does not install dependencies. Native Codex skills with incompatible runtimes or service requirements must be adapted rather than advertised as already working.

## Browser work

Ada opens isolated browser sessions. It can inspect pages, use fresh targets, fill fields, manage tabs and transfer verified files.

If sign-in needs you, use **Open browser**, complete the interaction and choose **Continue**. **Stop** closes that session. Ada does not silently reuse your personal browser profile.

## Screensharing versus computer use

For work while you use the PC, choose an isolated browser or the experimental [native background workspace](background-workspace.md). Its private Windows desktop has a separate operation and compatibility contract from the foreground controls below.

Sharing continuously collects changed frames locally while it is active. Near-identical frames are skipped. When memory fills, Ada thins densely sampled intervals while preserving a spread across the sharing session. It keeps up to 240 frames within 32 MB of encoded images, then clears them when sharing stops.

When you speak, Ada requests the current screen and selects older frames spread across the unsent history. The allowance starts at four and grows by one per ten seconds of sharing, within the 240-frame local history bound and upload budget. The context fitter can reduce those optional images to fit the selected model. It preserves the current image and your exact message. Uploaded frames are marked individually, so unselected history remains available for a later question. Sharing alone makes no model calls or unsolicited replies. An older paired server keeps its legacy allowance of three frames from the last minute until it is updated.

The compact sharing window has preparation feedback, a blinking indicator and a red **Stop sharing** button. Scrub the timeline or hover it to preview a frame. Keyboard arrows and touch work too. Each preview distinguishes locally captured frames from frames uploaded to Ada. An upload marker does not prove the model has finished inspecting that frame.

Sharing captures no audio. [The screen-sharing comparison](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/research/screen-sharing-live-video-2026-10-15.md) explains sampled images versus persistent live inference.

For requested computer work, Ada can find registered and packaged application executables without opening them, list windows, select a returned identity and capture a fresh observation. Optional accessibility descriptions provide control names and rectangles when the app exposes them.

Observation is passive by default. It leaves your foreground application and pointer alone, and defers a named target that is not already foreground. Passive screenshots do not authorize input. Explicit interactive observation remains available for computer work you request. Ordinary implementation checks use isolated background fixtures. A second monitor still shares your keyboard, pointer and foreground focus. Checks that need those resources are deferred while you work, with the automated evidence and remaining limitation reported separately. A held-input or focus refusal suppresses equivalent captures until desktop state changes or you respond.

Native actions include typing, scrolling, shortcuts, pointer movement, dragging, mouse buttons and double-clicks. Each action checks the observed window and consumes its observation. Chords and drags release held input before returning. Accepted input attempts a fresh screenshot without activating another window. Ada can inspect that image and use its new observation for the next action. If capture fails, the input receipt remains; Ada must observe again instead of repeating the input to obtain a picture. Slow app updates may still need another check.

Interactive computer work keeps an aqua border visible between actions. A compact pill with Ada's mark shows **Thinking** while the task decides its next step and **Controlling** during input. A labeled Ada pointer and ring briefly mark the requested click, movement, scroll or drag starting point. The marker does not move your mouse by itself. Keyboard actions do not invent a pointer location. This feedback leaves focus and input with the target application.

When the task waits for you or a scheduled update, **Waiting** remains without the active border. Stop, Pause, completion and server shutdown clear the feedback. Passive screenshots and ordinary screen sharing do not start a computer-control glow. A marker identifies a requested target; it does not prove the application accepted the action or that the goal succeeded.

Windows may refuse focus, protected input or capture. Ada must report that failure. It cannot treat accepted input as proof that the intended UI result happened. See [Verification](validation.md) for the current test limits.

## Personal toolkit

Ada can build a program, verify it and register its state and actions under **Apps**. Custom HTML views use a narrow application bridge. The original task still needs to use and verify the program against your request.

For a calculator or comparison directly in chat, ask for an [interactive reply](interactive-replies.md). A reusable app can keep a broader workflow and saved state.

**Apps > On this PC** also lists registered independent projects. Their launchers and source checkouts stay separate. See [Connected tools and apps](connected-tools.md) for local projects and explicitly enabled MCP servers.

## Images and voice

Configure a separate API account under **Settings > AI providers > Images and voice**. Ada can generate or edit images, transcribe an audio file and create speech as a file. Explicit model IDs, provider access and possible charges belong to that account. A chat subscription does not supply media API entitlement. See [Images and voice](media.md).

Skills can guide these workflows, but do not grant account access or connect unavailable proprietary services such as a live Excel integration.
