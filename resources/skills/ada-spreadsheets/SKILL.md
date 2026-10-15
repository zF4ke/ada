---
name: ada-spreadsheets
description: Create, edit, inspect and render Excel files with Ada's open-source Python artifact runtime.
---

# Spreadsheets

Call `load_workspace_dependencies`. Use XlsxWriter for new workbooks and openpyxl for edits and structural inspection. Use formulas for values that should update. Separate user inputs from derived results and retain source data.

Check formulas, totals, units and dates against independent expected results. Reopen the saved workbook to inspect its sheets and formulas. Libraries that write formulas may not calculate them. When a calculated value matters, use the returned LibreOffice executable to recalculate a copy, then compare its cached results with your expected values.

Use `renderScript` with LibreOffice to inspect printed output. Set print areas and scaling deliberately; verify that columns and labels are readable. Deliver the editable workbook. A successful file export alone is not proof that its formulas or layout are correct.

This workflow authors local files. A live Excel or Google Sheets connection needs its own connector.
