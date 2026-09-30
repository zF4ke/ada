"""Build a designed PDF reading document from the Markdown guides and diagram exports.

Output: output/pdf/ada-manual.pdf (A4).
Rebuild: python scripts/build-manual-pdf.py
Requires: Markdown==3.8.2 (tmp/tools/markdown), reportlab, Pillow.
"""
from pathlib import Path
import html as htmlmod
import re
import sys
from html.parser import HTMLParser
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'tmp/tools/markdown'))
import markdown

from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib.colors import HexColor
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_LEFT, TA_CENTER
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph,
                                Spacer, Image, Table, TableStyle, ListFlowable,
                                ListItem, HRFlowable, NextPageTemplate,
                                PageBreak, Preformatted,
                                KeepTogether)
from reportlab.platypus.tableofcontents import TableOfContents
from reportlab.lib import colors
from PIL import Image as PILImage

OUTPUT = ROOT / 'output/pdf/ada-manual.pdf'

# ---------------------------------------------------------------- palette ---

INK = HexColor('#17202d')
MUTED = HexColor('#5d6a7d')
FAINT = HexColor('#8a94a6')
ACCENT = HexColor('#0e8a84')
ACCENT_DARK = HexColor('#0b6e6a')
WASH = HexColor('#edf3f2')
LINE = HexColor('#d5dce3')
CODE_BG = HexColor('#131a26')
CODE_FG = HexColor('#d9e2ee')
COVER_BG = HexColor('#0b1017')
COVER_FG = HexColor('#f2f5f9')
COVER_DIM = HexColor('#94a0b3')

PAGE_W, PAGE_H = A4
MARGIN = 20 * mm
CONTENT_W = PAGE_W - 2 * MARGIN

# ----------------------------------------------------------------- fonts ---


def register(name, *files):
    for f in files:
        p = Path(f)
        if p.exists():
            pdfmetrics.registerFont(TTFont(name, str(p)))
            return True
    return False


WIN = r'C:\Windows\Fonts'
HAS_SEGOE = register('Segoe', f'{WIN}/segoeui.ttf')
register('Segoe-Bold', f'{WIN}/segoeuib.ttf')
register('Segoe-Italic', f'{WIN}/segoeuii.ttf')
register('Segoe-BoldItalic', f'{WIN}/segoeuiz.ttf')
HAS_CONSOLA = register('Consola', f'{WIN}/consola.ttf')
register('Consola-Bold', f'{WIN}/consolab.ttf')

BODY_FONT = 'Segoe' if HAS_SEGOE else 'Helvetica'
BODY_BOLD = 'Segoe-Bold' if HAS_SEGOE else 'Helvetica-Bold'
BODY_ITALIC = 'Segoe-Italic' if HAS_SEGOE else 'Helvetica-Oblique'
MONO = 'Consola' if HAS_CONSOLA else 'Courier'

# ----------------------------------------------------------------- styles ---


def st(name, **kw):
    base = dict(fontName=BODY_FONT, fontSize=10, leading=15, textColor=INK,
                alignment=TA_LEFT, spaceBefore=0, spaceAfter=6)
    base.update(kw)
    return ParagraphStyle(name, **base)


ST_BODY = st('Body')
ST_BULLET = st('Bullet', leftIndent=14, firstLineIndent=0, spaceAfter=3)
ST_CAPTION = st('Caption', fontSize=8.5, leading=12, textColor=MUTED,
                alignment=TA_CENTER, spaceBefore=4, spaceAfter=10)
ST_FIGTITLE = st('FigTitle', fontName=BODY_BOLD, fontSize=11, leading=14,
                 textColor=INK, spaceBefore=12, spaceAfter=4)
ST_CODE = ParagraphStyle('Code', fontName=MONO, fontSize=8.3, leading=12,
                         textColor=CODE_FG, backColor=CODE_BG,
                         borderPadding=(8, 8, 8), spaceBefore=6, spaceAfter=8)
ST_CODE_SM = ParagraphStyle('CodeSm', parent=ST_CODE, fontSize=7.6, leading=11)
ST_QUOTE = st('Quote', textColor=MUTED, fontName=BODY_ITALIC, leftIndent=12,
              spaceBefore=6, spaceAfter=8)
