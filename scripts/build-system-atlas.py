"""Build editable SVG architecture sheets and a matching vector PDF. No image generation."""
from pathlib import Path
from html import escape
import math
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont

ROOT=Path(__file__).resolve().parents[1]
OUT=ROOT/'docs/architecture/atlas'; OUT.mkdir(parents=True,exist_ok=True)
PDF=ROOT/'output/pdf/ada-system-atlas.pdf'; PDF.parent.mkdir(parents=True,exist_ok=True)
W,H=1680,1100
pdfmetrics.registerFont(TTFont('AdaRegular','C:/Windows/Fonts/segoeui.ttf'))
pdfmetrics.registerFont(TTFont('AdaBold','C:/Windows/Fonts/seguisb.ttf'))
COLORS={'blue':'#3869c8','teal':'#177d78','purple':'#7655bb','orange':'#b8682a','rose':'#ad516e','ink':'#24344b','muted':'#5e6f85','line':'#a5b3c5','paper':'#f3f6fa'}
TINTS={'blue':'#eaf0fd','teal':'#e7f4f0','purple':'#f0eafa','orange':'#fcf0e3','rose':'#f9eaf0'}
pdf=canvas.Canvas(str(PDF),pagesize=(W,H));pdf.setTitle('Ada | System atlas');pdf.setAuthor('Ada project')
svg=[]
def color(hex):return tuple(int(hex[i:i+2],16)/255 for i in (1,3,5))
def rect(x,y,w,h,fill,stroke=None,r=0):
 pdf.setFillColorRGB(*color(fill));pdf.setStrokeColorRGB(*color(stroke or fill));pdf.setLineWidth(1)
 pdf.roundRect(x,H-y-h,w,h,r,stroke=bool(stroke),fill=1)
 svg.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{r}" fill="{fill}" stroke="{stroke or "none"}"/>')
def line(points,stroke=None,width=2,dash=False,arrow=False):
 stroke=stroke or COLORS['line'];pdf.setStrokeColorRGB(*color(stroke));pdf.setLineWidth(width);pdf.setDash([6,5] if dash else [])
 path=pdf.beginPath();path.moveTo(points[0][0],H-points[0][1])
 for x,y in points[1:]:path.lineTo(x,H-y)
 pdf.drawPath(path);pdf.setDash([])
 svg.append('<polyline points="'+' '.join(f'{x},{y}' for x,y in points)+f'" fill="none" stroke="{stroke}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round"'+(' stroke-dasharray="6 5"' if dash else '')+'/>')
 if arrow:
  x,y=points[-1];px,py=points[-2];a=math.atan2(y-py,x-px);q=[(x-10*math.cos(a-.45),y-10*math.sin(a-.45)),(x,y),(x-10*math.cos(a+.45),y-10*math.sin(a+.45))];line(q,stroke,width)
def text(x,y,value,size=18,fill=None,bold=False):
 fill=fill or COLORS['ink'];font='AdaBold' if bold else 'AdaRegular';pdf.setFillColorRGB(*color(fill));pdf.setFont(font,size);pdf.drawString(x,H-y-size*.82,value)
 svg.append(f'<text x="{x}" y="{y+size*.82}" font-family="Segoe UI, sans-serif" font-size="{size}" font-weight="{600 if bold else 400}" fill="{fill}">{escape(value)}</text>')
def wrap(value,width,size=17,font='AdaRegular'):
 rows=[];row=''
 for word in value.split():
  candidate=(row+' '+word).strip()
  if row and pdfmetrics.stringWidth(candidate,font,size)>width:rows.append(row);row=word
  else:row=candidate
 if row:rows.append(row)
 return rows
def circle(x,y,r,fill,stroke=None):
 pdf.setFillColorRGB(*color(fill));pdf.setStrokeColorRGB(*color(stroke or fill));pdf.circle(x,H-y,r,stroke=bool(stroke),fill=1)
 svg.append(f'<circle cx="{x}" cy="{y}" r="{r}" fill="{fill}" stroke="{stroke or "none"}"/>')
