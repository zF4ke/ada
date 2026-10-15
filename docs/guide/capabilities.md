# Files, tools and computer use

<p align="center"><img src="../images/banners/tools.png" alt="Files, commands and application controls arranged on a workbench" width="800" /></p>

Ask for the outcome. Ada discovers specialized tools when needed and records their results.

## Files and commands

Ada has file reads, edits, patches, search and owned shell sessions. It can use `rg`, `Get-Content`, builds and tests on the server PC. The task workspace holds its scratch files and deliverables; Ada's source checkout is a separate location.

A command can return a running session. Ada polls that same session for new output or completion. Stop cancels its owned process tree rather than abandoning a background command.

To send a file, Ada supplies a verified workspace path, size and hash. Completed images can appear inline in chat. **Open** offers a viewer and **Save a copy**. A path mentioned in prose is not an attachment.

## Documents, PDFs, spreadsheets and presentations

Ada-owned skills use a managed open-source runtime for DOCX, PDF, XLSX and PPTX work. The runtime returns actual package versions and executable paths. Office rendering uses LibreOffice; PDF page rendering uses PDFium.

Ask for both content and verification:

> Create the spreadsheet, check the formula and cached total, then render it so we can inspect the layout.

Setup is explicit. Discovering a skill does not install dependencies. Native Codex skills with incompatible runtimes or service requirements must be adapted rather than advertised as already working.

## Browser work

Ada opens isolated browser sessions. It can inspect pages, use fresh targets, fill fields, manage tabs and transfer verified files.

If sign-in needs you, use **Open browser**, complete the interaction and choose **Continue**. **Stop** closes that session. Ada does not silently reuse your personal browser profile.

## Screensharing versus computer use

Sharing supplies fresh frames when requested. It does not mean Ada watches continuously, captures audio or has been asked to act.

For requested computer work, Ada can list windows, select a returned identity and capture a fresh observation. Optional accessibility descriptions provide control names and rectangles when the app exposes them.

Native actions include typing, scrolling, shortcuts, pointer movement, dragging, mouse buttons and double-clicks. Each action checks the observed window and consumes its observation. Chords and drags release held input before returning.

Windows may refuse focus, protected input or capture. Ada must report that failure. It cannot treat accepted input as proof that the intended UI result happened. See [Verification](validation.md) for the current test limits.

## Personal toolkit

Ada can build a program, verify it and register its state and actions under **Apps**. Custom HTML views use a narrow application bridge. The original task still needs to use and verify the program against your request.

Visualization and template skills can use these existing capabilities. External services, including image generation or a live Excel connector, still need a real working integration and account access.
