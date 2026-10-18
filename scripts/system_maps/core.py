"""Scope, intake, evidence and working-context maps."""
from .svg import Figure, PALETTE

def topology(panel):
    f = Figure(panel)
    f.rect(300, 140, 620, 364, fill='paper')
    f.text(324, 172, 'Your Ada server PC', 16, 'muted')
    for args in [(0,40,180,220,128,'card'), (1,324,196,248,120,'card'), (2,40,368,220,128,'pill'), (3,324,360,248,120,'paper'), (4,608,360,280,120,'card'), (5,608,196,280,120,'card')]:
        f.node(*args)
    f.edge([(260,244),(324,244)])
    f.edge([(448,316),(448,360)])
    f.edge([(572,256),(608,256)])
    f.edge([(748,360),(748,316)])
    f.edge([(260,424),(280,424),(280,288),(324,288)], dashed=True)
    return f

def intake(panel):
    f = Figure(panel)
    f.node(0,40,156,264,144,'paper')
    f.node(1,372,184,280,144,'pill')
    f.edge([(304,228),(372,228)])
    for index, x in [(2,40),(3,356),(4,672)]:
        f.node(index,x,384,248,128,'label')
    f.edge([(444,328),(444,352),(56,352),(56,384)])
    f.edge([(508,328),(508,364),(372,364),(372,384)])
    f.edge([(580,328),(580,352),(688,352),(688,384)])
    f.text(700, 196, 'One original', 20, 'ink', 600)
    f.lines(700,228,'Different consequences can coexist in the same message.',212)
    return f

def evidence(panel):
    f = Figure(panel)
    for index,x,y,shape in [(0,40,164,'paper'),(1,360,164,'label'),(2,40,376,'paper'),(3,360,376,'label')]:
        f.node(index,x,y,244,144,shape)
    f.node(4,680,260,240,160,'card')
    f.edge([(284,236),(360,236)])
    f.edge([(284,448),(360,448)])
    f.text(298,218,'supports',14,'muted')
    f.text(298,430,'supports',14,'muted')
    f.edge([(604,236),(640,236),(640,312),(680,312)],color='accent')
    f.edge([(604,448),(652,448),(652,368),(680,368)],color='accent')
    f.text(620,220,'informs',14,'accent')
    f.text(620,470,'corrects',14,'accent')
    for name,x,y in [('note',244,268),('rule',564,268),('feedback',244,480),('search',564,480),('link',880,380)]:
        f.icon(name,x,y,24)
    return f

def dreaming(panel):
    f = Figure(panel)
    f.node(0,40,148,208,140,'label')
    f.node(1,552,152,368,140,'card')
    f.node(2,552,376,368,144,'paper')
    f.node(3,40,400,208,72,'pill')
    for center, top, first, second in [(400,140,'Pending','evidence?'),(400,364,'Revisit','due?')]:
        f.front.append(f'<path d="M{center} {top}L{center+96} {top+72}L{center} {top+144}L{center-96} {top+72}Z" fill="{PALETTE["paper"]}" stroke="{PALETTE["rule"]}"/>')
        f.text(center,top+66,first,17,'ink',600,'middle')
        f.text(center,top+90,second,17,'ink',600,'middle')
    f.edge([(248,212),(304,212)])
    f.edge([(496,212),(552,212)],color='accent')
    f.text(524,192,'Yes',14,'muted',anchor='middle')
    f.edge([(400,284),(400,364)])
    f.text(420,330,'No',14,'muted')
    f.edge([(496,436),(552,436)],color='accent')
    f.text(524,416,'Yes',14,'muted',anchor='middle')
    f.edge([(304,436),(248,436)])
    f.text(276,416,'No',14,'muted',anchor='middle')
    f.icon('check',40,112)
    f.icon('queue',876,252)
    f.icon('clock',876,480)
    f.text(40,560,'Each batch can retrieve related evidence. Due does not mean the whole store is reviewed.',16,'muted')
    return f

def context(panel):
    f = Figure(panel)
    f.text(40,254,'Retained knowledge',20,'ink',600)
    f.lines(40,288,'Search proposes candidates. The model selects the evidence it needs.',228)
    f.edge([(288,302),(336,302)],color='accent')
    for index,node in enumerate(panel['nodes']):
        y = 152 + index*60
        f.rect(336,y,584,56,'tint' if index==2 else 'surface','accent' if index==2 else 'rule',0)
        f.front.append(f'<g data-node="{index}" data-bounds="336,{y},584,56">')
        f.text(356,y+22,node['title'],17,'ink',600)
        f.text(356,y+44,node['body'],14,'muted')
        f.front.append('</g>')
    return f

def identity(panel):
    f=Figure(panel)
    f.text(40,152,'Identity',16,'muted')
    f.text(352,152,'What remains distinguishable',16,'muted')
    tags=['commandId','revisionId','activationId','taskId','attemptId','operationId / artifact hash']
    for index,(node,tag) in enumerate(zip(panel['nodes'],tags)):
        y=180+index*56
        f.rect(40,y,880,52,'tint' if index==4 else 'paper','rule',0)
        if index == 5:
            f.text(56,y+22,'operationId /',16,'muted')
            f.text(56,y+44,'artifact hash',16,'muted')
        else:
            f.text(56,y+30,tag,16,'accent' if index==4 else 'muted')
        f.front.append(f'<g data-node="{index}" data-bounds="352,{y},552,52">')
        f.text(352,y+22,node['title'],17,'ink',600)
        f.text(352,y+44,node['body'],14,'muted')
        f.front.append('</g>')
    return f
