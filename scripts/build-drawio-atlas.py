"""Editable architecture canvases. Render these with draw.io Desktop, not ReportLab."""
from pathlib import Path
import base64
import html
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'docs/architecture/drawio'
OUT.mkdir(parents=True, exist_ok=True)
COLORS = {'client': '#326AC4', 'runtime': '#087F8C', 'memory': '#8054BD',
          'data': '#BC701D', 'control': '#B44760', 'external': '#596779'}
TINTS = {'client': '#F0F5FE', 'runtime': '#EDF8F7', 'memory': '#F6F1FC',
         'data': '#FFF7EC', 'control': '#FCF1F3', 'external': '#F4F6F8'}
ICONS = {
    'person': '<circle cx="24" cy="14" r="7"/><path d="M10 41v-6a14 14 0 0 1 28 0v6Z"/>',
    'desktop': '<rect x="5" y="7" width="38" height="27" rx="2"/><path d="M24 34v8M15 42h18"/>',
    'chat': '<path d="M6 7h36v27H20L9 43v-9H6Z"/><path d="M14 16h20M14 24h13"/>',
    'server': '<rect x="7" y="5" width="34" height="16" rx="3"/><rect x="7" y="27" width="34" height="16" rx="3"/><path d="M14 13h2M14 35h2M25 13h9M25 35h9"/>',
    'database': '<ellipse cx="24" cy="10" rx="17" ry="6"/><path d="M7 10v28c0 8 34 8 34 0V10M7 24c0 8 34 8 34 0"/>',
    'document': '<path d="M10 4h20l9 9v31H10Z M30 4v10h9M17 23h15M17 31h15"/>',
    'graph': '<path d="M12 11l26 10-20 18-6-28"/><circle cx="12" cy="11" r="6"/><circle cx="38" cy="21" r="6"/><circle cx="18" cy="39" r="6"/>',
    'task': '<path d="m6 11 4 4 7-9M24 11h18m-36 14 4 4 7-9M24 25h18m-36 14 4 4 7-9M24 39h18"/>',
    'shield': '<path d="m24 4 17 7-2 18c-3 8-9 12-15 15-6-3-12-7-15-15L7 11Z m-9 19 6 6 12-13"/>',
    'code': '<path d="m16 10-12 14 12 14m16-28 12 14-12 14M28 5l-8 38"/>',
    'globe': '<circle cx="24" cy="24" r="20"/><ellipse cx="24" cy="24" rx="9" ry="20"/><path d="M4 24h40M8 12h32M8 36h32"/>',
    'folder': '<path d="M4 12h17l5 5h18v25H4Zm0 0V6h16l5 6"/>',
    'search': '<circle cx="20" cy="20" r="14"/><path d="m30 30 13 13"/>',
    'model': '<path d="m24 4 18 10v20L24 44 6 34V14Zm0 0v20m18-10L24 24 6 14m18 10v20"/>',
    'history': '<path d="M8 16a18 18 0 1 1-2 16M8 4v12h12M24 12v13l9 6"/>',
    'app': '<rect x="5" y="5" width="38" height="38" rx="4"/><path d="M5 16h38M16 16v27M11 10h1M18 10h1"/>',
    'key': '<circle cx="15" cy="16" r="10"/><path d="m22 23 20 20m-7-7 5-5m-12-2 5-5"/>',
}


def icon_data(kind, color):
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="{color}"/><g transform="translate(8 8)" fill="none" stroke="white" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">{ICONS[kind]}</g></svg>'
    return 'data:image/svg+xml,' + base64.b64encode(svg.encode()).decode()


