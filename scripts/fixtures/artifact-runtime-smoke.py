"""Exercise Ada's public artifact dependencies without network or model calls."""
import json
import pathlib
import sys
from docx import Document
from openpyxl import load_workbook
from pptx import Presentation
from pptx.util import Inches
from pypdf import PdfReader
from reportlab.pdfgen import canvas
import xlsxwriter

output = pathlib.Path(sys.argv[1])
output.mkdir(parents=True, exist_ok=True)

document = Document()
document.add_heading("Artifact runtime verification", 0)
document.add_paragraph("Ada can create editable documents and inspect their rendered pages.")
table = document.add_table(rows=1, cols=2)
table.rows[0].cells[0].text = "Check"
table.rows[0].cells[1].text = "Result"
row = table.add_row().cells
row[0].text = "Document structure"
row[1].text = "Verified"
docx = output / "runtime.docx"
document.save(docx)
assert Document(docx).paragraphs[0].text == "Artifact runtime verification"

pdf = output / "runtime.pdf"
page = canvas.Canvas(str(pdf))
page.setFont("Helvetica", 20)
page.drawString(60, 760, "Artifact runtime verification")
page.setFont("Helvetica", 12)
page.drawString(60, 720, "PDF creation and page rendering use the managed runtime.")
page.save()
assert "Artifact runtime verification" in PdfReader(pdf).pages[0].extract_text()

xlsx = output / "runtime.xlsx"
book = xlsxwriter.Workbook(str(xlsx))
sheet = book.add_worksheet("Checks")
sheet.set_column("A:A", 28)
sheet.set_column("B:B", 18)
sheet.write_row("A1", ["Check", "Value"])
sheet.write_row("A2", ["Documents", 2])
sheet.write_row("A3", ["Presentations", 3])
sheet.write("A4", "Total")
sheet.write_formula("B4", "=SUM(B2:B3)", None, 5)
sheet.print_area("A1:B4")
sheet.fit_to_pages(1, 1)
book.close()
assert load_workbook(xlsx, data_only=False)["Checks"]["B4"].value == "=SUM(B2:B3)"
assert load_workbook(xlsx, data_only=True)["Checks"]["B4"].value == 5

pptx = output / "runtime.pptx"
deck = Presentation()
deck.slide_width = Inches(13.333)
deck.slide_height = Inches(7.5)
slide = deck.slides.add_slide(deck.slide_layouts[1])
slide.shapes.title.text = "Artifact runtime verification"
slide.placeholders[1].text = "Editable slides\nRendered with LibreOffice and PDFium"
deck.save(pptx)
assert len(Presentation(pptx).slides) == 1
print(json.dumps({"verified": [str(docx), str(pdf), str(xlsx), str(pptx)], "checks": ["DOCX text", "PDF text", "XLSX formula and cached total", "PPTX slide count"]}))