ST_TABLE_CELL = st('TableCell', fontSize=8.8, leading=12.5, spaceAfter=2)
ST_TABLE_HEAD = st('TableHead', fontName=BODY_BOLD, fontSize=8.8, leading=12.5,
                   textColor=colors.white, spaceAfter=2)
ST_TOOL = st('Tool', fontSize=9, leading=13.5, spaceAfter=3)
ST_TOOL_HEAD = st('ToolHead', fontName=BODY_BOLD, fontSize=10.5, leading=14,
                  spaceBefore=10, spaceAfter=2)
ST_KICKER = st('Kicker', fontName=BODY_BOLD, fontSize=9, leading=12,
               textColor=ACCENT, spaceAfter=2)
ST_COVER_TITLE = ParagraphStyle('CoverTitle', fontName=BODY_FONT, fontSize=88,
                                leading=88, textColor=COVER_FG)
ST_COVER_SUB = ParagraphStyle('CoverSub', fontName=BODY_FONT, fontSize=19,
                              leading=26, textColor=COVER_FG)
ST_COVER_KICK = ParagraphStyle('CoverKick', fontName=BODY_BOLD, fontSize=10,
                               leading=14, textColor=ACCENT)
ST_COVER_BODY = ParagraphStyle('CoverBody', fontName=BODY_FONT, fontSize=11,
                               leading=17, textColor=COVER_DIM)
ST_COVER_META = ParagraphStyle('CoverMeta', fontName=BODY_FONT, fontSize=9,
                               leading=13, textColor=COVER_DIM)

# --------------------------------------------------------------- chapters ---

CHAPTERS = [
    ('walkthrough', 'How Ada works', 'docs/guide/walkthrough.md', False),
    ('start', 'Get started', 'docs/guide/getting-started.md', False),
    ('server', 'Server setup and endpoints', 'docs/guide/server-setup.md', False),
    ('devices', 'Devices and knowledge sync', 'docs/devices.md', False),
    ('features', 'Feature directory', 'docs/guide/features.md', False),
    ('conversation', 'Conversation and notes', 'docs/guide/conversation.md', False),
    ('memory', 'Memory and learning', 'docs/guide/memory.md', False),
    ('work', 'Tasks and coordination', 'docs/guide/work.md', False),
    ('schedules', 'Reminders and scheduled tasks', 'docs/guide/schedules.md', False),
    ('models', 'Models and costs', 'docs/guide/models.md', False),
    ('capabilities', 'Tools, screens and apps', 'docs/guide/capabilities.md', False),
    ('recovery', 'Recovery and self-change', 'docs/guide/recovery.md', False),
    ('atlas', 'System atlas', 'docs/architecture/system-map.md', True),
    ('components', 'Component internals', 'docs/architecture/components.md', False),
    ('development', 'Development', 'docs/guide/development.md', False),
    ('validation', 'Verification and limits', 'docs/guide/validation.md', False),
    ('review', 'Review record', 'docs/guide/review.md', False),
    ('appendix', 'Tool contracts', 'docs/guide/tool-reference.md', False),
]
CHAPTER_NO = {key: i + 1 for i, (key, _, _, _) in enumerate(CHAPTERS)}
GUIDE_TO_CHAPTER = {(ROOT / path).resolve(): key for key, _, path, _ in CHAPTERS}