class Canvas:
    def __init__(self, name, title, question, width, height):
        self.name = name
        self.width, self.height = width, height
        self.model = ET.Element('mxGraphModel', dx='1800', dy='1000', grid='1', gridSize='10', guides='1', tooltips='1', connect='1', arrows='1', fold='1', page='0', pageScale='1', pageWidth=str(width), pageHeight=str(height), background='#FFFFFF', math='0', shadow='0')
        self.root = ET.SubElement(self.model, 'root')
        ET.SubElement(self.root, 'mxCell', id='0')
        ET.SubElement(self.root, 'mxCell', id='1', parent='0')
        self.bounds = {'1': (0, 0, width, height)}
        self.serial = 0
        self.label(title, 35, 25, width-70, 65, size=38, bold=True)
        self.label(question, 37, 102, width-100, 45, size=22, color='#596779')

    def cell(self, value, x, y, w, h, style, parent='1', identity=None, link=None):
        value=value.replace(' · ',' / ').translate(str.maketrans({'“':'"','”':'"','’':"'"}))
        self.serial += 1
        identity = identity or f'n{self.serial}'
        px, py, _, _ = self.bounds[parent]
        attrs = dict(id=identity, value=value, style=style, vertex='1', parent=parent)
        if link:
            wrapper = ET.SubElement(self.root, 'object', id=identity, label=value, link=link, tooltip=link)
            attrs.pop('id'); attrs.pop('value')
            cell = ET.SubElement(wrapper, 'mxCell', **attrs)
        else:
            cell = ET.SubElement(self.root, 'mxCell', **attrs)
        ET.SubElement(cell, 'mxGeometry', x=str(x-px), y=str(y-py), width=str(w), height=str(h), **{'as': 'geometry'})
        self.bounds[identity] = (x, y, w, h)
        return identity

    def label(self, text, x, y, w, h, size=18, bold=False, color='#263448', align='left', parent='1'):
        return self.cell(text, x, y, w, h, f'text;html=0;whiteSpace=wrap;overflow=hidden;align={align};verticalAlign=middle;fontFamily=Segoe UI;fontSize={size};fontColor={color};fontStyle={1 if bold else 0};spacing=0;', parent)

    def boundary(self, title, x, y, w, h, tone='runtime', parent='1', dashed=False):
        title=title[:1]+title[1:].lower()
        for term in ['Ada','Electron','Node','SQLite','HTTP','API','Windows']:
            import re
            title=re.sub(r'\b'+term.lower()+r'\b',term,title,flags=re.I)
        identity = self.cell('', x, y, w, h, f'rounded=1;arcSize=3;fillColor={TINTS[tone]};strokeColor={COLORS[tone]};strokeWidth=1.5;dashed={int(dashed)};dashPattern=6 5;container=1;collapsible=0;', parent)
        self.label(title, x+20, y+12, w-40, 35, size=20, bold=True, color=COLORS[tone], parent=identity)
        return identity

    def node(self, title, caption, x, y, w=230, tone='runtime', icon='server', parent='1', source=None):
        link = f'https://github.com/zF4ke/ada/blob/master/{source}' if source else None
        identity = self.cell('', x, y, w, 160, 'group;container=1;collapsible=0;', parent, link=link)
        self.cell('', x+(w-64)/2, y, 64, 64, f'shape=image;imageAspect=0;aspect=fixed;image={icon_data(icon,COLORS[tone])};', identity)
        self.label(title, x, y+74, w, 42, size=21, bold=True, align='center', parent=identity)
        if caption:
            self.label(caption, x-8, y+120, w+16, 40, size=16, color='#526174', align='center', parent=identity)
        return identity

    def box(self, title, x, y, w=230, h=90, tone='runtime', parent='1', shape='rounded=1;arcSize=12;'):
        return self.cell(title, x, y, w, h, shape+f'whiteSpace=wrap;html=0;fillColor=#FFFFFF;strokeColor={COLORS[tone]};strokeWidth=1.6;fontColor=#263448;fontFamily=Segoe UI;fontSize=19;spacing=12;', parent)

    def note(self, title, text, x, y, w=360, h=130, tone='external', parent='1'):
        return self.cell(title+'\n\n'+text, x, y, w, h, f'shape=note;size=16;whiteSpace=wrap;html=0;align=left;verticalAlign=top;spacing=15;fontFamily=Segoe UI;fontSize=17;fillColor={TINTS[tone]};strokeColor={COLORS[tone]};fontColor=#344157;', parent)

    def edge(self, source, target, text='', tone='runtime', start=None, end=None, points=(), dashed=False, both=False):
        self.serial += 1
        sx,sy,sw,sh=self.bounds[source]; tx,ty,tw,th=self.bounds[target]
        dx,dy=tx+tw/2-sx-sw/2,ty+th/2-sy-sh/2
        if start is None:start=('right' if dx>=0 else 'left') if abs(dx)>abs(dy) else ('bottom' if dy>=0 else 'top')
        if end is None:end={'right':'left','left':'right','top':'bottom','bottom':'top'}[start]
        ports={'right':(1,.5),'left':(0,.5),'top':(.5,0),'bottom':(.5,1),'upper':(.5,.15),'lower':(.5,.85)}
        ex,ey=ports[start]; ix,iy=ports[end]
        style=f'edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=20;html=0;endArrow=block;endFill=1;startArrow={"block" if both else "none"};startFill=1;strokeColor={COLORS[tone]};strokeWidth=2;dashed={int(dashed)};dashPattern=6 4;fontFamily=Segoe UI;fontSize=15;fontColor={COLORS[tone]};labelBackgroundColor=#FFFFFF;spacing=6;jumpStyle=arc;jumpSize=9;exitX={ex};exitY={ey};exitDx=0;exitDy=0;entryX={ix};entryY={iy};entryDx=0;entryDy=0;'
        if sw <= 1 and tw <= 1:style=style.replace('edgeStyle=orthogonalEdgeStyle;','edgeStyle=none;')
        cell=ET.SubElement(self.root,'mxCell',id=f'e{self.serial}',value=text,style=style,edge='1',parent='1',source=source,target=target)
        geo=ET.SubElement(cell,'mxGeometry',relative='1',**{'as':'geometry'})
        if points:
            arr=ET.SubElement(geo,'Array',**{'as':'points'})
            for x,y in points:ET.SubElement(arr,'mxPoint',x=str(x),y=str(y))

    def legend(self, x, y, text):
        self.label(text,x,y,self.width-x-40,60,size=16,color='#596779')


canvases=[]

# 1. Process topology. Nested containers are real draw.io groups.
c=Canvas('01-system-topology','Ada: where each part runs','Which parts stay alive when the window closes, and who owns the data and effects?',2440,1910)
host=c.boundary('ADA PROCESSES ON YOUR WINDOWS COMPUTER',40,210,1890,1590,'client')
desktop=c.boundary('ELECTRON CLIENT  /  presentation and local continuity',80,280,1810,370,'client',host)
renderer=c.node('React views','Chat · Tasks · Memory · Costs\nRecovery · Apps',150,380,280,'client','desktop',desktop,'apps/desktop/src/renderer/main.tsx')
main=c.node('Electron main + preload','Typed IPC · window ownership\nConversationClient',710,380,300,'client','server',desktop,'apps/desktop/src/conversation.ts')
local=c.node('LocalStateStore','Draft · outbox · dismissed IDs\nClient state survives reload',1320,380,300,'data','database',desktop,'apps/desktop/src/local-state.ts')
c.edge(renderer,main,'commands / state','client',both=True)
c.edge(main,local,'persist before send','data',both=True)
server=c.boundary('STANDALONE NODE SERVER  /  independent of Electron',80,740,1810,1010,'runtime',host)
api=c.node('Authenticated HTTP API','Receipts · snapshots\nCommitted event replay',140,840,250,'runtime','server',server,'apps/server/src/http.ts')
intake=c.node('ConversationInterpreter','Serial interpretation\nNotes, replies and task intent',580,840,270,'runtime','chat',server,'apps/server/src/conversation/interpreter.ts')
work=c.node('WorkCoordinator','Independent tasks + children\nStop / revision / resource checks',1030,840,270,'runtime','task',server,'apps/server/src/work/coordinator.ts')
models=c.node('ModelService','Chosen route · attempts\nUsage and cost accounting',1510,840,260,'memory','model',server,'apps/server/src/models/service.ts')
c.edge(main,api,'authenticated loopback HTTP','client',start='bottom',end='top',points=[(860,690),(265,690)],both=True)
c.edge(api,intake,'new committed input')
c.edge(intake,work,'refresh work')
c.edge(work,models,'request / result','memory',both=True)
c.edge(intake,models,'interpretation request','memory',start='top',end='top',points=[(715,805),(1640,805)])
bus=c.box('Persistence facade  •  typed messages to one worker thread',150,1150,1160,55,'data',server)
for n in [api,intake,work]:c.edge(n,bus,'','data',start='bottom',end='top',dashed=True)
worker=c.boundary('PERSISTENCE WORKER  /  related changes commit in one SQLite transaction',120,1260,1240,430,'data',server)
db=c.node('ada.sqlite','Conversation · task journal\nKnowledge · usage · app state',210,1440,300,'data','database',worker,'apps/server/src/store.ts')
knowledge=c.node('Knowledge modules','Revisions · evidence · activation\nFTS5 + eligible vectors',790,1440,300,'memory','graph',worker,'apps/server/src/knowledge/store.ts')
c.edge(bus,db,'dispatch method','data',start='bottom',end='top',points=[(410,1230)])
c.edge(knowledge,db,'shared connection','data',both=True)
c.label('WorkStore · InterpretationStore · KnowledgeStore · ToolkitStore',175,1330,1130,50,size=19,bold=True,parent=worker)
tools=c.node('LocalTools + adapters','Files · processes · browser\nScreen · toolkit · self-change',1500,1320,280,'runtime','code',server,'apps/server/src/work/tools.ts')
c.edge(work,tools,'admitted operation','runtime',start='right',end='top',points=[(1400,920),(1400,1240),(1640,1240)])
c.edge(tools,bus,'observations via coordinator','data',start='left',end='right',points=[(1405,1400),(1405,1178)],dashed=True)
outside=c.boundary('OUTSIDE ADA’S DATABASE',2000,280,390,1470,'external',dashed=True)
provider=c.node('Model providers','OpenRouter · Codex\nZen: eligibility unresolved',2070,400,250,'memory','model',outside)
files=c.node('Managed local files','Assets · task workspaces\nPackages · checkpoints',2070,830,250,'data','folder',outside)
world=c.node('External effects','Websites · Windows apps\nFiles / processes / app actions',2070,1300,250,'external','globe',outside)
c.edge(models,provider,'provider transport','memory',start='right',end='left',points=[(1955,920),(1955,480)],both=True)
c.edge(tools,world,'execute / observe','external',both=True)
c.edge(tools,files,'retain bytes / packages','data',start='right',end='left',points=[(1960,1400),(1960,910)])
c.note('Separate lifetimes','Quit client: tasks may continue.\nStop task: durable intent changes.\nDismiss message: visibility only.',1480,1520,360,175,'client',server)
c.legend(45,1830,'Solid connectors: principal calls or transport. Dashed connectors: storage path or boundary. Storage arrows are summarized; all runtime services use Persistence. Click a component to open its implementation.')
canvases.append(c)

