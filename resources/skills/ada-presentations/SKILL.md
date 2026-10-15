---
name: ada-presentations
description: Build, edit and visually verify editable PowerPoint slides with Ada's open-source Python artifact runtime.
---

# Presentations

Call `load_workspace_dependencies`. Author editable slides with python-pptx. Preserve a supplied deck's dimensions, theme and content unless the owner requests a redesign.

Choose the slide sequence around the reader's decision. Use a clear title, readable body text and a consistent grid. Keep charts editable when practical and record source citations in speaker notes or on the relevant slide.

Render the saved deck with `renderScript`, using the returned LibreOffice executable. Inspect every slide PNG with Ada's image tools. Repair overlaps, clipped content, unreadable text and missing objects. Reopen the saved presentation to verify slide count and expected text.

Return the editable `.pptx`. Keep temporary renders separate. This adapter uses python-pptx and LibreOffice rather than the proprietary Codex artifact-tool API.
