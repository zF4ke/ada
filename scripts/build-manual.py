"""Render the checked-in Markdown guides as an offline, linked reading document.

Dependency: Markdown==3.8.2. Install normally, or into tmp/tools/markdown.
"""
from pathlib import Path
import html
import os
import re
import sys
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tmp/tools/markdown'))
import markdown

OUTPUT = ROOT / 'docs/manual.html'
CHAPTERS = [
    ('walkthrough', 'How Ada works', 'docs/guide/walkthrough.md'),
    ('start', 'Get started', 'docs/guide/getting-started.md'),
    ('server', 'Server setup and endpoints', 'docs/guide/server-setup.md'),
    ('devices', 'Devices and knowledge sync', 'docs/devices.md'),
    ('features', 'Feature directory', 'docs/guide/features.md'),
    ('conversation', 'Conversation and notes', 'docs/guide/conversation.md'),
    ('memory', 'Memory and learning', 'docs/guide/memory.md'),
    ('work', 'Tasks and coordination', 'docs/guide/work.md'),
    ('schedules', 'Reminders and scheduled tasks', 'docs/guide/schedules.md'),
    ('models', 'Models and costs', 'docs/guide/models.md'),
    ('capabilities', 'Tools, screens and apps', 'docs/guide/capabilities.md'),
    ('recovery', 'Recovery and self-change', 'docs/guide/recovery.md'),
    ('atlas', 'Diagram directory', 'docs/architecture/system-map.md'),
    ('components', 'Component internals', 'docs/architecture/components.md'),
    ('development', 'Development', 'docs/guide/development.md'),
    ('validation', 'Verification and limits', 'docs/guide/validation.md'),
    ('review', 'Review record', 'docs/guide/review.md'),
]
IDENTITIES = {(ROOT / path).resolve(): key for key, _, path in CHAPTERS}


def rewrite_link(match, source, key):
    attribute, value = match.groups()
    if value.startswith(('https:', 'http:', 'data:', 'mailto:')):
        return match.group(0)
    path, _, fragment = html.unescape(value).partition('#')
    target = (source.parent / unquote(path)).resolve() if path else source
    if target in IDENTITIES and attribute == 'href':
        value = '#' + IDENTITIES[target] + ('--' + fragment if fragment else '')
    elif target == ROOT / 'README.md':
        value = '#walkthrough'
    elif target.suffix in ('.ts', '.tsx', '.mjs', '.cjs', '.py', '.ps1'):
        value = 'https://github.com/zF4ke/ada/blob/master/' + target.relative_to(ROOT).as_posix()
    else:
        value = Path(os.path.relpath(target, OUTPUT.parent)).as_posix() + ('#' + fragment if fragment else '')
    return f'{attribute}="{html.escape(value, quote=True)}"'


navigation, sections = [], []
for number, (key, title, relative) in enumerate(CHAPTERS, 1):
    source = ROOT / relative
    rendered = markdown.markdown(source.read_text(encoding='utf-8'), extensions=['tables', 'fenced_code', 'toc'])
    rendered = re.sub(r'\bid="([^"]+)"', lambda m: f'id="{key}--{m[1]}"', rendered)
    rendered = re.sub(r'\b(href|src)="([^"]+)"', lambda m: rewrite_link(m, source, key), rendered)
    rendered = re.sub(r'<(/?)h([1-5])\b', lambda m: f'<{m[1]}h{int(m[2])+1}', rendered)
    rendered = rendered.replace(' · ', ' | ')
    rendered = re.sub(r'<table>(.*?)</table>', r'<div class="table-scroll" tabindex="0" role="region" aria-label="Scrollable reference table"><table>\1</table></div>', rendered, flags=re.S)
    navigation.append(f'<a href="#{key}"><span>{number:02}</span>{html.escape(title)}</a>')
    sections.append(f'<article id="{key}"><p class="chapter">Chapter {number:02}</p>{rendered}</article>')

template = (ROOT / 'scripts/manual-template.html').read_text(encoding='utf-8')
OUTPUT.write_text(template.replace('<!-- NAVIGATION -->', '\n'.join(navigation)).replace('<!-- CHAPTERS -->', '\n'.join(sections)), encoding='utf-8')
print(f'Built manual with {len(sections)} linked chapters')