# 2. Intake branches; notes do not pass through the task executor.
c=Canvas('02-conversation-intake','One input can have several meanings','What is saved, what produces a reply, and what starts or changes work?',2300,1510)
client=c.boundary('CLIENT',40,210,440,1170,'client')
server=c.boundary('SERVER  /  original source and interpretations have separate identities',560,210,1680,1170,'runtime')
draft=c.node('Composer','Text + optional targetTaskId',135,320,250,'client','chat',client,'apps/desktop/src/renderer/conversation.tsx')
outbox=c.node('Durable outbox','commandId + text\nRetry the same identity',135,650,250,'client','database',client,'apps/desktop/src/local-state.ts')
receipt=c.node('Atomic capture','Source revision + receipt\nPending handling + client event',665,650,310,'data','database',server,'apps/server/src/store.ts')
context=c.node('Interpretation context','Current source, history, tasks\nHolds + retrieved knowledge',1090,360,310,'memory','graph',server,'apps/server/src/conversation/interpreter.ts')
proposal=c.node('Model proposal','interpret_input\nConsequences + source spans',1090,650,310,'memory','model',server,'apps/server/src/conversation/interpreter.ts')
commit=c.box('Validate spans, task revisions\nand evidence; commit together',1110,1010,290,115,'runtime',server)
note=c.box('Note / tentative idea\nRetain interpretation quietly',1750,370,370,105,'memory',server)
reply=c.box('Reply / clarification\nPublish an answer or question',1750,670,370,105,'client',server)
task=c.box('Start / steer / pause / Stop\nUpdate durable task intent',1750,1010,370,115,'runtime',server)
c.edge(draft,outbox,'submit','client')
c.edge(outbox,receipt,'authenticated command','client')
c.edge(receipt,outbox,'saved acknowledgment','data',start='bottom',end='bottom',points=[(820,930),(260,930)])
c.edge(receipt,proposal,'next handling job')
c.edge(context,proposal,'selected evidence','memory')
c.edge(proposal,commit,'validated consequences')
c.edge(commit,note,'zero or more','memory',start='right',end='left',points=[(1580,1060),(1580,420)])
c.edge(commit,reply,'zero or more','client',start='right',end='left',points=[(1600,1060),(1600,720)])
c.edge(commit,task,'zero or more')
c.note('Local visibility only','Dismiss hides a saved input. History reads it. Restore shows it again. None resubmits it or removes its source.',80,1040,360,250,'client',client)
c.note('Failure path','Failed handling retains the original source. Retry targets the failed interpretation; it does not create another input.',650,1030,360,240,'control',server)
c.label('A saved checkmark certifies capture. A reply is not a task result. Task completion requires its own observed evidence.',630,1300,1520,45,size=19,bold=True,parent=server)
c.legend(40,1430,'Branching is deliberate: a quiet note never has to visit the external-tool path. Source-span checks distinguish the owner’s words from the model’s interpretation.')
canvases.append(c)

# 3. Persistent memory and an illustrative connected neighborhood.
c=Canvas('03-memory-structure','Memory: records, evidence and revisable abilities','What is stored, what is derived, and why does a cluster not automatically become a skill?',2300,1710)
store=c.boundary('ONE CONNECTED BODY OF KNOWLEDGE  /  stable recordId, versioned revisionId',45,230,1470,1320,'memory')
source=c.node('Source revision S1','Owner message / import / observation\nOrigin + time + exact content',120,355,330,'data','document',store,'packages/protocol/src/knowledge.ts')
statement=c.node('Statement P1 / r1','“Use concise checklists for errands”\nPreference · explicit scope',670,355,340,'memory','document',store,'apps/server/src/knowledge/content.ts')
exception=c.node('Statement P2 / r1','“Thesis chapters need prose”\nA different scope, not global approval',1070,770,350,'memory','document',store)
feedback=c.node('Source revision S2','Later owner feedback\nAddressed choice and context',120,770,330,'data','chat',store)
experience=c.node('Experience E1','Task observations + activation IDs\nAttribution initially unassessed',650,770,350,'memory','history',store,'apps/server/src/knowledge/experience.ts')
group=c.node('Group G1','Possible ability: task planning\nShared members; revisable purpose',660,1190,360,'memory','graph',store)
relation=c.box('Relationship R1\nTyped participants + evidence\nScope + uncertainty',110,1225,365,130,'memory',store)
c.edge(source,statement,'supports','memory')
c.edge(feedback,experience,'feedback addresses','control')
c.edge(experience,statement,'choice was exposed','memory',start='top',end='bottom',dashed=True)
c.edge(group,statement,'member reference','memory',start='right',end='right',points=[(1480,1270),(1480,435)],dashed=True)
c.edge(group,experience,'member reference','memory',dashed=True)
c.edge(group,exception,'member reference','memory',start='right',end='bottom',points=[(1260,1270)],dashed=True)
c.edge(relation,group,'connects records','memory')
c.edge(feedback,relation,'evidence','data')
c.note('Illustrative records','This example is not inserted into Ada. Membership does not certify competence.',115,1400,1000,110,'external',store)
revision=c.boundary('REVISION AND PROVENANCE RULES',1580,230,650,670,'data')
r1=c.box('recordId stays stable\nrevision r1: earlier interpretation',1650,360,510,100,'data',revision)
r2=c.box('revision r2: current interpretation\nbaseRevisionId must match',1650,560,510,100,'data',revision)
c.edge(r1,r2,'new revision, not overwrite','data')
c.label('Links name records and, where required, exact revisions.\nShared original evidence counts once.\nDeletion can withhold downstream interpretations.',1630,730,550,115,size=19,parent=revision)
indices=c.boundary('REBUILDABLE DERIVATIVES',1580,960,650,590,'external',dashed=True)
fts=c.node('Lexical projection','Searchable text from typed records\nFTS5 + coverage sequence',1750,1070,300,'external','search',indices,'apps/server/src/knowledge/search.ts')
vectors=c.node('Embedding generation','Model + dimensions + input hashes\nVectors for eligible current revisions',1720,1320,360,'external','graph',indices,'apps/server/src/knowledge/index-store.ts')
c.legend(45,1610,'Canonical records are the authority. Search indexes can be rebuilt. Exposure, frequency and graph proximity do not create approval or a competence score.')
canvases.append(c)

