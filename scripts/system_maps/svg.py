"""Small SVG primitives shared by diagrams with different visual grammars."""
import html
import textwrap

PALETTE = dict(paper='#08090a', surface='#121416', raised='#1b1e20', ink='#e7ebee', muted='#aab3bb', rule='#3a4248', accent='#9ed6c6', tint='#172824')
WIDTH, HEIGHT = 960, 600

def escape(value):
    return html.escape(str(value), quote=True)

class Figure:
    def __init__(self, panel):
        self.panel, self.back, self.links, self.front = panel, [], [], []

    def icon(self, name, x, y, size=24, color='accent'):
        paths = {
            'note': '<path d="M14 3H5v18h14V8zM14 3v5h5M8 12h8M8 16h6"/>',
            'feedback': '<path d="M4 4h16v12H9l-5 4zM8 8h8M8 12h5"/>',
            'clock': '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l4 2"/>',
            'queue': '<path d="M8 5h13M8 12h13M8 19h13M3 4v2M3 11v2M3 18v2"/>',
            'search': '<circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/>',
            'link': '<path d="m9 15 6-6M9 6l2-2a5 5 0 0 1 7 7l-2 2M8 11l-2 2a5 5 0 0 0 7 7l2-2"/>',
            'check': '<path d="M4 12l5 5L20 6"/>',
            'rule': '<path d="M5 4h14v16H5zM8 8h8M8 12h8M8 16h4"/>',
        }
        self.front.append(f'<svg x="{x}" y="{y}" width="{size}" height="{size}" viewBox="0 0 24 24" fill="none" stroke="{PALETTE[color]}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{paths[name]}</svg>')

    def text(self, x, y, value, size=16, color='ink', weight=400, anchor='start', layer=None):
        (layer if layer is not None else self.front).append(f'<text x="{x:g}" y="{y:g}" font-size="{size}" fill="{PALETTE[color]}" font-weight="{weight}" text-anchor="{anchor}">{escape(value)}</text>')

    def lines(self, x, y, value, width, size=16, color='muted', weight=400, anchor='start'):
        for index, line in enumerate(textwrap.wrap(value, max(1, int(width / (size * .52))))):
            self.text(x, y + index * (size + 6), line, size, color, weight, anchor)

    def rect(self, x, y, width, height, fill='surface', stroke='rule', radius=8, layer=None, extra=''):
        (layer if layer is not None else self.back).append(f'<rect x="{x:g}" y="{y:g}" width="{width:g}" height="{height:g}" rx="{radius}" fill="{PALETTE[fill]}" stroke="{PALETTE[stroke]}" {extra}/>')

    def circle(self, x, y, radius, fill='surface', stroke='rule', layer=None):
        (layer if layer is not None else self.back).append(f'<circle cx="{x:g}" cy="{y:g}" r="{radius:g}" fill="{PALETTE[fill]}" stroke="{PALETTE[stroke]}"/>')

    def edge(self, points, dashed=False, color='muted', arrow=True):
        if len(points) < 2 or any((a[0] != b[0] and a[1] != b[1]) or a == b for a, b in zip(points, points[1:])):
            raise ValueError('Connectors need nonzero orthogonal segments')
        # Round orthogonal corners explicitly. Connectors never take diagonal shortcuts.
        result = [f'M{points[0][0]:g} {points[0][1]:g}']
        for index, point in enumerate(points[1:-1], 1):
            previous, following = points[index-1], points[index+1]
            def near(other):
                length = abs(other[0]-point[0]) + abs(other[1]-point[1])
                ratio = min(8, length/2) / length if length else 0
                return (point[0]+(other[0]-point[0])*ratio, point[1]+(other[1]-point[1])*ratio)
            before, after = near(previous), near(following)
            result.extend([f'L{before[0]:g} {before[1]:g}', f'Q{point[0]:g} {point[1]:g} {after[0]:g} {after[1]:g}'])
        result.append(f'L{points[-1][0]:g} {points[-1][1]:g}')
        marker = f' marker-end="url(#{self.panel["slug"]}-{color}-arrow)"' if arrow else ''
        self.links.append(f'<path d="{" ".join(result)}" fill="none" stroke="{PALETTE[color]}" stroke-width="1.5"{marker}{" stroke-dasharray=\"5 5\"" if dashed else ""}/>')

    def node(self, index, x, y, width=248, height=112, shape='card', focal=None):
        item = self.panel['nodes'][index]
        active = item['role'] == 'focal' if focal is None else focal
        fill, stroke = ('tint', 'accent') if active else ('surface', 'rule')
        self.front.append(f'<g data-node="{index}" data-bounds="{x},{y},{width},{height}">')
        if shape == 'label':
            self.front.append(f'<rect x="{x+1}" y="{y}" width="{width-2}" height="{height}" fill="{PALETTE["paper"]}"/>')
            inset = 20
        elif shape == 'paper':
            self.rect(x, y, width, height, fill, stroke, 0, self.front)
            self.front.append(f'<path d="M{x+width-24} {y}V{y+24}H{x+width}" fill="none" stroke="{PALETTE[stroke]}"/>')
            inset = 20
        else:
            self.rect(x, y, width, height, fill, stroke, 8 if shape == 'card' else 24, self.front)
            inset = 20
        title_lines = textwrap.wrap(item['title'], max(1, int((width-inset-16)/9.5)))
        for line, title in enumerate(title_lines):
            self.text(x+inset, y+30+line*24, title, 18, 'ink', 600)
        self.lines(x+inset, y+32+len(title_lines)*24, item['body'], width-inset-16, 15)
        self.front.append('</g>')

    def render(self):
        slug, title = self.panel['slug'], self.panel['title']
        desc = self.panel['lead'] + ' ' + self.panel['caption'] + ' ' + ' '.join(node['title'] + ': ' + node['body'] for node in self.panel['nodes']) + ' ' + self.panel['note']
        defs = ''.join(f'<marker id="{slug}-{name}-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M1 1L7 4L1 7" fill="none" stroke="{PALETTE[name]}" stroke-width="1.2"/></marker>' for name in ('muted', 'accent'))
        head = f'<svg xmlns="http://www.w3.org/2000/svg" width="{WIDTH}" height="{HEIGHT}" viewBox="0 0 {WIDTH} {HEIGHT}" role="img" aria-labelledby="{slug}-title {slug}-desc"><title id="{slug}-title">{escape(title)}</title><desc id="{slug}-desc">{escape(desc)}</desc><defs>{defs}</defs><style>text{{font-family:"Segoe UI",Arial,sans-serif}}</style><rect width="960" height="600" fill="{PALETTE["paper"]}"/>'
        header = f'<text x="40" y="58" font-size="32" font-weight="600" fill="{PALETTE["ink"]}">{escape(title)}</text>'
        return head + header + ''.join(self.back+self.links+self.front) + '</svg>'

def standalone(panel, svg):
    return f'<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{escape(panel["title"])} | Ada</title><style>html,body{{margin:0;background:{PALETTE["paper"]};color:{PALETTE["ink"]};font-family:"Segoe UI",Arial,sans-serif}}main{{max-width:960px;margin:24px auto;overflow-x:auto}}svg{{display:block;min-width:960px}}</style><main>{svg}</main></html>'
