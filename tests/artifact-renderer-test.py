"""Exercise fresh-output verification when a converter reports success without a file."""
import contextlib
import io
import json
import pathlib
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import unquote, urlparse
from urllib.request import url2pathname
from reportlab.pdfgen import canvas
from pypdf import PdfReader

SCRIPT = pathlib.Path(__file__).resolve().parents[1] / "resources" / "skills" / "render-artifact.py"

def make_pdf(path, text):
    document = canvas.Canvas(str(path))
    document.drawString(40, 760, text)
    document.save()

class FreshRenderer(unittest.TestCase):
    def test_zero_exit_without_output_rejects_old_pdf(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            source, output, office = root / "input.docx", root / "render", root / "soffice.exe"
            source.write_text("fixture")
            office.touch()
            output.mkdir()
            old = output / "input.pdf"
            make_pdf(old, "Old output")
            previous = old.read_bytes()
            with patch.object(sys, "argv", [str(SCRIPT), str(source), "--output-dir", str(output), "--soffice", str(office)]), \
                 patch("subprocess.run", return_value=subprocess.CompletedProcess([], 0, "Export was skipped", "")):
                with self.assertRaisesRegex(RuntimeError, "fresh PDF: Export was skipped"):
                    runpy.run_path(str(SCRIPT), run_name="__main__")
            self.assertEqual(old.read_bytes(), previous)
            self.assertFalse((output / "page-1.png").exists())

    def test_success_publishes_new_conversion_with_an_independent_profile(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            source, output, office = root / "input.docx", root / "render" / ("nested-output-" * 4), root / "soffice.exe"
            source.write_text("fixture")
            office.touch()
            output.mkdir(parents=True)
            make_pdf(output / "input.pdf", "Old output")
            def convert(command, **kwargs):
                fresh = pathlib.Path(command[command.index("--outdir") + 1])
                self.assertNotEqual(fresh, output)
                profile_uri = next(argument.split("=", 1)[1] for argument in command if argument.startswith("-env:UserInstallation="))
                profile = pathlib.Path(url2pathname(unquote(urlparse(profile_uri).path)))
                self.assertFalse(profile.is_relative_to(output), "Keep LibreOffice's deep profile tree out of potentially long output paths.")
                self.assertTrue(profile.is_dir())
                make_pdf(fresh / "input.pdf", "New output")
                return subprocess.CompletedProcess(command, 0, "Converted", "")
            receipt = io.StringIO()
            with patch.object(sys, "argv", [str(SCRIPT), str(source), "--output-dir", str(output), "--soffice", str(office)]), \
                 patch("subprocess.run", side_effect=convert), contextlib.redirect_stdout(receipt):
                runpy.run_path(str(SCRIPT), run_name="__main__")
            result = json.loads(receipt.getvalue())
            self.assertEqual(result["totalPages"], 1)
            self.assertIn("New output", PdfReader(result["pdf"]).pages[0].extract_text())
            self.assertTrue(pathlib.Path(result["rendered"][0]).is_file())

if __name__ == "__main__":
    unittest.main()
