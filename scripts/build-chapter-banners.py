"""Create Ada chapter artwork with a distinct motif for each subject."""
from pathlib import Path
import html
import json

OUT=Path(__file__).resolve().parents[1]/'docs/images/banners'
INK='#aab3bb'; RULE='#3a4248'; ACCENT='#9ed6c6'; PAPER='#08090a'; SURFACE='#161a1d'
WIDTH,HEIGHT=1440,240

def path(d,stroke=RULE,width=2,fill='none',extra=''):
    return f'<path d="{d}" fill="{fill}" stroke="{stroke}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round" {extra}/>'
def circle(x,y,r,fill=PAPER,stroke=RULE,width=2):
    return f'<circle cx="{x}" cy="{y}" r="{r}" fill="{fill}" stroke="{stroke}" stroke-width="{width}"/>'
def rect(x,y,w,h,fill=SURFACE,stroke=RULE,r=6,extra=''):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke}" {extra}/>'
def check(x,y,scale=1):
    return f'<g transform="translate({x} {y}) scale({scale})">'+path('M0 9L8 17L25 0',ACCENT,3)+'</g>'
def document(x,y,w=74,h=102):
    return rect(x,y,w,h,PAPER,RULE,0)+path(f'M{x+w-18} {y}V{y+18}H{x+w}')+''.join(path(f'M{x+14} {y+offset}H{x+w-14}',INK,2) for offset in (42,56,70))
def welcome():
    # The owned Ada mark meets the first turn of a continuous conversation line.
    mark='<g transform="translate(50 -30) scale(.58)">'+path('M368 154C333 181 310 251 283 303C261 345 236 361 207 353C163 342 138 310 144 264C150 214 183 172 226 171C280 170 298 229 318 283C335 331 356 355 385 343',ACCENT,26)+'</g>'
    return mark+path('M360 120H496C530 120 530 72 564 72H706C738 72 738 168 770 168H890C930 168 930 120 970 120H1280',RULE,3)+circle(496,120,7,ACCENT,ACCENT)+circle(706,72,8)+circle(890,168,8)+circle(1120,120,13,PAPER,ACCENT)+path('M1154 120H1324',ACCENT,3)+path('M1312 108L1324 120L1312 132',ACCENT,3)
def memory():
    nodes=[(184,92,9),(352,170,7),(508,66,8),(664,132,15),(840,60,7),(968,174,9),(1184,104,12),(1300,176,6)]
    routes=['M184 92C260 92 276 170 352 170','M184 92C350 92 342 66 508 66','M352 170C514 170 502 132 664 132','M508 66C586 66 586 132 664 132','M664 132C752 132 752 60 840 60','M664 132C816 132 816 174 968 174','M840 60C1012 60 1012 104 1184 104','M968 174C1076 174 1076 104 1184 104','M1184 104C1242 104 1242 176 1300 176']
    return ''.join(path(d,ACCENT if i in (2,4,6) else RULE,2) for i,d in enumerate(routes))+''.join(circle(x,y,r,ACCENT if i==3 else PAPER,ACCENT if i in (3,6) else INK) for i,(x,y,r) in enumerate(nodes))+document(92,124,62,82)+document(1270,40,62,82)
def tasks():
    ribbon=path('M100 164H322C362 164 362 78 402 78H598C638 78 638 164 678 164H874C914 164 914 78 954 78H1190',RULE,18)
    active=path('M100 164H322C362 164 362 78 402 78H598C638 78 638 164 678 164H772',ACCENT,4)
    stations=''.join(circle(x,y,12,PAPER,ACCENT if i<3 else INK,3) for i,(x,y) in enumerate([(160,164),(470,78),(780,164),(1050,78)]))
    return ribbon+active+stations+document(1220,68,84,112)+check(1248,106)+path('M1140 78H1194',INK,2)
def tools():
    # A terminal, document and observed window share one working surface.
    terminal=rect(90,50,340,144,PAPER,RULE,8)+path('M116 80H404',RULE)+path('M120 112L136 124L120 136',ACCENT,3)+path('M154 136H200',INK,3)
    bracket=path('M542 72L502 120L542 168M622 72L662 120L622 168',INK,4)+path('M598 60L566 180',ACCENT,4)
    window=rect(804,42,344,156,PAPER,RULE,8)+path('M804 70H1148',RULE)+circle(824,56,3,INK,INK,1)+circle(838,56,3,INK,INK,1)+rect(826,90,120,82,SURFACE,RULE,2)+path('M976 100H1124M976 122H1096M976 144H1112',INK,2)+path('M1048 158L1048 188L1058 178L1068 196L1076 192L1066 174L1080 174Z',ACCENT,2,PAPER)
    return terminal+bracket+document(704,78,62,90)+window+path('M1230 82L1262 120L1230 158M1314 82L1282 120L1314 158',RULE,4)
def quality():
    slices=''.join(path(f'M{120+i*26} {170-i*24}L{350+i*26} {170-i*24}L{422+i*26} {116-i*24}',INK if i==2 else RULE,2) for i in range(3))
    checks=''.join(circle(x,120,28,PAPER,ACCENT if i==2 else RULE)+check(x-13,110,.9) for i,x in enumerate((620,850,1080)))
    links=path('M450 120H590M650 120H820M880 120H1050M1110 120H1296',RULE,2)
    return slices+links+checks+circle(1320,120,20,ACCENT,ACCENT)+path('M1311 120L1318 127L1330 112',PAPER,3)

ART=[('welcome','Start with Ada',welcome),('memory','Sources, memory and their connections',memory),('tasks','Progress through durable work',tasks),('tools','A workbench for files, commands and app interaction',tools),('quality','Build, check and verify the running result',quality)]
OUT.mkdir(parents=True,exist_ok=True)
manifest=[]
for slug,title,draw in ART:
    svg=f'<svg xmlns="http://www.w3.org/2000/svg" width="{WIDTH}" height="{HEIGHT}" viewBox="0 0 {WIDTH} {HEIGHT}" role="img" aria-labelledby="{slug}-title {slug}-desc"><title id="{slug}-title">{html.escape(title)}</title><desc id="{slug}-desc">Original Ada chapter artwork in near-black, gray and aqua. No text is embedded in the artwork.</desc><rect width="1440" height="240" fill="{PAPER}"/>'+draw()+'</svg>'
    (OUT/f'{slug}.svg').write_text(svg,encoding='utf-8')
    manifest.append(dict(slug=slug,title=title,width=WIDTH,height=HEIGHT))
(OUT/'content.json').write_text(json.dumps(manifest,indent=2)+'\n',encoding='utf-8')
print(f'Built {len(ART)} Ada chapter banners')