CANVASES = [
    ('01-system-topology', 'System topology',
     'Where components run and who owns their state.'),
    ('02-conversation-intake', 'Conversation intake',
     'How does one input become a quiet note, reply, clarification or task change?'),
    ('03-memory-structure', 'Memory structure',
     'How do sources, statements, relationships, experience and emerging abilities connect?'),
    ('04-memory-in-action', 'Memory in action',
     'How is evidence retrieved, selected, checked for freshness and revised after feedback?'),
    ('05-task-execution', 'Task execution',
     'What happens between a model proposal and an external effect, including a concurrent Stop?'),
    ('06-delegation-toolkit', 'Delegation and toolkit',
     'How do independent tasks share resources, build a program and use it for the original goal?'),
    ('07-imports-documents', 'Imports and documents',
     'How do bulk notes, Discord, PDFs and images become retained and usable evidence?'),
    ('08-models-costs', 'Models and costs',
     'How do route selection, credentials, capabilities, attempts and spending connect?'),
    ('09-browser-screen', 'Browser and screen',
     'What can Ada observe and control through each of the three different access paths?'),
    ('10-recovery-deletion', 'Recovery and deletion',
     'What can be restored, what must survive restoration, and what does deletion remove?'),
    ('11-self-change', 'Self-change',
     'What evidence qualifies new code, how does ownership switch, and how does failure recover?'),
    ('12-data-identities', 'Data identities',
     'Which IDs and revisions connect inputs, knowledge, tasks, attempts and selected evidence?'),
    ('13-desktop-continuity', 'Desktop continuity',
     'How do drafts, navigation, reconnects, floating windows and native motion interact?'),
]

# ------------------------------------------------------- markdown -> html ---


def md_to_html(path):
    text = (ROOT / path).read_text(encoding='utf-8')
    return markdown.markdown(text, extensions=['tables', 'fenced_code'])


def github_url(target):
    return 'https://github.com/zF4ke/ada/blob/master/' + target.relative_to(ROOT).as_posix()


def resolve_href(href, source):
    """Return (kind, text_suffix, url). kind: chapter|external|file|anchor."""
    if href.startswith(('https:', 'http:', 'mailto:')):
        return ('external', '', href)
    path, _, fragment = htmlmod.unescape(href).partition('#')
    target = (source.parent / unquote(path)).resolve() if path else source
    if target in GUIDE_TO_CHAPTER:
        key = GUIDE_TO_CHAPTER[target]
        suffix = f' (Chapter {CHAPTER_NO[key]:02d})' if key != current_key[0] else ''
        return ('chapter', suffix, f'#chap-{key}')
    if target == ROOT / 'README.md':
        return ('chapter', ' (Chapter 01)', '#chap-walkthrough')
    if target.suffix in ('.ts', '.tsx', '.mjs', '.cjs', '.py', '.ps1'):
        return ('external', '', github_url(target))
    return ('local', '', '')


current_key = [None]
compact_mode = [False]

# ------------------------------------------------------- html -> story ---