# 4. Retrieval and learning, with a separate eligibility and action gate.
c=Canvas('04-memory-in-action','From retained knowledge to one task’s context','How can Ada remember more than fits in a model request without treating old guidance as permanent?',2540,1560)
request=c.node('Task query','Goal + task/application scope\nDirect IDs + earlier selection',65,330,310,'runtime','task',source='apps/server/src/knowledge/activation.ts')
retrieve=c.boundary('KNOWLEDGE SEARCH',455,220,1010,610,'memory')
eligible=c.box('Eligibility first\nCurrent revision · validity · deletion\nExplicit task/application exclusions',500,340,365,135,'memory',retrieve)
pools=c.box('Candidate pools\nInstructions / direct IDs\nFTS5 · vectors · experience · links',1000,340,390,135,'memory',retrieve)
offer=c.box('Knowledge offer\nDeduplicated identities + provenance\nQualifications + changed-evidence reviews',725,620,475,125,'memory',retrieve)
select=c.node('Acting model selects','Select / exclude with reasons\nReview changes · record gaps',1600,340,350,'memory','model',source='apps/server/src/knowledge/activation.ts')
activation=c.node('Committed activation','Task + revision + selected evidence\nPurpose + review disposition',2100,340,350,'data','database',source='apps/server/src/knowledge/activation.ts')
gate=c.box('Context still\ncurrent?',2100,770,350,140,'control',shape='rhombus;')
execute=c.node('Tool dispatch','Use the current selection\nRetain observed outcome',2110,1120,330,'runtime','code',source='apps/server/src/work/coordinator.ts')
refresh=c.box('Wait / obtain fresh context\nDo not execute a stale proposal',1600,800,350,110,'control')
learn=c.boundary('EXPERIENCE AND LATER REVIEW',455,1030,1450,380,'memory')
experience=c.node('Experience','Attempt observations\nContext available at dispatch',515,1150,330,'memory','history',learn,'apps/server/src/knowledge/experience.ts')
feedback=c.node('Feedback / review','Original owner evidence\nNo approval inferred from silence',995,1150,360,'control','chat',learn)
revision=c.node('Knowledge revision','Addressed choices + scope\nUncertain attribution stays uncertain',1515,1150,330,'memory','graph',learn)
c.edge(request,eligible,'query')
c.edge(eligible,pools,'eligible revisions','memory')
c.edge(pools,offer,'merge pools','memory',start='bottom',end='right',points=[(1195,590)])
c.edge(offer,select,'offer + coverage','memory',start='right',end='bottom',points=[(1775,682)])
c.edge(select,activation,'accept selection','memory')
c.edge(activation,gate,'activationId','data')
c.edge(gate,execute,'yes')
c.edge(gate,refresh,'no','control')
c.edge(refresh,select,'refresh / review','control',dashed=True)
c.edge(execute,experience,'retained attempt + outcome','data',start='bottom',end='bottom',points=[(2275,1480),(680,1480)])
c.edge(experience,feedback,'inspect addressed experience','memory')
c.edge(feedback,revision,'revise supported guidance','memory')
c.note('No extra mandatory assembler','The acting model owns selection. A separate assembler was compared, but is not the default. Embeddings are optional; missing coverage stays visible.',60,1060,330,285,'external')
c.legend(45,1510,'Requested consolidation can merge compatible interpretations or undo a merge. It preserves evidence. Continuous autonomous dreaming is not enabled.')
canvases.append(c)


def save():
    document=ET.Element('mxfile',host='Electron',agent='Ada architecture',version='31.5.3',type='device')
    for canvas in canvases:
        page=ET.SubElement(document,'diagram',id=canvas.name,name=canvas.name)
        page.append(canvas.model)
        single=ET.Element('mxfile',host='Electron',version='31.5.3',type='device')
        sub=ET.SubElement(single,'diagram',id=canvas.name,name=canvas.name)
        sub.append(ET.fromstring(ET.tostring(canvas.model)))
        ET.ElementTree(single).write(OUT/f'{canvas.name}.drawio',encoding='utf-8',xml_declaration=True)
    ET.ElementTree(document).write(OUT/'ada-system.drawio',encoding='utf-8',xml_declaration=True)
    print(f'Wrote {len(canvases)} editable canvases to {OUT}')


# 5. Task execution is a sequence with durable writes before effects.
c=Canvas('05-task-execution','Task execution, Stop and uncertain effects','Which checks happen before an action, and what happens if the owner interrupts or the process crashes?',2380,2240)
lanes=[]
for x,title,caption,tone,icon in [(90,'Owner / client','Request and control','client','person'),(540,'WorkStore','SQLite worker','data','database'),(1010,'WorkCoordinator','Scheduling and admission','runtime','task'),(1480,'ModelService','Proposal and usage','memory','model'),(1950,'Tool adapter','External operation','external','code')]:
    lanes.append(x+145)
    c.node(title,caption,x,240,290,tone,icon)
    c.cell('',x+144,425,2,1680,f'fillColor={COLORS[tone]};strokeColor=none;opacity=25;')