def icon(x,y,kind,tone):
 rect(x,y,42,42,COLORS[tone],r=11);s='#ffffff';x+=9;y+=9
 if kind=='chat':line([(x,y+2),(x+24,y+2),(x+24,y+18),(x+9,y+18),(x+3,y+24),(x+3,y+18),(x,y+18),(x,y+2)],s)
 elif kind=='db':
  for dy in [2,9,16]:line([(x,y+dy),(x+5,y+dy+3),(x+19,y+dy+3),(x+24,y+dy)],s)
  line([(x,y+2),(x,y+22),(x+5,y+24),(x+19,y+24),(x+24,y+22),(x+24,y+2)],s)
 elif kind=='screen':line([(x,y),(x+24,y),(x+24,y+17),(x,y+17),(x,y)],s);line([(x+12,y+17),(x+12,y+24),(x+5,y+24),(x+19,y+24)],s)
 elif kind=='shield':line([(x+12,y),(x+24,y+5),(x+22,y+17),(x+12,y+25),(x+2,y+17),(x,y+5),(x+12,y)],s);line([(x+6,y+12),(x+10,y+16),(x+18,y+8)],s)
 elif kind=='task':
  for dy in [2,11,20]:line([(x,y+dy),(x+3,y+dy+3),(x+7,y+dy-2)],s);line([(x+11,y+dy),(x+24,y+dy)],s)
 elif kind=='code':line([(x+7,y+3),(x,y+12),(x+7,y+21)],s);line([(x+17,y+3),(x+24,y+12),(x+17,y+21)],s)
 elif kind=='folder':line([(x,y+5),(x+8,y+5),(x+11,y+1),(x+24,y+1),(x+24,y+23),(x,y+23),(x,y+5)],s)
 else:
  pts=[(x+3,y+4),(x+22,y+7),(x+10,y+23)];line([pts[0],pts[1],pts[2],pts[0]],s)
  for a,b in pts:circle(a,b,3.7,s)