class Builder(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.source = source
        self.story = []
        self.inline = []          # active inline markup stack output
        self.buf = []             # text buffer for current block
        self.block = None         # current block tag
        self.block_style = ST_BODY
        self.lists = []           # stack of ('ul'|'ol', counter)
        self.table = None         # current table accumulator
        self.row = None
        self.cell = None
        self.cell_head = False
        self.pre = None           # code accumulator
        self.link = None          # active link (kind, suffix, url)
        self.skip_h1 = True       # first h1 duplicates the chapter title
        self.in_summary = False
        self.heading_hook = None

    # -- inline helpers --
    def emit(self, s):
        self.buf.append(s)

    def flush_inline(self):
        text = ''.join(self.buf).strip()
        self.buf = []
        return text

    # -- block handling --
    def start_block(self, tag, style):
        self.finish_block()
        self.block = tag
        self.block_style = style

    def finish_block(self):
        if self.block in ('p', 'h2', 'h3', 'h4', 'quote') and self.buf:
            text = self.flush_inline()
            if text:
                style = {'p': ST_BODY, 'h2': H2, 'h3': H3, 'h4': H4,
                         'quote': ST_QUOTE}[self.block]
                if compact_mode[0] and self.block == 'p':
                    style = ST_TOOL
                para = Paragraph(text, style)
                if self.block == 'quote':
                    para = quote_box(para)
                self.story.append(para)
                if self.heading_hook and self.block in ('h2', 'h3'):
                    self.heading_hook(self.block, text)
        elif self.block == 'li' and self.buf:
            text = self.flush_inline()
            if text:
                style = ST_TOOL if compact_mode[0] else ST_BULLET
                self.lists[-1][2].append(Paragraph(text, style))
        self.block = None
        self.buf = []

    # -- parser events --
    def handle_starttag(self, tag, attrs):
        at = dict(attrs)
        if tag == 'h1':
            if self.skip_h1:
                self.skip_h1 = False
                self.block = 'skip'
            else:
                self.start_block('h2', H2)
        elif tag in ('h2', 'h3', 'h4'):
            self.start_block(tag, None)
        elif tag == 'p':
            self.start_block('p', ST_BODY)
        elif tag == 'blockquote':
            self.start_block('quote', ST_QUOTE)
        elif tag in ('ul', 'ol'):
            self.finish_block()
            self.lists.append([tag, 0, []])
        elif tag == 'li':
            self.finish_block()
            self.block = 'li'
            self.buf = []
        elif tag == 'pre':
            self.finish_block()
            self.pre = []
        elif tag == 'code':
            if self.pre is None:
                self.emit(f'<font face="{MONO}" size="9" color="#0b6e6a">')
                self.inline.append('code')
        elif tag in ('strong', 'b'):
            self.emit('<b>')
            self.inline.append('b')
        elif tag in ('em', 'i'):
            self.emit('<i>')
            self.inline.append('i')
        elif tag == 'a':
            href = at.get('href', '')
            kind, suffix, url = resolve_href(href, self.source)
            if kind == 'local':
                self.emit(f'<font color="{ACCENT.hexval()}">')
                self.inline.append('nolink')
                self.link = (kind, '', '')
            elif kind == 'chapter' and url.startswith('#'):
                self.emit(f'<a href="{url}" color="{ACCENT.hexval()}">')
                self.inline.append('alink')
                self.link = (kind, suffix, url)
            else:
                self.emit(f'<a href="{htmlmod.escape(url, quote=True)}" '
                          f'color="{ACCENT.hexval()}">')
                self.inline.append('alink')
                self.link = (kind, suffix, url)
        elif tag == 'br':
            self.emit('<br/>')
        elif tag == 'hr':
            self.finish_block()
            self.story.append(HRFlowable(width='100%', thickness=0.6,
                                         color=LINE, spaceAfter=8, spaceBefore=8))
        elif tag == 'img':
            self.finish_block()
            src = at.get('src', '')
            path = (self.source.parent / unquote(src)).resolve()
            if path.suffix == '.svg':
                cand = path.with_suffix('.png')
                if cand.exists():
                    path = cand
            if path.exists():
                self.story.append(KeepTogether(figure(path, at.get('alt', ''))))
        elif tag == 'table':
            self.finish_block()
            self.table = []
        elif tag == 'tr':
            self.row = []
        elif tag in ('th', 'td'):
            self.cell = []
            self.cell_head = (tag == 'th')
            self.buf, old = [], self.buf
            self.cell_buf_swap = old
        elif tag == 'summary':
            self.finish_block()
            self.block = 'p'
            self.block_style = ST_BODY
            self.emit('<b>')
            self.inline.append('b')
            self.in_summary = True
        elif tag == 'details':
            self.finish_block()

    def handle_endtag(self, tag):
        if tag == 'h1' and self.block == 'skip':
            self.block = None
            self.buf = []
        elif tag in ('h1', 'h2', 'h3', 'h4', 'p', 'blockquote'):
            self.finish_block()
        elif tag in ('strong', 'b', 'em', 'i') and self.inline:
            close = {'b': '</b>', 'i': '</i>'}
            key = 'b' if tag in ('strong', 'b') else 'i'
            if key in self.inline:
                self.emit(close[key])
                self.inline.remove(key)
        elif tag == 'code' and 'code' in self.inline:
            self.emit('</font>')
            self.inline.remove('code')
        elif tag == 'a' and self.link:
            kind, suffix, _ = self.link
            if self.inline and self.inline[-1] == 'alink':
                self.emit('</a>')
                self.inline.pop()
            elif self.inline and self.inline[-1] == 'nolink':
                self.emit('</font>')
                self.inline.pop()
            if suffix:
                self.emit(f'<font color="{MUTED.hexval()}">{suffix}</font>')
            self.link = None
        elif tag == 'li':
            self.finish_block()
        elif tag in ('ul', 'ol'):
            self.finish_block()
            kind, _, items = self.lists.pop()
            if items:
                bullet = '1' if kind == 'ol' else 'bullet'
                self.story.append(ListFlowable(
                    [ListItem(it, leftIndent=14, bulletColor=MUTED)
                     for it in items],
                    bulletType=bullet, start='1', leftIndent=14))
        elif tag == 'pre':
            code = htmlmod.unescape(''.join(self.pre or '')).strip('\n')
            self.pre = None
            self.story.extend(code_block(code, compact_mode[0]))
        elif tag == 'table':
            self.finish_block()
            if self.table:
                self.story.append(render_table(self.table))
            self.table = None
        elif tag == 'tr':
            if self.row is not None:
                self.table.append(self.row)
            self.row = None
        elif tag in ('th', 'td'):
            text = self.flush_inline()
            style = ST_TABLE_HEAD if self.cell_head else (
                ST_TOOL if compact_mode[0] else ST_TABLE_CELL)
            self.row.append(Paragraph(text or ' ', style))
            self.buf = self.cell_buf_swap
        elif tag == 'summary':
            if 'b' in self.inline:
                self.emit('</b>')
                self.inline.remove('b')
            self.finish_block()
            self.in_summary = False

    def handle_data(self, data):
        if self.pre is not None:
            self.pre.append(data)
        elif self.block in ('p', 'h2', 'h3', 'h4', 'quote', 'li', 'th', 'td') \
                or self.cell is not None or self.block == 'skip':
            if self.block == 'skip':
                return
            self.emit(htmlmod.escape(data) if data.strip() else data)


H2 = st('H2', fontName=BODY_BOLD, fontSize=14, leading=18, spaceBefore=14,
        spaceAfter=4)
H3 = st('H3', fontName=BODY_BOLD, fontSize=11.5, leading=15, spaceBefore=10,
        spaceAfter=3)
H4 = st('H4', fontName=BODY_BOLD, fontSize=10, leading=14, spaceBefore=8,
        spaceAfter=2)


def quote_box(para):
    bar = Paragraph('<font color="#ffffff">.</font>',
                    ParagraphStyle('bar', fontSize=2, leading=2))
    t = Table([[bar, para]], colWidths=[3.2, CONTENT_W - 3.2])
    t.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, -1), ACCENT),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LEFTPADDING', (0, 0), (0, -1), 0),
        ('RIGHTPADDING', (0, 0), (0, -1), 0),
        ('LEFTPADDING', (1, 0), (1, -1), 10),
        ('TOPPADDING', (0, 0), (-1, -1), 4),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
    ]))
    return t


