"""Compatibility entry point for the manifest-driven current atlas."""
import runpy
from pathlib import Path
runpy.run_path(str(Path(__file__).with_name('build-system-maps.py')), run_name='__main__')
