"""Render the editable atlas manifest directly as accessible SVG and draw.io."""
from pathlib import Path
import html, json, textwrap
import xml.etree.ElementTree as ET
ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'docs/architecture/drawio'
PANELS=json.loads((ROOT/'docs/architecture/atlas-content.json').read_text(encoding='utf-8'))
OUT.mkdir(parents=True, exist_ok=True)
INK,MUTED,RULE,ACCENT='#e5e9ed','#adb6bf','#3e484d','#9ed6c6'
def text(x,y,value,size=16,color=INK,weight=400):
    return f'<text x="{x}" y="{y}" fill="{color}" font-family="Segoe UI,Arial,sans-serif" font-size="{size}" font-weight="{weight}">{html.escape(value)}</text>'
def geometry(layout,count):
    if layout=='parallel':return [(x,y,400,108) for y in (156,292,428) for x in (40,520)],[(0,1),(2,3),(4,5)]
    if layout=='branch':return [(40,164,264,144),(348,164,264,144),(40,384,264,144),(348,384,264,144),(656,384,264,144)],[(0,1),(1,2),(1,3),(1,4)]
    if layout=='overview':return [(x,y,264,144) for y in (164,384) for x in (40,348,656)],[(0,1),(1,2),(1,3),(1,4),(1,5)]
    return [(40,164,264,144),(348,164,264,144),(656,164,264,144),(656,384,264,144),(348,384,264,144),(40,384,264,144)][:count],list(zip(range(count-1),range(1,count)))
def route(a,b):
    x,y,w,h=a;u,v,p,q=b
    if y==v:return [(x+w,y+h/2),(u,y+h/2)] if u>x else [(x,y+h/2),(u+p,y+h/2)]
    if x==u:return [(x+w/2,y+h),(u+p/2,v)]
    mid=(y+h+v)/2
    return [(x+w/2,y+h),(x+w/2,mid),(u+p/2,mid),(u+p/2,v)]
combined=ET.Element('mxfile',{'host':'Ada'})
for panel in PANELS:
    slug=panel['slug'];boxes,edges=geometry(panel['layout'],len(panel['nodes']))
    for source in panel['sources']:
        if not (ROOT/source).exists():raise ValueError(f'Missing source {source}')
    description=panel['lead']+' '+' '.join(node['title']+': '+node['body'] for node in panel['nodes'])+' '+panel['note']
    out=[f'<svg xmlns="http://www.w3.org/2000/svg" width="960" height="600" viewBox="0 0 960 600" role="img" aria-labelledby="{slug}-title {slug}-desc">',f'<title id="{slug}-title">{html.escape(panel["title"])}</title>',f'<desc id="{slug}-desc">{html.escape(description)}</desc>',f'<defs><marker id="{slug}-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M1 1L7 4L1 7" fill="none" stroke="{MUTED}" stroke-width="1.2"/></marker></defs>','<rect width="960" height="600" fill="#090b0c"/>',text(40,64,panel['title'],32,INK,600),text(40,100,panel['lead'],16,MUTED)]
    for a,b in edges:
        points=route(boxes[a],boxes[b]);path='M'+' L'.join(f'{x:g} {y:g}' for x,y in points)
        out.append(f'<path d="{path}" fill="none" stroke="{MUTED}" stroke-width="1.5" stroke-linejoin="round" marker-end="url(#{slug}-arrow)"/>')
    diagram=ET.Element('diagram',{'id':slug,'name':panel['title']});model=ET.SubElement(diagram,'mxGraphModel',{'page':'1','pageWidth':'960','pageHeight':'600','background':'#090b0c'});root=ET.SubElement(model,'root');ET.SubElement(root,'mxCell',{'id':'0'});ET.SubElement(root,'mxCell',{'id':'1','parent':'0'})
    def cell(key,value,x,y,w,h,style):
        item=ET.SubElement(root,'mxCell',{'id':key,'value':value,'style':style,'vertex':'1','parent':'1'});ET.SubElement(item,'mxGeometry',{'x':str(x),'y':str(y),'width':str(w),'height':str(h),'as':'geometry'})
    for key,value,y,size,color in [('title',panel['title'],24,32,INK),('lead',panel['lead'],78,16,MUTED),('note',panel['note'],556,15,MUTED)]:cell(key,value,40,y,880,40,f'text;html=1;fontFamily=Segoe UI;fontSize={size};fontColor={color};align=left;')
    for i,(node,(x,y,w,h)) in enumerate(zip(panel['nodes'],boxes)):
        fill='#14251f' if node['role']=='focal' else '#101715' if node['role']=='store' else '#111416';stroke=ACCENT if node['role']=='focal' else RULE
        out.append(f'<g data-node="{i}"><rect x="{x}" y="{y}" width="{w}" height="{h}" rx="10" fill="{fill}" stroke="{stroke}"/>')
        titles=textwrap.wrap(node['title'],28 if w==400 else 23);bodies=textwrap.wrap(node['body'],43 if w==400 else 28)
        if len(titles)>2 or len(bodies)>(2 if w==400 else 3):raise ValueError(f'Text too long {slug}: {node}')
        for j,line in enumerate(titles):out.append(text(x+20,y+34+j*25,line,18,INK,600))
        base=64 if w==400 else 88 if len(titles)==2 else 76
        for j,line in enumerate(bodies):out.append(text(x+20,y+base+j*21,line,16,MUTED))
        out.append('</g>')
        value=f'<b>{html.escape(node["title"])}</b><br><br><font color="{MUTED}" style="font-size:16px">{html.escape(node["body"])}</font>'
        cell(f'n{i}',value,x,y,w,h,f'rounded=1;arcSize=10;html=1;whiteSpace=wrap;align=left;verticalAlign=top;spacing=20;fontFamily=Segoe UI;fontSize=18;fontColor={INK};fillColor={fill};strokeColor={stroke};')
    for i,(a,b) in enumerate(edges):
        item=ET.SubElement(root,'mxCell',{'id':f'e{i}','source':f'n{a}','target':f'n{b}','style':f'edgeStyle=orthogonalEdgeStyle;rounded=1;strokeColor={MUTED};endArrow=open;','edge':'1','parent':'1'});ET.SubElement(item,'mxGeometry',{'relative':'1','as':'geometry'})
    out.append(f'<path d="M40 552H920" stroke="{RULE}"/>')
    for j,line in enumerate(textwrap.wrap(panel['note'],112)):out.append(text(40,576+j*20,line,15,MUTED))
    out.append('</svg>');svg='\n'.join(out)
    ET.fromstring(svg)
    (OUT/(slug+'.svg')).write_text('<?xml version="1.0" encoding="UTF-8"?>\n'+svg,encoding='utf-8')
    standalone=ET.Element('mxfile',{'host':'Ada'});standalone.append(diagram);ET.ElementTree(standalone).write(OUT/(slug+'.drawio'),encoding='utf-8',xml_declaration=True);combined.append(diagram)
ET.ElementTree(combined).write(OUT/'ada-system.drawio',encoding='utf-8',xml_declaration=True)
print(f'Built {len(PANELS)} SVG and editable canvases')