def message(a,b,y,text,tone='runtime',dashed=False):
    start=c.cell('',lanes[a],y,1,1,'opacity=0;strokeColor=none;fillColor=none;')
    end=c.cell('',lanes[b],y,1,1,'opacity=0;strokeColor=none;fillColor=none;')
    c.edge(start,end,text,tone,dashed=dashed)

c.label('NORMAL EXECUTION',50,430,2000,40,size=21,bold=True,color=COLORS['runtime'])
message(0,1,515,'1. Start: commandId, taskId, goal, chosen model','client')
message(2,1,620,'2. Claim current task revision + worker generation','data')
message(2,3,735,'3. Current task context + tool contracts','memory')
message(3,2,835,'4. Proposal, not an executed effect','memory',True)
message(2,1,945,'5. Admit operation: effectKey + activationId + resource claims','data')
message(2,1,1045,'6. Recheck intent/context; mark dispatch before effect','data')
message(2,4,1155,'7. Execute validated request')
message(4,2,1260,'8. Observation: outcome + result + released?','external',True)
message(2,1,1360,'9. Commit observation / continuation; later verify finish_task','data')
c.label('STOP CAN ARRIVE WHILE A MODEL OR TOOL IS RUNNING',50,1445,2100,40,size=21,bold=True,color=COLORS['control'])
message(0,1,1535,'Commit Stop and a new task revision first','control')
message(1,2,1635,'Current intent is stop; cancel active execution','control')
message(2,4,1735,'Abort owned operation / process tree','control')
message(4,2,1835,'Late result may be recorded; it cannot resume the task','external',True)
c.note('Crash after dispatch','The effect may have happened even when its result was never committed. Recover as uncertain, retain evidence and reconcile. Do not blindly execute again.',65,1940,650,230,'control')
c.note('Two different facts','outcome describes the observed effect.\nreleased describes whether the resource is free.\nA stopped process does not prove that its prior effect was undone.',850,1940,650,230,'data')
c.note('Context handoff','Under pressure, compact_task_context replaces working history with a retained handoff. read_task_history can recover prior operations. Durable intent and evidence remain outside that summary.',1635,1940,650,230,'memory')
canvases.append(c)

# 6. Concurrency and capability development are related, but not the same operation.
c=Canvas('06-delegation-toolkit','Several tasks, shared resources, new capabilities','How can a child build a missing program, and how does the original task actually use it?',2530,1690)
work=c.boundary('INDEPENDENT WORK  /  separate task IDs, revisions and continuations',50,220,960,1320,'runtime')
parent=c.node('Parent task','“Make a reading list, then add my book”\nRetains the original outcome',130,340,350,'runtime','task',work,'apps/server/src/work/delegation.ts')
other=c.node('Another task','Continues with its own intent\nNot paused by a new topic',590,340,340,'runtime','task',work)
child=c.node('Development child','Bounded goal + parent link\nSeparate workspace and observations',150,730,350,'runtime','code',work)
join=c.box('Parent waits for children\nThen reads results and verifies\nthe original requested outcome',135,1210,390,145,'runtime',work)
claims=c.node('Resource claims','Read/write keys\nConflicts wait instead of overwrite',600,750,330,'data','shield',work,'apps/server/src/work/store.ts')
c.edge(parent,child,'delegate_task')
c.edge(child,join,'await / inspect / read child file')
c.edge(other,claims,'claim before dispatch','data')
c.edge(child,claims,'same admission rules','data')
apps=c.boundary('TOOLKIT PROGRAM LIFECYCLE',1100,220,1360,920,'memory')
contract=c.node('Program contract','Manifest + input/output schemas\nState version + declared actions',1175,340,350,'memory','document',apps,'apps/server/src/toolkit/manifest.ts')
checked=c.node('Checked release','Code + fixtures + retained bytes\nStable application / release IDs',1880,340,350,'memory','shield',apps,'apps/server/src/toolkit/programs.ts')
state=c.node('ToolkitStore','Current release + operational data\nRevisioned action receipts',1180,790,350,'data','database',apps,'apps/server/src/toolkit/store.ts')
run=c.node('Program execution','Validate input and output\nCommit expected state revision',1880,790,350,'runtime','app',apps,'apps/server/src/toolkit/programs.ts')
c.edge(child,contract,'build against contract',start='top',end='left',points=[(325,640),(1050,640),(1050,420)])
c.edge(contract,checked,'register + checks','memory')
c.edge(checked,run,'selected retained release','memory')
c.edge(run,state,'result + next state','data')
c.edge(join,run,'parent uses toolkit_action',start='right',end='bottom',points=[(940,1280),(2055,1280)])
views=c.boundary('OWNER INTERACTION',1110,1430,1350,240,'client')
c.label('Apps view / generated action forms / optional checked custom view / pinned window',1160,1500,1250,55,size=22,bold=True,parent=views)
c.label('Direct UI actions still enter task coordination. Knowledge retains app references and relevant interpretations, not a second app database.',1160,1570,1250,60,size=18,parent=views)
c.edge(state,views,'shared application identity','client',start='bottom',end='top')
c.note('Parent owns completion','The parent must use the new program and inspect its result. Building it alone is insufficient.',585,1000,355,175,'control',work)
canvases.append(c)

