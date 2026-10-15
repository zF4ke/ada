"""Observation, recovery, adoption, connection and time."""
from .svg import Figure

def observation(panel):
    f=Figure(panel)
    for row in range(3):
        y=152+row*128
        f.node(row*2,40,y,376,116,'label')
        f.node(row*2+1,544,y,376,116,'label')
        f.edge([(416,y+56),(544,y+56)])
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
    f.edge([(788,284),(788,312),(280,312),(280,384)],dashed=True)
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
    f.rect(40,128,280,392,'paper','rule')
    f.rect(640,128,280,392,'paper','rule')
    f.text(60,164,'PC A',20,'ink',600);f.text(660,164,'PC B',20,'ink',600)
    for index,x,y in [(0,40,194),(1,640,194),(2,40,380),(3,640,380)]: f.node(index,x,y,280,128,'label')
    f.node(4,352,240,256,144,'card')
    f.node(5,352,424,256,120,'label')
    f.edge([(320,312),(352,312)],dashed=True)
    f.edge([(640,312),(608,312)],dashed=True)
    f.edge([(480,384),(480,424)],dashed=True)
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
    f.text(40,132,'Occurrence order, not elapsed time',16,'muted')
    return f

def migration(panel):
    f=Figure(panel)
    f.rect(40,152,280,392,'paper','rule')
    f.rect(640,152,280,392,'paper','rule')
    f.text(60,184,'Old server home',20,'ink',600);f.text(660,184,'Fresh server home',20,'ink',600)
    for index,x,y in [(0,40,212),(1,40,380),(3,640,212),(4,640,380)]: f.node(index,x,y,280,128,'label')
    f.node(2,352,224,264,144,'paper')
    f.node(5,352,412,264,128,'label')
    f.edge([(320,296),(352,296)])
    f.edge([(616,296),(640,296)])
    return f