def render_table(rows):
    n = max(len(r) for r in rows)
    rows = [r + [Paragraph(' ', ST_TABLE_CELL)] * (n - len(r)) for r in rows]
    t = Table(rows, colWidths=[CONTENT_W / n] * n, repeatRows=1)
    style = [
        ('BACKGROUND', (0, 0), (-1, 0), INK),
        ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('GRID', (0, 0), (-1, -1), 0.5, LINE),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
        ('LEFTPADDING', (0, 0), (-1, -1), 6),
        ('RIGHTPADDING', (0, 0), (-1, -1), 6),
    ]
    for i in range(1, len(rows)):
        if i % 2 == 0:
            style.append(('BACKGROUND', (0, i), (-1, i), HexColor('#f4f7f6')))
    t.setStyle(TableStyle(style))
    return t


def code_block(text, compact):
    """Dark code panel. Chunked so long listings can flow across pages."""
    style = ST_CODE_SM if compact else ST_CODE
    lines = text.strip('\n').split('\n') or ['']
    out = []
    for i in range(0, len(lines), 42):
        pre = Preformatted('\n'.join(lines[i:i + 42]), style)
        t = Table([[pre]], colWidths=[CONTENT_W])
        t.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, -1), CODE_BG),
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('LEFTPADDING', (0, 0), (-1, -1), 9),
            ('RIGHTPADDING', (0, 0), (-1, -1), 9),
            ('TOPPADDING', (0, 0), (-1, -1), 8),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 8),
        ]))
        out.append(t)
    return out


def figure(path, caption):
    img_w = CONTENT_W
    w, h = PILImage.open(path).size
    img = Image(str(path), width=img_w, height=img_w * h / w)
    if not caption:
        return [img]
    return [img, Paragraph(htmlmod.escape(caption), ST_CAPTION)]


# ------------------------------------------------------------- atlas -------


