"""Build the maintained LaTeX handbook and optionally render every page for review."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs" / "manual"
BUILD = ROOT / "tmp" / "pdfs" / "manual"
OUTPUT = ROOT / "output" / "pdf" / "ada-manual.pdf"


def find_engine():
    configured = os.environ.get("ADA_LATEX_ENGINE")
    if configured:
        return configured
    discovered = shutil.which("xelatex")
    if discovered:
        return discovered
    local = os.environ.get("LOCALAPPDATA")
    if local:
        candidate = Path(local) / "Programs" / "MiKTeX" / "miktex" / "bin" / "x64" / "xelatex.exe"
        if candidate.is_file():
            return str(candidate)
    raise SystemExit("XeLaTeX is unavailable. Install a TeX distribution or set ADA_LATEX_ENGINE to its executable.")


def render(pdf):
    import fitz
    from PIL import Image, ImageDraw

    render_dir = BUILD / "pages"
    render_dir.mkdir(parents=True, exist_ok=True)
    for previous in render_dir.glob("page-*.png"):
        previous.unlink()
    for previous in BUILD.glob("contact-*.png"):
        previous.unlink()
    document = fitz.open(pdf)
    details = []
    for index, page in enumerate(document):
        path = render_dir / f"page-{index + 1:02}.png"
        page.get_pixmap(matrix=fitz.Matrix(1.5, 1.5), alpha=False).save(path)
        details.append({"page": index + 1, "image": str(path.relative_to(ROOT)), "characters": len(page.get_text()), "links": len(page.get_links())})
    sheets = []
    columns, rows = 4, 3
    cell_width, cell_height = 310, 460
    for first in range(0, len(document), columns * rows):
        remaining = min(columns * rows, len(document) - first)
        sheet_columns = min(columns, remaining)
        sheet_rows = (remaining + columns - 1) // columns
        sheet = Image.new("RGB", (sheet_columns * cell_width, sheet_rows * cell_height), "#dce3e1")
        draw = ImageDraw.Draw(sheet)
        for offset in range(remaining):
            number = first + offset + 1
            with Image.open(render_dir / f"page-{number:02}.png") as image:
                image.thumbnail((cell_width - 18, cell_height - 35))
                x, y = offset % columns * cell_width, offset // columns * cell_height
                sheet.paste(image, (x + (cell_width - image.width) // 2, y + 9))
                draw.text((x + 12, y + cell_height - 22), f"Page {number}", fill="#202b2a")
        path = BUILD / f"contact-{first // (columns * rows) + 1:02}.png"
        sheet.save(path)
        sheets.append(str(path.relative_to(ROOT)))
    report = {"pdf": str(OUTPUT.relative_to(ROOT)), "pages": len(document), "renders": details, "contactSheets": sheets}
    (BUILD / "render-report.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps({"pages": len(document), "contactSheets": sheets, "renderDirectory": str(render_dir.relative_to(ROOT))}))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--render", action="store_true", help="Render every PDF page and contact sheets with PyMuPDF and Pillow.")
    args = parser.parse_args()
    subprocess.run([sys.executable, str(ROOT / "scripts" / "check-docs-encoding.py")], check=True)
    BUILD.mkdir(parents=True, exist_ok=True)
    engine = find_engine()
    command = [engine, "-interaction=nonstopmode", "-halt-on-error", "-no-shell-escape", f"-output-directory={BUILD}", "ada-manual.tex"]
    contents = BUILD / "ada-manual.toc"
    previous = contents.read_bytes() if contents.exists() else None
    for index in range(4):
        result = subprocess.run(command, cwd=SOURCE, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180)
        (BUILD / f"pass-{index + 1}.log").write_text(result.stdout + result.stderr, encoding="utf-8")
        if result.returncode:
            raise SystemExit(f"XeLaTeX failed. Read {BUILD / f'pass-{index + 1}.log'}")
        current = contents.read_bytes() if contents.exists() else None
        if index >= 1 and current == previous:
            break
        previous = current
    else:
        raise SystemExit("Manual contents did not stabilize after four TeX passes. Inspect the layout before delivery.")
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(BUILD / "ada-manual.pdf", OUTPUT)
    print(f"Built {OUTPUT.relative_to(ROOT)} with {engine}")
    if args.render:
        render(OUTPUT)


if __name__ == "__main__":
    main()