# 7. Different inputs converge only after original bytes and identity are retained.
c=Canvas('07-imports-documents','Import, parse, index and digest are different stages','How do Discord exports, PDFs, images and bulk notes become usable evidence?',2580,1700)
inputs=c.boundary('FILES PROVIDED TO AN AUTHORIZED TASK',45,230,540,1280,'client')
textfile=c.node('Text / JSONL','Exact original bytes\nExternal namespace + source ID',150,345,330,'client','document',inputs)
discord=c.node('Discord export','Original export + author/time/order\nAttachment availability',150,745,330,'client','chat',inputs,'apps/server/src/work/discord-import.ts')
pdf=c.node('PDF / image','Verified workspace file\nHash + byte count + media type',150,1145,330,'client','folder',inputs)
intake=c.boundary('RETAIN AND PREPARE',665,230,920,1280,'data')
importer=c.node('SourceImporter','Stream bounded batches\nResume offset + ordinal',745,345,330,'data','database',intake,'apps/server/src/knowledge/importer.ts')
normalize=c.node('Discord preparation','Produce normalized source stream\nDo not discard original evidence',1120,745,330,'data','code',intake,'apps/server/src/work/discord-import.ts')
asset=c.node('Managed asset','Retained bytes + asset revision\nPage and attachment lineage',745,1145,330,'data','folder',intake,'apps/server/src/knowledge/assets.ts')
process=c.boundary('DERIVED MATERIAL AND COVERAGE',1670,230,830,1280,'memory')
sources=c.node('Source records','Commit batch + cursor together\nChanged external ID creates revision',1920,345,330,'memory','document',process,'apps/server/src/knowledge/import-store.ts')
extract=c.node('PDF extraction / rendering','Extract page text or render image\nScanned page may need vision',1730,1125,330,'memory','code',process,'apps/server/src/work/documents.ts')
vision=c.node('Vision interpretation','Explicit enabled capable model\nObservation retains source references',2120,1125,300,'memory','model',process,'apps/server/src/work/images.ts')
processing=c.box('Processing coverage\nRetained / interpreted / reviewed\nText-searchable / embedded generation',1850,735,500,155,'memory',process)
c.edge(textfile,importer,'import_sources')
c.edge(importer,sources,'idempotent batch commit','data')
c.edge(discord,normalize,'prepare_discord_import','data')
c.edge(normalize,importer,'normalized input','data',start='top',end='right',points=[(1285,590),(1095,590)])
c.edge(pdf,asset,'import_asset / import_image','data')
c.edge(asset,extract,'exact retained revision','data')
c.edge(extract,vision,'rendered page if needed','memory')
c.edge(sources,processing,'project / queue review','memory')
c.edge(extract,processing,'page evidence','memory',start='top',end='bottom',points=[(1895,975),(2100,975)])
c.note('A finished import is not finished understanding','Import receipts certify retained source batches. Text extraction is not OCR. Index completion is not proof that Ada interpreted a source correctly. Requested review digests the retained records.',690,1560,1780,135,'external')
canvases.append(c)

# 8. Routing and accounting are separate from context and tool authority.
c=Canvas('08-models-costs','Model access, capability checks and spending','What does selection authorize, and where do price, usage and failure information come from?',2450,1710)
owner=c.boundary('OWNER CONFIGURATION',40,230,580,1320,'client')
picker=c.node('Model picker','Small enabled roster + selected model\nSource-qualified score and route price',130,360,390,'client','app',owner,'apps/desktop/src/renderer/models.tsx')
keys=c.node('Connection settings','DPAPI-protected API keys\nCodex sign-in through its own account',130,790,390,'client','key',owner,'apps/server/src/models/credentials.ts')
embed=c.node('Separate embedding choice','Disabled until configured\nModel / dimensions / generation',130,1210,390,'memory','graph',owner)
service=c.boundary('MODEL SERVICE',710,230,810,1320,'memory')
route=c.box('Validate route and capability\nEnabled model + explicit providers\nFree / paid / subscription policy',840,375,550,150,'memory',service)
attempt=c.node('Attempt record','Request identity + status\nStream / tool proposals / usage',925,745,390,'data','database',service,'apps/server/src/models/service.ts')
costs=c.node('Cost accounting','Observed / estimated / unknown\nEmbedding and chat accounted separately',925,1180,390,'data','database',service,'apps/server/src/models/costs.ts')
external=c.boundary('PROVIDER ADAPTERS',1610,230,770,1320,'external',dashed=True)
oroute=c.node('OpenRouter','Catalog + endpoint metadata\nFree route has price ceilings',1800,335,390,'memory','model',external,'apps/server/src/models/openrouter.ts')
codex=c.node('Codex app-server','Controlled proposal route\nSubscription usage ≠ API charge',1800,745,390,'memory','model',external,'apps/server/src/codex/proposal.ts')
zen=c.node('Zen','Direct Responses adapter\nTested free route rejects eligibility',1800,1155,390,'control','model',external,'apps/server/src/models/zen.ts')
c.edge(picker,route,'selected route','client')
c.edge(keys,route,'connection availability','client',start='right',end='left',points=[(665,870),(665,450)])
c.edge(embed,attempt,'separate embedding request','memory',start='right',end='left',points=[(790,1290),(790,825)])
c.edge(route,attempt,'persist request identity','data')
c.edge(attempt,oroute,'explicit route','memory',start='right',end='left',points=[(1570,825),(1570,415)])
c.edge(attempt,codex,'explicit route','memory')
c.edge(attempt,zen,'explicit route','memory',start='right',end='left',points=[(1570,825),(1570,1235)])
c.edge(attempt,costs,'retained usage / charge','data')
c.note('Failure preserves work','Quota, authentication, refusal or repricing produces a retained failure. No hidden paid fallback. Unknown monetary cost is not displayed as zero. A catalog entry does not prove live account access.',740,1565,1620,135,'control')
canvases.append(c)

# 9. Browser and native desktop are different observed worlds.
c=Canvas('09-browser-screen','Browser sessions, shared frames and native input','What is Ada seeing, who owns the session, and which action can change your desktop?',2550,1750)
task=c.node('Current task','Admission + Stop + revision\nShared observation/effect identities',1090,240,350,'runtime','task',source='apps/server/src/work/coordinator.ts')
browser=c.boundary('TASK-OWNED BROWSER',45,580,770,975,'runtime')
session=c.node('Isolated browser session','Temporary profile + task owner\nPages / frames / downloads',245,695,370,'runtime','globe',browser,'apps/server/src/work/browser.ts')
observe=c.box('Observe current page\nTarget IDs + page identity\nText / screenshot evidence',205,1030,450,130,'runtime',browser)
handoff=c.box('Act on current targets\nClick / type / upload / download\nOwner handoff when needed\nContinue same session / Stop closes',205,1320,450,165,'client',browser)
share=c.boundary('OWNER-SELECTED SHARING',880,580,750,975,'client')
source=c.node('Selected window / screen','Local live source\nNo idle model calls or audio',1070,695,370,'client','desktop',share,'apps/desktop/src/screen-sharing.ts')
frame=c.box('Task requests a fresh frame\nRequest identity + timeout\nRetain bytes as evidence',1030,1030,450,130,'client',share)
stopshare=c.box('Sharing stops / source closes\nInvalidate outstanding identity\nReselect after desktop restart',1030,1320,450,140,'control',share)
native=c.boundary('NATIVE WINDOWS CONTROL',1695,580,770,975,'external')
screen=c.node('ScreenTools + helper','Observe target geometry\nTimestamp + scope + dimensions',1900,695,370,'external','desktop',native,'apps/server/src/work/screen.ts')
action=c.box('Validated native action\nFresh observation + target identity\nCoordinate click / typing',1855,1030,450,130,'external',native)
cancel=c.box('Stop / stale target / helper failure\nReject or cancel action\nRetain observed uncertainty',1855,1320,450,140,'control',native)
c.edge(task,session,'browser_*','runtime',start='bottom',end='top',points=[(1265,500),(430,500)])
c.edge(task,source,'observe_shared_screen','client',start='bottom',end='top')
c.edge(task,screen,'screen_observe / screen_act','external',start='bottom',end='top',points=[(1265,500),(2085,500)])
c.edge(session,observe,'observe before acting')
c.edge(observe,handoff,'validated browser action / handoff','client')
c.edge(source,frame,'on-demand frame','client')
c.edge(frame,stopshare,'lifetime / cancellation','control')
c.edge(screen,action,'fresh observation','external')
c.edge(action,cancel,'lifetime / validity','control')
c.note('A vision model interprets retained pixels','All three paths can produce image evidence. inspect_image selects an enabled vision-capable route. Sharing itself does not grant mouse or keyboard control; a live source does not mean continuous model observation.',70,1620,2350,120,'memory')
canvases.append(c)

