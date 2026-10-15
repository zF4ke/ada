"""Build the current Ada architecture atlas from reviewed content and layouts."""
from pathlib import Path
import json
import xml.etree.ElementTree as ET
from system_maps import core, work, operations
from system_maps.svg import standalone, escape

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs/architecture/maps'
LAYOUTS = [core.topology, core.intake, core.evidence, core.context, work.phases,
           work.delegation, work.documents, work.routes, operations.observation,
           operations.recovery, operations.adoption, core.identity, operations.reconnect,
           operations.sync, operations.schedule, operations.migration, work.learning]

def build():
    panels = json.loads((ROOT / 'docs/architecture/atlas-content.json').read_text(encoding='utf-8'))
    if len(panels) != len(LAYOUTS):
        raise ValueError('Every atlas subject needs an explicit visual grammar')
    for kind in ('svg', 'html', 'png'):
        (OUT / kind).mkdir(parents=True, exist_ok=True)
    cards = []
    for panel, layout in zip(panels, LAYOUTS):
        for source in panel['sources']:
            if not (ROOT / source).exists():
                raise ValueError(f'Missing source: {source}')
        svg = layout(panel).render()
        ET.fromstring(svg)
        slug = panel['slug']
        (OUT / 'svg' / f'{slug}.svg').write_text(svg, encoding='utf-8')
        (OUT / 'html' / f'{slug}.html').write_text(standalone(panel, svg), encoding='utf-8')
        cards.append(f'<section><a href="html/{slug}.html"><img src="svg/{slug}.svg" alt="{escape(panel["title"])}"></a><p>{escape(panel["caption"])}</p></section>')
    index = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Ada architecture atlas</title><style>body{margin:32px;background:#08090a;color:#e7ebee;font:16px/1.6 "Segoe UI",sans-serif}main{max-width:1440px;margin:auto}h1{font-size:36px}article{display:grid;grid-template-columns:repeat(auto-fit,minmax(440px,1fr));gap:40px}img{width:100%;display:block}p{color:#aab3bb;margin:12px 0}a{color:#9ed6c6}</style><main><h1>Ada architecture atlas</h1><p>Seventeen views of the implemented system. Open a diagram for its reading guide.</p><article>' + ''.join(cards) + '</article></main></html>'
    (OUT / 'index.html').write_text(index, encoding='utf-8')
    print(f'Built {len(panels)} SVG diagrams and self-contained HTML previews')

if __name__ == '__main__':
    build()
