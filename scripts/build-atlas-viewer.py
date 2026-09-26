"""Package draw.io's SVG exports in one offline pan/zoom viewer."""
from pathlib import Path
import html
import re

root=Path(__file__).resolve().parents[1]
directory=root/'docs/architecture/drawio'
titles=[
('System overview','Processes, ownership and the main connections'),
('Conversation intake','From an input to quiet capture, reply or work'),
('Memory structure','Sources, revisions, evidence and emerging abilities'),
('Memory in action','Retrieval, selection, freshness and later learning'),
('Task execution','Admission, external effects, Stop and recovery'),
('Delegation and apps','Child work, shared resources and personal programs'),
('Imports and documents','Bulk notes, Discord, PDFs, images and processing'),
('Models and costs','Routes, credentials, capabilities and accounting'),
('Browser and screen','Three distinct ways to observe and act'),
('Recovery and deletion','Checkpoints, later intent and permanent erasure'),
('Self-change','Candidate evaluation, packages, handoff and reversal'),
('Data identities','How records connect across the system'),
('Desktop continuity','Drafts, navigation, reconnects and native motion'),
]
files=sorted(directory.glob('[0-9][0-9]-*.svg'))
if len(files)!=len(titles):raise ValueError('Export every canvas before building the viewer')
buttons=[]
panels=[]
for i,(path,(title,purpose)) in enumerate(zip(files,titles)):
    svg=path.read_text(encoding='utf-8')
    svg=svg.replace('color-scheme: light dark;', 'color-scheme: light;')
    path.write_text(svg,encoding='utf-8')
    svg=svg[svg.index('<svg'):]
    svg=re.sub(r'<script\b.*?</script>','',svg,flags=re.S)
    buttons.append(f'<button class="canvas-link" data-index="{i}" aria-controls="canvas-{i}"><span>{i+1:02}</span><strong>{html.escape(title)}</strong></button>')
    panels.append(f'<section class="canvas" id="canvas-{i}" data-stem="{path.stem}" data-title="{html.escape(title)}" data-purpose="{html.escape(purpose)}" aria-label="{html.escape(title)}" {"" if i==0 else "hidden"}>{svg}</section>')
template=(root/'scripts/atlas-viewer.html').read_text(encoding='utf-8')
output=template.replace('<!-- NAVIGATION -->','\n'.join(buttons)).replace('<!-- CANVASES -->','\n'.join(panels))
(directory/'index.html').write_text(output,encoding='utf-8')
print(f'Built offline viewer with {len(files)} canvases')