# 10. Recovery has three meanings and must not be depicted as one rollback arrow.
c=Canvas('10-recovery-deletion','Recovery, deletion and newer owner intent','What can be restored, what must survive, and what can never be undone by a checkpoint?',2520,1750)
live=c.boundary('CURRENT ADA STATE',50,235,730,1280,'data')
db=c.node('Current database + assets','Notes · task intent · observations\nKnowledge revisions · app state',210,345,410,'data','database',live)
newer=c.node('Later facts that survive','Newer inputs · explicit Stops\nDeletion markers · known effects',210,835,410,'control','shield',live,'apps/server/src/restore.ts')
checkpoint=c.boundary('CHECKPOINTS',870,235,750,1280,'data')
point=c.node('Verified local snapshot','Consistent SQLite backup\nReferenced asset bytes + manifest',1040,345,410,'data','folder',checkpoint,'apps/server/src/checkpoints.ts')
restore=c.box('Preview compatible restoration\nApply older understanding as new revisions\nDo not replace current life with old bytes',1010,860,470,150,'data',checkpoint)
settings=c.box('Model settings restore is separate\nPreview access / route changes\nNever silently change charging policy',1010,1230,470,150,'memory',checkpoint)
erase=c.boundary('PERMANENT DELETION',1710,235,750,1280,'control')
plan=c.node('Preview deletion closure','Root sources → explicit derivatives\nAffected tasks / replies / managed files',1880,345,410,'control','search',erase,'apps/server/src/knowledge/deletion.ts')
markers=c.box('Commit deletion + markers\nInvalidate selected context and projections\nLate results cannot restore erased text',1835,860,470,150,'control',erase)
cleanup=c.box('Finish managed-file cleanup\nRetry incomplete cleanup\nReport checkpoints containing deleted data',1835,1230,470,150,'control',erase)
c.edge(db,point,'create + verify backup','data')
c.edge(point,restore,'selected checkpoint','data')
c.edge(newer,restore,'reconcile, preserve','control')
c.edge(point,settings,'separate settings preview','memory',dashed=True,start='right',end='right',points=[(1560,425),(1560,1305)])
c.edge(plan,markers,'reviewed fingerprint','control')
c.edge(markers,cleanup,'retained cleanup obligation','control')
c.edge(db,plan,'selected root identities','control',start='top',end='top',points=[(415,205),(2085,205)])
c.note('Outside the restore boundary','Sent messages, website changes, external files and provider-held copies do not rewind. A checkpoint cannot undo them. Original exports and older backups may still contain bytes; live deletion is not universal erasure.',80,1590,2320,130,'external')
canvases.append(c)

# 11. Self-change gate graph with a failure branch.
c=Canvas('11-self-change','Changing Ada without losing the current work','Which evidence qualifies new code, what switches, and how does a failed change recover?',2790,1850)
request=c.node('Requested improvement','Benefit + affected behavior\nCriteria + uncertainty',50,340,340,'client','chat')
candidate=c.boundary('SEPARATE DEVELOPMENT WORKSPACES',475,230,950,650,'runtime')
baseline=c.node('Baseline worktree','Clean pinned source\nRetained evaluator',555,355,330,'runtime','code',candidate)
changed=c.node('Candidate worktree','Changed source\nSame evaluation criteria',1015,355,330,'runtime','code',candidate,'apps/server/src/self-change/candidates.ts')
evidence=c.box('Compare observed behavior and artifacts\nRetain failures and earlier criteria\nReassessing criteria does not qualify different code',670,665,580,145,'runtime',candidate)
c.edge(request,baseline,'prepare_self_change')
c.edge(baseline,evidence,'baseline evidence',start='bottom',end='left',points=[(720,610)])
c.edge(changed,evidence,'candidate evidence',start='bottom',end='right',points=[(1180,610)])
seal=c.node('Stage exact bytes','Source identity + package hashes\nQualified criteria and result references',1560,355,370,'data','folder',source='apps/server/src/self-change/engine-packages.ts')
c.edge(evidence,seal,'qualified candidate','data',start='right',end='bottom',points=[(1745,737)])
safe=c.node('Safe point + checkpoint','Drain affected work\nRecheck Stop before handoff',2240,355,400,'control','shield',source='apps/server/src/self-change/engine-host.ts')
c.edge(seal,safe,'request selected change','control')
module=c.box('Compatible module change\nSame schema / installed runtime\nRuntimeHost selects retained module',630,1120,490,145,'runtime')
engine=c.box('Whole engine package\nNode + Electron + native dependencies\nExternal worker acquires ownership',1470,1120,500,145,'runtime')
schema=c.box('Schema qualification when needed\nForward / reverse SQL on copies\nBoth actual runtimes must open them',2220,1120,480,145,'data')
c.edge(safe,module,'module path','runtime',start='bottom',end='top',points=[(2440,970),(875,970)])
c.edge(safe,schema,'schema change path','data')
c.edge(safe,engine,'same-schema engine','runtime',start='left',end='top',points=[(2090,435),(2090,1030),(1720,1030)])
c.edge(schema,engine,'qualified identities','data')
ready=c.box('Suspended startup + readiness\nOne coordinator · expected package/schema\nDesktop saves draft before switching',1470,1490,500,145,'runtime')
adopt=c.box('Provisionally adopt\nRetain current data\nResume saved work',2240,1490,420,145,'runtime')
fail=c.box('Failure / reversal\nKeep data and recovery evidence\nRefuse a lossy schema reversal',660,1490,490,145,'control')
c.edge(engine,ready,'start selected package')
c.edge(module,ready,'compatible selection',start='bottom',end='left',points=[(875,1400),(1400,1400),(1400,1560)])
c.edge(ready,adopt,'ready')
c.edge(ready,fail,'not ready','control')
c.note('Preservation is necessary, not proof of improvement','Migration checks preserve retained values and exact schema identities. Startup probes do not certify changed task behavior. Benefits still need evaluation against the requested outcome; no universal future compatibility is claimed.',50,1700,2660,135,'external')
canvases.append(c)

