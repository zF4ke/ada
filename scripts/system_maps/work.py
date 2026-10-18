"""Execution, delegation, source handling, routes and review."""
from .svg import Figure, PALETTE

def phases(panel):
    f=Figure(panel)
    f.rect(40,284,880,32,'raised','rule',16)
    f.edge([(52,300),(912,300)])
    for index in range(6):
        column=index//2; x=40+column*316; marker=x+(84 if index%2==0 else 228)
        y=132 if index%2==0 else 360
        f.node(index,x,y,248,144,'label')
        f.circle(marker,300,12,'accent' if index==3 else 'raised','accent' if index==3 else 'muted',f.front)
        f.text(marker,305,str(index+1),13,'paper' if index==3 else 'ink',600,'middle')
        f.edge([(marker,280 if index%2==0 else 320),(marker,268 if index%2==0 else 352)],arrow=False)
    f.edge([(900,316),(900,336),(124,336),(124,316)],dashed=True,arrow=False)
    return f

def delegation(panel):
    f=Figure(panel)
    f.node(0,40,152,264,144,'card')
    f.node(1,352,152,264,144,'label')
    f.node(5,656,152,264,144,'label')
    f.node(2,40,384,264,128,'paper')
    f.node(3,352,384,264,128,'paper')
    f.node(4,656,384,264,128,'pill')
    f.edge([(304,212),(352,212)])
    f.edge([(448,296),(448,328),(172,328),(172,384)])
    f.edge([(304,448),(352,448)])
    f.edge([(616,448),(656,448)])
    f.edge([(788,384),(788,296)],dashed=True)
    f.text(44,352,'Independent child workspace',15,'muted')
    return f

def documents(panel):
    f=Figure(panel)
    for offset in (16,8,0): f.rect(40+offset,164+offset,256,304,'surface','rule',0)
    f.node(0,40,164,256,144,'label')
    f.node(1,40,332,256,128,'label')
    f.node(2,360,164,264,144,'paper')
    f.node(3,656,164,264,144,'label')
    f.node(4,656,384,264,128,'label')
    f.node(5,360,384,264,128,'paper')
    f.edge([(312,228),(360,228)])
    f.edge([(624,228),(656,228)])
    f.edge([(788,308),(788,384)])
    f.edge([(656,448),(624,448)],dashed=True)
    f.edge([(360,472),(328,472),(328,396),(296,396)],dashed=True,arrow=False)
    return f

def routes(panel):
    f=Figure(panel)
    f.node(0,40,152,264,144,'label')
    f.node(1,352,152,264,144,'label')
    f.node(2,656,152,264,144,'label')
    f.rect(40,332,880,184,'paper','rule',0)
    f.text(60,360,'The attempt ledger',20,'ink',600)
    for index,x in [(3,60),(4,360),(5,660)]: f.node(index,x,376,240,128,'label')
    f.edge([(172,296),(172,332)],dashed=True)
    f.edge([(484,296),(484,332)],dashed=True)
    f.edge([(788,296),(788,332)],dashed=True)
    return f

def learning(panel):
    f=Figure(panel)
    positions=[(0,352,132),(1,656,164),(2,656,380),(3,352,408),(4,40,380),(5,40,164)]
    for index,x,y in positions:
        f.node(index,x,y,264,120,'label')
        f.icon(['note','queue','search','link','check','feedback'][index],x-4,y-24,24)
    f.rect(352,272,264,96,'tint','accent',24)
    f.text(484,308,'Retained memory',21,'ink',600,'middle')
    f.text(484,338,'Originals + supported revisions',14,'muted',400,'middle')
    f.edge([(616,192),(640,192),(640,224),(656,224)])
    f.edge([(788,284),(788,380)])
    f.edge([(656,456),(640,456),(640,472),(616,472)])
    f.edge([(352,472),(328,472),(328,456),(304,456)])
    f.edge([(172,380),(172,284)],dashed=True)
    f.edge([(304,432),(328,432),(328,320),(352,320)],dashed=True)
    f.edge([(616,320),(632,320),(632,432),(656,432)],dashed=True,arrow=False)
    return f
