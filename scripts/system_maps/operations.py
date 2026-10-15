"""Observation, recovery, adoption, connection and time."""
from .svg import Figure

def observation(panel):
    f=Figure(panel)
    labels=['Task-owned web browser','Owner-selected stream','Observed desktop window']
    for row,label in enumerate(labels):
        y=152+row*128
        f.text(40,y+20,label,16,'muted')
        f.node(row*2,296,y,280,116,'label')
        f.node(row*2+1,640,y,280,116,'label')
        f.edge([(576,y+56),(640,y+56)])
        if row<2: f.edge([(40,y+116),(920,y+116)],arrow=False,dashed=True)
    return f

def recovery(panel):
    f=Figure(panel)
    f.rect(40,152,592,152,'paper','rule',0)
    f.node(0,40,152,280,144,'paper')
    f.node(1,352,152,280,144,'label')
    f.edge([(320,216),(352,216)])
    f.node(2,40,376,264,136,'label')
    f.node(3,352,376,264,136,'label')
    f.node(4,656,152,264,144,'label')
    f.node(5,656,376,264,136,'label')
    f.edge([(304,432),(352,432)])
    f.edge([(788,296),(788,376)],dashed=True,arrow=False)
    return f

def adoption(panel):
    f=Figure(panel)
    f.node(0,40,148,264,136,'label')
    f.node(1,352,148,264,136,'label')
    f.node(2,656,148,264,136,'paper')
    f.edge([(304,208),(352,208)])
    f.edge([(616,208),(656,208)])
    f.rect(40,340,880,176,'paper','rule',0)
    f.text(60,368,'Runtime boundary',16,'muted')
    for index,x in [(3,60),(4,360),(5,660)]: f.node(index,x,384,240,128,'label')
    f.edge([(788,284),(788,312),(180,312),(180,384)],dashed=True)
    f.edge([(300,444),(360,444)])
    f.edge([(600,444),(660,444)])
    return f

def reconnect(panel):
    f=Figure(panel)
    for x,label in [(184,'Desktop client'),(484,'Ada Server'),(784,'Open views')]:
        f.text(x,156,label,20,'ink',600,'middle')
        f.edge([(x,180),(x,520)],dashed=True,arrow=False)
    for index,x,y in [(0,40,192),(1,352,192),(2,656,192),(4,40,376),(5,352,376),(3,656,376)]:
        f.node(index,x,y,264,136,'label')
    f.edge([(184,332),(484,332)],dashed=True)
    f.edge([(484,356),(784,356)],dashed=True)
    return f

def sync(panel):
    f=Figure(panel)
    f.rect(40,152,280,360,'paper','rule')
    f.rect(640,152,280,360,'paper','rule')
    f.text(60,184,'PC A',20,'ink',600);f.text(660,184,'PC B',20,'ink',600)
    for index,x,y in [(0,40,208),(1,656,208),(2,40,384),(3,656,384)]: f.node(index,x,y,264,128,'label')
    f.node(4,340,272,280,128,'pill')
    f.node(5,340,416,280,112,'label')
    f.edge([(304,280),(340,280)],dashed=True)
    f.edge([(656,280),(620,280)],dashed=True)
    f.edge([(480,400),(480,416)],dashed=True)
    return f

def schedule(panel):
    f=Figure(panel)
    f.edge([(40,312),(920,312)])
    for index in range(6):
        column=index//2; x=40+column*316; y=152 if index%2==0 else 376
        marker=x+(84 if index%2==0 else 228)
        f.node(index,x,y,248,136,'label')
        f.circle(marker,312,12,'accent' if index==3 else 'raised','accent' if index==3 else 'muted',f.front)
        f.text(marker,317,str(index+1),13,'paper' if index==3 else 'ink',600,'middle')
        f.edge([(marker,296 if index%2==0 else 328),(marker,288 if index%2==0 else 368)],arrow=False)
    f.text(40,132,'Occurrence order, not elapsed time',14,'muted')
    return f

def migration(panel):
    f=Figure(panel)
    f.rect(40,152,280,360,'paper','rule')
    f.rect(640,152,280,360,'paper','rule')
    f.text(60,184,'Old server home',20,'ink',600);f.text(660,184,'Fresh server home',20,'ink',600)
    for index,x,y in [(0,40,212),(1,40,380),(2,352,260),(3,656,212),(4,656,380),(5,352,412)]: f.node(index,x,y,264,128,'paper' if index==2 else 'label')
    f.edge([(320,296),(352,296)])
    f.edge([(616,296),(640,296)])
    f.text(372,160,'Verified bundle',23,'ink',600)
    f.lines(372,194,'A deliberate transfer, not a second live copy of the server.',224)
    return f
