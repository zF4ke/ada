"""Check project text and artifact generators for invalid UTF-8 or mojibake."""
import argparse
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
TEXT_SUFFIXES = {'.md', '.txt', '.json', '.py', '.mjs', '.js', '.ts', '.tsx', '.html', '.svg', '.css', '.tex', '.ps1', '.yaml', '.yml', '.dot'}
# These are common results of decoding UTF-8 as Windows-1252, sometimes twice.
MOJIBAKE = re.compile(r'\ufffd|\u00c3[\u0080-\u00bf\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013-\u2022\u2030\u2039\u203a\u20ac\u2122]|\u00c2[\u0080-\u00bf]|\u00e2\u20ac')


def check(paths):
    failures = []
    for path in paths:
        try:
            text = path.read_text(encoding='utf-8-sig')
        except UnicodeDecodeError as error:
            failures.append({'path': str(path.relative_to(ROOT)), 'error': str(error)})
            continue
        for number, line in enumerate(text.splitlines(), 1):
            if MOJIBAKE.search(line):
                failures.append({'path': str(path.relative_to(ROOT)), 'line': number, 'text': line})
    return failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    paths = {path for folder in ('docs', 'resources', 'scripts', 'apps', 'packages') for path in (ROOT / folder).rglob('*')
             if path.is_file() and 'node_modules' not in path.parts and path.suffix.lower() in TEXT_SUFFIXES}
    paths.update(path for name in ('README.md', 'AGENTS.md', 'CONTEXT.md') if (path := ROOT / name).is_file())
    failures = check(sorted(paths))
    if failures:
        print(json.dumps(failures, ensure_ascii=True, indent=2))
        raise SystemExit(1)
    print(f'UTF-8 check passed for {len(paths)} project text and generator files.')


if __name__ == '__main__':
    main()
