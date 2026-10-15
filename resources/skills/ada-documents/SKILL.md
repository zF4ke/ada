---
name: ada-documents
description: Create, edit and visually verify Word documents with Ada's installed open-source artifact runtime.
---

# Word documents

Call `load_workspace_dependencies` before authoring. Use its Python executable and task build directory. Create editable `.docx` files with `python-docx`. Keep the owner's source intact and choose a new output name when editing.

Write for the recipient. Lead with the useful conclusion, use document styles for headings, and keep tables within the page width. Apply the owner's shared writing preferences.

Render the document with the returned `renderScript`, `--output-dir` inside the task workspace, and `--soffice` set to the returned LibreOffice executable. Inspect each rendered page with Ada's image tools. Repair clipped text, broken tables, poor spacing and missing content before delivery. For long documents, render explicit page ranges with `--start` and `--count`, then cover the remaining pages.

Verify the actual saved document, not only the builder's success message. Deliver the editable file and identify any rendering check that remains unavailable. This adapter uses public Python libraries and LibreOffice; it does not require Codex artifact-tool.