def begin(title,subtitle,index):
 global svg;svg=[f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" role="img" aria-labelledby="title desc"><title id="title">{escape(title)}</title><desc id="desc">{escape(subtitle)}</desc>']
 rect(0,0,W,H,COLORS['paper']);rect(46,44,52,52,COLORS['teal'],r=16);text(61,48,'a',40,'#ffffff',True)
 text(119,47,'ADA / SYSTEM ATLAS',15,COLORS['muted'],True);text(119,77,title,38,bold=True);text(65,139,subtitle,19,COLORS['muted'])
 text(65,1047,'IMPLEMENTED STRUCTURE  /  26 SEPTEMBER 2026',13,COLORS['muted'],True)
 text(1150,1047,'Validation limits: docs/guide/validation.md',13,COLORS['muted']);text(1570,1043,f'{index:02d}',24,COLORS['teal'],True)
def group(x,y,w,h,title,tone):
 rect(x,y,w,h,TINTS[tone],r=18);text(x+20,y+18,title,16,COLORS[tone],True)
def node(x,y,title,body,tone='teal',kind='nodes',w=320,h=145,tag=None):
 rect(x,y,w,h,'#ffffff','#dce4ed',14);icon(x+18,y+18,kind,tone)
 titlelines=wrap(title,w-96,21,'AdaBold')
 if len(titlelines)>2:raise ValueError('Title too long: '+title)
 for i,v in enumerate(titlelines):text(x+76,y+19+i*25,v,21,bold=True)
 by=y+max(72,25*len(titlelines)+30)
 rows=wrap(body,w-36,17)
 if by-y+len(rows)*23>h-10:raise ValueError('Body too long: '+title+' '+str(rows))
 for i,v in enumerate(rows):text(x+18,by+i*23,v,17,COLORS['muted'])
 if tag:text(x+w-50,y+20,tag,12,COLORS[tone],True)
def edge(points,label=None,tone='teal',labelpos=None,dash=False):
 line(points,COLORS[tone],2.5,dash,True)
 if label and labelpos:
  x,y=labelpos;tw=pdfmetrics.stringWidth(label,'AdaRegular',14)+16;rect(x-5,y-3,tw,24,COLORS['paper'],r=4);text(x+3,y,label,14,COLORS[tone])
def callout(title,body,tone='teal'):
 rect(65,872,1545,128,'#ffffff','#dce4ed',16);icon(85,893,'shield',tone);text(145,895,title,21,bold=True)
 for i,v in enumerate(wrap(body,1430,18)):text(85,942+i*25,v,18,COLORS['muted'])
def end(name):
 svg.append('</svg>');(OUT/f'{name}.svg').write_text('\n'.join(svg),encoding='utf-8');pdf.showPage()

begin('The whole system','One conversation. Independent work. Shared evidence. Local control.',1)
for x,title,tone in [(45,'WINDOWS CLIENT','blue'),(445,'ADA COORDINATION','teal'),(845,'CONTEXT + ADAPTERS','purple'),(1245,'STORAGE + EXTERNAL SYSTEMS','orange')]:group(x,190,370,632,title,tone)
xs=[65,465,865,1265];ys=[250,460,670]
items=[
('Composer + outbox','Durable draft and command identity.','blue','chat'),('Local API + intake','Authenticated receipt; interpretation.','teal','chat'),('Model service','Explicit routes, stream and usage.','purple','nodes'),('Model providers','OpenRouter / Codex / Zen eligibility.','orange','nodes'),
('Working views','Conversation, Tasks, Memory, Costs.','blue','screen'),('Work coordinator','Current intent, context and resources.','teal','task'),('Connected knowledge','Sources, revisions and experience.','purple','nodes'),('SQLite + assets','Canonical state and retained bytes.','orange','db'),
('Floating windows','Apps and artifacts share identities.','blue','screen'),('Admitted tools','Record attempts; retain outcomes.','teal','code'),('Task adapters','Browser, Windows, files and programs.','purple','code'),('Observed world','Pages, files, windows and app state.','orange','folder')]
for i,item in enumerate(items):node(xs[i%4],ys[i//4],*item)
for row in [0,2]:
 for col in (range(3) if row==0 else range(1,3)):edge([(xs[col]+320,ys[row]+72),(xs[col+1],ys[row]+72)],tone=['blue','teal','purple'][col])
edge([(465,532),(385,532)],tone='teal');edge([(785,532),(865,532)],tone='purple');edge([(1185,532),(1265,532)],tone='orange')
edge([(625,395),(625,460)],'consequences',labelpos=(643,416));edge([(625,605),(625,670)],'dispatch',labelpos=(643,625))
edge([(1025,460),(1025,395)],'selected evidence',tone='purple',labelpos=(1040,416),dash=True)
callout('Recovery and self-change span the runtime','Verified checkpoints retain history. Candidate workspaces and sealed packages change code at safe points. Restore preserves later notes, Stops, deletions and known effects. Provider availability and Windows acceptance limits remain explicit.','rose')
end('01-system-map')

sheets=[
('02-conversation-work','From a message to an observed outcome','Receipt, interpretation and task completion are different events.',
 [('Owner source','A note, question, correction or task.','blue','chat'),('Atomic receipt','Original source plus command identity.','teal','db'),('Interpretation','Model proposes source-linked meaning.','purple','nodes'),('Consequences','Quiet note, reply, task or control.','teal','task'),
 ('Desktop updates','Committed events and visible results.','blue','screen'),('Observed outcome','Retain result, usage and uncertainty.','orange','db'),('Tool adapter','Execute only the admitted operation.','purple','code'),('Task admission','Intent, revision, context and resources.','teal','shield')],
 'Stop is durable intent, not a request to forget','Stop commits before cancellation. Late replies cannot restart work. If an external effect is uncertain, retain it for reconciliation rather than silently repeat it.'),
('03-memory-context','Memory becomes task context','A database can retain far more than any one model request should contain.',
 [('Original sources','Notes, imports, documents, observations.','blue','folder'),('Revisioned records','Statements, links, groups, experience.','teal','db'),('Search projections','Text plus eligible embedding generation.','purple','nodes'),('Retrieval offer','Guidance, contrary evidence and scope.','teal','nodes'),
 ('Revised knowledge','Original evidence stays inspectable.','teal','db'),('Review + learning','Delayed feedback; no reward for exposure.','orange','task'),('Task experience','Choices, combination and actual outcome.','purple','nodes'),('Selected activation','Purpose, gaps and freshness checks.','teal','shield')],
 'Deletion follows evidence; consolidation does not create truth','Shared source lineage prevents copied summaries becoming independent support. Fresh context excludes deleted or stale evidence. Requested consolidation is revisable; continuous autonomous dreaming is not enabled.'),
('04-models-tools','Models propose. Ada executes.','Provider transport is separate from authority over work and external effects.',
 [('Task context','Current goal, evidence and prior results.','teal','task'),('Model service','Enabled route, capabilities and charging.','purple','nodes'),('Provider connector','Direct API or controlled Codex proposal.','purple','code'),('Validated response','Complete text, tools, refusal or failure.','teal','shield'),
 ('Canonical outcome','Task observation, evidence and accounting.','orange','db'),('Adapter evidence','Files, browser, native input or toolkit.','orange','folder'),('Owned execution','Resource claim and process/session lifetime.','teal','code'),('Current admission','Recheck Stop and corrections before effect.','teal','shield')],
 'No hidden paid fallback','Free routing uses verified metadata and service-side price ceilings. Unknown charges stay unknown. Codex subscription calls are not raw API equivalence. The tested Zen free route is rejected and remains unverified.'),
('05-self-change','Change the system without rewinding life','Keep the evidence, switch at a safe point, and preserve later owner intent.',
 [('Owner-triggered change','Benefit, affected behavior and uncertainty.','blue','chat'),('Separate worktrees','Baseline and candidate built independently.','teal','code'),('Retained evaluation','Same criteria and observable artifacts.','purple','task'),('Sealed package','Exact bytes tied to evaluated source.','orange','folder'),
 ('Restore or retain','Refuse lossy reversal; preserve current data.','rose','shield'),('Readiness + adoption','Check actual server and open desktop.','teal','screen'),('Suspended startup','One coordinator; exact target identity.','teal','code'),('Safe-point handoff','Drain affected work and verify checkpoint.','rose','shield')],
 'Schema changes are evaluated on copies before live mutation','Forward and reverse SQL preserve retained values and exact schema identities. Both packaged runtimes open disposable copies. Under exclusive ownership, changes and their receipt commit together. A checkpoint cannot undo an external action.'),
('06-desktop','The Windows interaction path','The client presents work. The server owns its lifetime.',
 [('Top composer','Stable input, selection and draft.','blue','chat'),('Local continuity','Durable outbox; stable retry identity.','blue','db'),('Narrow bridge','Typed IPC and authenticated loopback.','teal','shield'),('Committed server state','Snapshots, replay and task updates.','teal','db'),
 ('Native windows','Main launcher, detached rail, floating views.','blue','screen'),('Bounds coordinator','Retargetable spring; manual resize wins.','blue','screen'),('Measured layout','Content-driven height with a bounded limit.','purple','nodes'),('Mounted React views','Concise state, disclosures and focus.','blue','screen')],
 'Native geometry and access need native evidence','Windows owns the outside edge. Reduced motion and opaque fallback remain available. Tests preserve focus/drafts through 100 reversals; mixed-monitor, IME, sleep and owner feel acceptance remain separate checks.'),
('07-module-map','The modules to follow in the code','Reading order through the main modules. Positions do not imply direct calls.',
 [('ConversationClient','Desktop continuity and narrow bridge calls.','blue','code'),('HTTP + runtime','Authentication, lifecycle and service wiring.','teal','code'),('Persistence worker','Private typed calls; atomic storage methods.','orange','db'),('ConversationStore','Original inputs, receipts and shared stores.','orange','db'),
 ('ChangeCandidates','Evaluation, releases and runtime hosts.','rose','code'),('LocalTools','Adapter contracts and retained artifacts.','purple','code'),('ModelService','Routes, stream lifecycle and accounting.','purple','code'),('WorkCoordinator','Claims, context, proposals and scheduling.','teal','task')],
 'Knowledge is shared across these modules','KnowledgeStore owns revisions; KnowledgeSearch offers eligible evidence; SemanticIndex owns replaceable generations. WorkStore preserves task intent, attempts and claims. ToolkitPrograms runs versioned app contracts. See the linked code inventory for every class.')]
for index,(name,title,subtitle,items,ct,cb) in enumerate(sheets,2):
 begin(title,subtitle,index);group(45,190,1590,278,'CLIENT / TRANSPORT / STORAGE' if index==7 else 'REQUEST / PREPARATION','teal');group(45,530,1590,278,'CHANGE / EXECUTION / MODELS / WORK' if index==7 else 'RESULT / CONTINUATION','purple')
 xs=[65,465,865,1265];ys=[260,610]
 for i,item in enumerate(items):node(xs[i%4],ys[i//4],*item)
 if index != 7:
  for col in range(3):edge([(xs[col]+320,332),(xs[col+1],332)],tone='teal')
  edge([(1425,405),(1425,610)],'continue',labelpos=(1445,482))
  for col in [3,2,1]:edge([(xs[col],682),(xs[col-1]+320,682)],tone='purple')
 callout(ct,cb,'rose' if index==5 else 'teal');end(name)
pdf.save();print(PDF)