# 12. Logical data relationships, retaining the actual field vocabulary.
c=Canvas('12-data-identities','The identities that connect the system','How do inputs, knowledge, tasks, attempts and activations refer to one another?',2580,1870)
conversation=c.boundary('ORIGINAL INPUT AND HANDLING',45,220,720,1360,'client')
knowledge=c.boundary('REVISIONED KNOWLEDGE',850,220,780,1360,'memory')
execution=c.boundary('DURABLE WORK',1715,220,780,1360,'runtime')
command=c.box('input_command\ncommand_id · fingerprint\nsource_revision_id · received_at',125,365,560,160,'client',conversation)
handling=c.box('input_handling / replies\ncommand_id · handling revision\nconsequences · taskIds · model attempt',125,785,560,160,'client',conversation)
events=c.box('client_event / pending delivery\nsequence · event identity\nReceipt and task projections for replay',125,1230,560,160,'client',conversation)
record=c.box('knowledge_record\nrecord_id · kind\ncurrent_revision_id · deleted_at',960,365,560,160,'memory',knowledge)
revision=c.box('knowledge_revision\nrevision_id · record_id · base_revision_id\ncontent_payload_id · status · validity',960,785,560,160,'memory',knowledge)
links=c.box('knowledge_link / payload\nowner revision → target record/revision\nRole + exact evidence / retained bytes',960,1230,560,160,'memory',knowledge)
task=c.box('task\ntask_id · source_command_id · parent_task_id\ngoal · model · intent · status · revision',1825,365,560,160,'runtime',execution)
op=c.box('operation + operation_attempt\noperation_id · task_id · effect_key\nattempt_id · outcome · sent_at · released',1825,785,560,160,'runtime',execution)
activation=c.box('knowledge_activation + selection\nactivation_id · task revision · offer_id\nSelected record/revision + purpose',1825,1230,560,160,'runtime',execution)
c.edge(command,handling,'one handling stream','client')
c.edge(handling,events,'committed delivery','client')
c.edge(record,revision,'one record / many revisions','memory')
c.edge(revision,links,'content and evidence','memory')
c.edge(task,op,'many operations / attempts')
c.edge(op,activation,'activation at admission','memory')
c.edge(command,revision,'exact original source','data',start='right',end='left',points=[(805,445),(805,865)])
c.edge(command,task,'source_command_id','client',start='top',end='top',points=[(405,185),(2105,185)])
c.edge(activation,revision,'selected exact evidence','memory',start='left',end='right',points=[(1670,1310),(1670,865)])
c.note('Intent is not execution status','A task can have intent=stop while an external attempt is still uncertain. A command retry has one receipt identity. A new provider retry is another accounted attempt.',75,1660,750,175,'control')
c.note('Logical relation map','These are key record families and fields, not every column or foreign key. App releases/state, index generations, model usage, checkpoints and change packages have additional identities.',905,1660,750,175,'external')
c.note('Shared atomic boundary','The storage worker commits related intent, knowledge changes and pending events together. Model/network calls and native side effects never execute inside that transaction.',1735,1660,750,175,'data')
canvases.append(c)

# 13. Client persistence and native geometry have independent responsibilities.
c=Canvas('13-desktop-continuity','Desktop continuity, navigation and motion','How do drafts, focus, reconnects and floating windows survive normal interaction?',2480,1630)
renderer=c.boundary('ISOLATED RENDERER',50,230,650,1170,'client')
composer=c.node('Mounted composer','Text / selection / focus\nOne input across working views',185,365,380,'client','chat',renderer,'apps/desktop/src/renderer/conversation.tsx')
panels=c.node('Working views','Conversation · Tasks · Apps\nMemory · Costs · Recovery',185,800,380,'client','app',renderer,'apps/desktop/src/renderer/main.tsx')
measure=c.box('Measure content + revision\nRetarget on new messages or panel changes\nKeep scroll and draft state separate',150,1180,450,140,'client',renderer)
main=c.boundary('ELECTRON MAIN PROCESS',790,230,720,1170,'client')
continuity=c.node('ConversationClient','Durable send / receipt reconciliation\nSnapshots + committed event cursor',950,365,400,'client','server',main,'apps/desktop/src/conversation.ts')
local=c.node('LocalStateStore','Draft + outbox + controls + app actions\nDismissed IDs are client presentation',950,800,400,'data','database',main,'apps/desktop/src/local-state.ts')
spring=c.box('Native presentation coordinator\nHeight spring; bounded by work area\nManual resize takes priority',915,1180,470,140,'client',main)
outside=c.boundary('INDEPENDENT LIFETIMES',1600,230,790,1170,'runtime')
server=c.node('Detached server','Owns tasks and durable knowledge\nReconnect is not task recreation',1800,365,390,'runtime','server',outside,'apps/desktop/src/connection.ts')
windows=c.node('Native windows','Main launcher + detached rail\nArtifact and application windows',1800,800,390,'client','desktop',outside,'apps/desktop/src/navigation-window.ts')
access=c.box('Interaction alternatives\nKeyboard and focus controls\nReduced motion / opaque material',1750,1180,490,140,'client',outside)
c.edge(composer,continuity,'typed preload bridge','client',both=True)
c.edge(continuity,server,'authenticated HTTP + replay','runtime',both=True)
c.edge(continuity,local,'persist retry identities','data',both=True)
c.edge(composer,panels,'same conversation / target','client')
c.edge(panels,measure,'current content','client')
c.edge(measure,spring,'desired height','client')
c.edge(spring,windows,'native bounds','client',start='right',end='bottom',points=[(1550,1250),(1550,1060),(1995,1060)])
c.edge(windows,access,'platform preference / focus','client')
c.note('Recovery behavior','A crashed client reconnects and reconciles its outbox. A server restart recovers committed task state. Explicit Stops remain Stop; a draft remains a draft. Hiding, quitting and stopping work are separate actions.',80,1480,2270,130,'control')
canvases.append(c)

if __name__=='__main__':save()