def atlas_figures():
    out = []
    for i, (slug, title, question) in enumerate(CANVASES, 1):
        path = ROOT / 'docs/architecture/drawio' / f'{slug}.png'
        title_para = Paragraph(
            f'<font color="{ACCENT.hexval()}">Canvas {i:02d}</font>&nbsp;&nbsp;{htmlmod.escape(title)}',
            ST_FIGTITLE)
        out.append(KeepTogether(
            [title_para] + figure(path, f'Canvas {i:02d} — {question}')))
    return out


def chapter_flowables(key, title, relative, is_atlas):
    current_key[0] = key
    compact_mode[0] = (key == 'appendix')
    source = ROOT / relative
    b = Builder(source)
    if is_atlas:
        intro = md_to_html(relative).split('<h2', 1)[0]
        b.feed(intro)
        b.finish_block()
        story = list(b.story)
        story.extend(atlas_figures())
        return story
    b.feed(md_to_html(relative))
    b.finish_block()
    return b.story


# ------------------------------------------------------------- document ----

CHAPTER_ANCHOR = '<a name="chap-%s"/>'


def chapter_opener(number, title, key):
    kick = Paragraph(f'Chapter {number:02d}' if number else 'Preface', ST_KICKER)
    head = Paragraph(CHAPTER_ANCHOR % key + htmlmod.escape(title),
                     ParagraphStyle(
        'ChapterTitle', parent=H2, fontSize=24, leading=28, spaceBefore=0,
        spaceAfter=2))
    rule = HRFlowable(width='100%', thickness=1.4, color=ACCENT,
                      spaceAfter=10, spaceBefore=4)
    return [kick, head, rule]


class ManualDoc(BaseDocTemplate):
    def __init__(self, filename, **kw):
        super().__init__(filename, pagesize=A4,
                         leftMargin=MARGIN, rightMargin=MARGIN,
                         topMargin=18 * mm, bottomMargin=18 * mm, **kw)
        frame_inner = Frame(self.leftMargin, self.bottomMargin,
                            self.width, self.height, id='inner')
        frame_cover = Frame(self.leftMargin, self.bottomMargin,
                            self.width, self.height, id='cover')
        self.addPageTemplates([
            PageTemplate(id='Cover', frames=[frame_cover], onPage=cover_page),
            PageTemplate(id='Inner', frames=[frame_inner], onPageEnd=inner_page),
        ])
        self.current_chapter = ''

    def handle_documentBegin(self):
        super().handle_documentBegin()
        self.current_chapter = ''

    def afterFlowable(self, flowable):
        if isinstance(flowable, Paragraph):
            if flowable.style.name == 'ChapterTitle':
                self.notify('TOCEntry', (0, flowable.getPlainText(),
                                         self.page))
                m = re.search(r'Chapter (\d+)', flowable.getPlainText())
                self.current_chapter = flowable.getPlainText()
            elif flowable.style.name == 'H2':
                self.notify('TOCEntry', (1, flowable.getPlainText(),
                                         self.page))


def cover_page(canvas, doc):
    canvas.saveState()
    canvas.setFillColor(COVER_BG)
    canvas.rect(0, 0, PAGE_W, PAGE_H, stroke=0, fill=1)
    canvas.setFillColor(ACCENT)
    canvas.rect(0, PAGE_H - 7 * mm, PAGE_W, 7 * mm, stroke=0, fill=1)
    canvas.setFillColor(ACCENT)
    canvas.setFont(BODY_FONT if HAS_SEGOE else 'Helvetica', 9)
    canvas.drawString(MARGIN, 16 * mm, 'ada  ·  personal assistant  ·  local Windows build')
    canvas.restoreState()


def inner_page(canvas, doc):
    canvas.saveState()
    canvas.setStrokeColor(LINE)
    canvas.setLineWidth(0.6)
    canvas.line(MARGIN, 13 * mm, PAGE_W - MARGIN, 13 * mm)
    canvas.setFillColor(MUTED)
    canvas.setFont(BODY_FONT if HAS_SEGOE else 'Helvetica', 8)
    canvas.drawString(MARGIN, 10 * mm, 'ada — personal assistant')
    canvas.drawRightString(PAGE_W - MARGIN, 10 * mm, str(canvas.getPageNumber()))
    if doc.current_chapter:
        canvas.setFillColor(FAINT)
        canvas.setFont(BODY_FONT if HAS_SEGOE else 'Helvetica', 7.5)
        canvas.drawCentredString(PAGE_W / 2, PAGE_H - 12 * mm,
                                 doc.current_chapter[:90])
    canvas.restoreState()


