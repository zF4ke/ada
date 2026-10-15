"""Render owner-selected local office/PDF artifacts with LibreOffice and PDFium."""
import argparse
import json
import pathlib
import subprocess
import tempfile
import pypdfium2 as pdfium

parser = argparse.ArgumentParser()
parser.add_argument("source", type=pathlib.Path)
parser.add_argument("--output-dir", required=True, type=pathlib.Path)
parser.add_argument("--soffice", type=pathlib.Path)
parser.add_argument("--scale", type=float, default=1.5)
parser.add_argument("--start", type=int, default=1)
parser.add_argument("--count", type=int)
args = parser.parse_args()
source = args.source.resolve(strict=True)
output = args.output_dir.resolve()
if args.scale <= 0 or args.scale > 4 or args.start < 1 or args.count is not None and args.count < 1:
    parser.error("Choose a positive page range and a rendering scale up to 4.")
output.mkdir(parents=True, exist_ok=True)
pdf = source
if source.suffix.lower() != ".pdf":
    if source.suffix.lower() not in (".docx", ".pptx", ".xlsx") or not args.soffice:
        parser.error("Office files need --soffice with the discovered LibreOffice executable.")
    # LibreOffice adds deep profile paths. Keep them out of long task output paths.
    with tempfile.TemporaryDirectory(prefix="ada-office-render-", dir=output) as conversion, \
         tempfile.TemporaryDirectory(prefix="ada-office-profile-") as profile:
        fresh = pathlib.Path(conversion)
        command = [str(args.soffice.resolve(strict=True)), "-env:UserInstallation=" + pathlib.Path(profile).as_uri(),
                   "--headless", "--convert-to", "pdf", "--outdir", str(fresh), str(source)]
        result = subprocess.run(command, capture_output=True, text=True, timeout=120)
        if result.returncode:
            raise RuntimeError("LibreOffice conversion failed: " + result.stdout + result.stderr)
        converted = fresh / (source.stem + ".pdf")
        if not converted.is_file() or converted.stat().st_size == 0:
            raise RuntimeError("LibreOffice did not produce a fresh PDF: " + result.stdout + result.stderr)
        pdf = output / converted.name
        converted.replace(pdf)
document = pdfium.PdfDocument(str(pdf))
try:
    total = len(document)
    stop = min(total, args.start - 1 + args.count) if args.count else total
    rendered = []
    for index in range(args.start - 1, stop):
        page = document[index]
        try:
            bitmap = page.render(scale=args.scale)
            try:
                image = bitmap.to_pil()
                target = output / ("page-" + str(index + 1) + ".png")
                image.save(target)
                rendered.append(str(target))
            finally:
                bitmap.close()
        finally:
            page.close()
    print(json.dumps({"pdf": str(pdf), "totalPages": total, "rendered": rendered}))
finally:
    document.close()
