---
name: ada-pdf
description: Read, create, fill and visually verify PDFs using Ada's installed Python and PDFium runtime.
---

# PDF files

Call `load_workspace_dependencies`. Use ReportLab for new PDFs, `pypdf` for PDF structure and forms, and `pdfplumber` for text and table inspection. Preserve the input when editing.

Use the returned `renderScript` to produce page PNGs inside the task workspace. Inspect them with Ada's image tools and repair layout errors. A text extraction check cannot establish that a page renders correctly. Render long files in explicit page ranges and report which pages were inspected.

For forms, check both named fields and page widgets. Preserve interactivity unless the owner requests a flattened result. Reopen the saved file to verify field values and page count, then render it again.

Return the PDF through the normal task file output. Keep builders and intermediate images separate from the final file.