def build():
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    doc = ManualDoc(str(OUTPUT), title='Ada — personal assistant',
                    author='Ada')
    story = []
    W = CONTENT_W

    # Cover (drawn by template; flowables position the text).
    story.append(NextPageTemplate('Cover'))
    story.append(Spacer(1, 52 * mm))
    story.append(Paragraph('LOCAL WINDOWS BUILD&nbsp;&nbsp;·&nbsp;&nbsp;SEPTEMBER 2026',
                           ST_COVER_KICK))
    story.append(Spacer(1, 4 * mm))
    story.append(Paragraph('ada', ST_COVER_TITLE))
    story.append(Spacer(1, 3 * mm))
    story.append(Paragraph('A personal assistant<br/>and working partner.',
                           ST_COVER_SUB))
    story.append(Spacer(1, 6 * mm))
    story.append(HRFlowable(width='22%', thickness=1.6, color=ACCENT,
                            spaceAfter=6, spaceBefore=0, hAlign='LEFT'))
    story.append(Paragraph(
        'The complete reading document: how Ada works, setup, every capability, '
        'system internals, the thirteen-canvas atlas, verification and limits.',
        ParagraphStyle('CoverBlurb', parent=ST_COVER_BODY, textColor=COVER_DIM)))
    story.append(Spacer(1, 38 * mm))
    story.append(Paragraph(
        'Generated from the repository guides on 30 September 2026.<br/>'
        'Rebuild with <font face="%s">python scripts/build-manual-pdf.py</font>.' % MONO,
        ST_COVER_META))
    story.append(NextPageTemplate('Inner'))
    story.append(PageBreak())

    # Contents.
    story.append(Paragraph('Contents', ParagraphStyle(
        'ContentsTitle', parent=H2, fontSize=24, leading=28, spaceAfter=2)))
    story.append(HRFlowable(width='100%', thickness=1.4, color=ACCENT,
                            spaceAfter=8, spaceBefore=4))
    toc = TableOfContents()
    toc.levelStyles = [
        ParagraphStyle('TOC0', fontName=BODY_BOLD, fontSize=11, leading=17,
                       textColor=INK, leftIndent=0),
        ParagraphStyle('TOC1', fontName=BODY_FONT, fontSize=9.5, leading=14,
                       textColor=MUTED, leftIndent=12),
    ]
    toc.dotsMinLevel = 0
    story.append(toc)

    # About this document.
    story.append(PageBreak())
    story.extend(chapter_opener(0, 'About this document', 'about'))
    for para in [
        'This document collects everything an owner needs to run, understand and verify Ada: '
        'the system walkthrough, setup, the feature directory, component internals, the diagram '
        'atlas, the verification report and the generated tool contracts.',
        'Diagrams describe the implemented local system. They are explanations, not acceptance '
        'evidence: the verification chapter states exactly what was checked and what remains open. '
        'Unresolved items live in GitHub Issues.',
        'The thirteen atlas canvases are also available as an offline zoomable viewer '
        '(docs/architecture/drawio/index.html) with editable draw.io sources.',
    ]:
        story.append(Paragraph(para, ST_BODY))

    # Chapters.
    for i, (key, title, relative, is_atlas) in enumerate(CHAPTERS, 1):
        story.append(PageBreak())
        story.extend(chapter_opener(i, title, key))
        if key == 'appendix':
            story.append(Paragraph(
                'Generated from the actual model schemas. Compact reference; '
                'use the guide chapters for ordinary requests.', ST_QUOTE))
        story.extend(chapter_flowables(key, title, relative, is_atlas))

    doc.multiBuild(story)
    print(f'Built {OUTPUT} ({OUTPUT.stat().st_size // 1024} KB)')


if __name__ == '__main__':
    build()
