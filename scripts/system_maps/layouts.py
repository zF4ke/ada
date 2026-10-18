"""Content-specific compositions for the handbook and editable atlas."""
from .svg import Figure, PALETTE


def sequence(panel, boundary=None):
    f = Figure(panel)
    if boundary:
        f.rect(16, 332, 928, 236, 'paper', 'rule', 16)
        f.text(36, 361, boundary, 18, 'muted')
    positions = [(32, 112), (344, 112), (656, 112), (656, 384), (344, 384), (32, 384)]
    for index, (x, y) in enumerate(positions):
        f.node(index, x, y, number=index+1)
    for a, b in [((304, 196), (344, 196)), ((616, 196), (656, 196)),
                 ((792, 280), (792, 384)), ((656, 468), (616, 468)), ((344, 468), (304, 468))]:
        f.edge([a, b], color='accent' if b == (792, 384) else 'muted')
    return f


def pairs(panel):
    f = Figure(panel)
    for row in range(3):
        y = 108 + row*160
        for index, x in [(row*2, 32), (row*2+1, 552)]:
            f.node(index, x, y, 376, 140, 'label')
        f.edge([(408, y+70), (552, y+70)])
        if row < 2:
            f.edge([(32, y+150), (928, y+150)], arrow=False, color='rule')
    return f


def topology(panel):
    f = Figure(panel)
    f.rect(328, 96, 600, 464, 'paper', 'rule', 16)
    f.text(352, 130, 'Your server PC', 19, 'muted')
    for index, x, y in [(0,32,160), (2,32,368), (1,352,160), (5,648,160), (3,352,368), (4,648,368)]:
        f.node(index, x, y, 248, 168)
    f.edge([(280, 244), (352, 244)])
    f.edge([(600, 244), (648, 244)])
    f.edge([(476, 328), (476, 368)])
    f.edge([(772, 368), (772, 328)])
    f.edge([(280, 452), (312, 452), (312, 288), (352, 288)], dashed=True)
    return f


def intake(panel):
    f = Figure(panel)
    f.node(0, 32, 112)
    f.node(1, 360, 112, 280, 168)
    f.edge([(304, 196), (360, 196)])
    for index, x in [(2,32), (3,344), (4,656)]:
        f.node(index, x, 384)
    f.edge([(420,280),(420,328),(168,328),(168,384)])
    f.edge([(500,280),(500,352),(480,352),(480,384)])
    f.edge([(580,280),(580,328),(792,328),(792,384)])
    f.text(692, 156, 'One original.', 24, 'ink', 600)
    f.lines(692, 194, 'More than one useful consequence.', 220, 22)
    return f


def evidence(panel):
    f = Figure(panel)
    for index, x, y in [(0,32,120), (1,376,120), (2,32,360), (3,376,360)]:
        f.node(index, x, y, 248, 168, 'paper' if index in (0,2) else 'card')
    f.node(4, 704, 236, 224, 184)
    for y in (204, 444):
        f.edge([(280,y),(376,y)])
        f.text(328, y-18, 'supports', 18, 'muted', anchor='middle')
    f.edge([(624,204),(664,204),(664,288),(704,288)], color='accent')
    f.text(668, 182, 'informs', 18, 'accent', anchor='middle')
    f.edge([(624,444),(676,444),(676,368),(704,368)], color='accent')
    f.text(674, 474, 'corrects', 18, 'accent', anchor='middle')
    return f


def context(panel):
    f = Figure(panel)
    f.rect(32, 180, 272, 228, 'surface', 'rule', 12)
    f.icon('folder', 52, 203, 26, 'muted')
    f.text(90, 225, 'Retained knowledge', 23, 'ink', 600)
    f.lines(52, 270, 'Search finds candidates. Each call uses selected evidence.', 228, 22)
    f.edge([(304,287),(352,287)], color='accent')
    for index, node in enumerate(panel['nodes']):
        y = 104+index*74
        active = index == 2
        f.rect(352, y, 576, 70, 'tint' if active else 'surface', 'accent' if active else 'rule', 8)
        f.front.append(f'<g data-node="{index}" data-bounds="352,{y},576,70">')
        f.icon(node['icon'], 370, y+14, 22, 'accent' if active else 'muted')
        f.text(404, y+29, node['title'], 21, 'ink', 600)
        f.text(370, y+56, node['body'], 18, 'muted')
        f.front.append('</g>')
    return f


def phases(panel):
    return sequence(panel)


def delegation(panel):
    f = Figure(panel)
    f.rect(16, 332, 928, 236, 'paper', 'rule', 16)
    f.text(480, 361, 'Independent child workspace', 18, 'muted', anchor='middle')
    for index, x, y in [(0,32,112),(1,344,112),(5,656,112),(2,32,384),(3,344,384),(4,656,384)]:
        f.node(index, x, y)
    f.edge([(304,196),(344,196)])
    f.edge([(480,280),(480,312),(168,312),(168,384)])
    f.edge([(304,468),(344,468)])
    f.edge([(616,468),(656,468)])
    f.edge([(792,384),(792,280)], dashed=True)
    return f


def documents(panel):
    f = Figure(panel)
    for index, x, y in [(0,32,112),(1,32,384),(2,344,112),(3,656,112),(4,656,384),(5,344,384)]:
        f.node(index, x, y, shape='paper' if index in (0,1,2,5) else 'label')
    f.edge([(304,196),(344,196)])
    f.edge([(616,196),(656,196)])
    f.edge([(792,280),(792,384)])
    f.edge([(656,468),(616,468)], dashed=True)
    f.edge([(344,468),(304,468)], dashed=True)
    f.edge([(168,280),(168,384)], arrow=False)
    f.text(186, 339, 'keep bytes', 18, 'muted')
    return f


def routes(panel):
    f = Figure(panel)
    f.rect(16, 332, 928, 236, 'paper', 'rule', 16)
    f.text(36, 361, 'Attempt ledger', 18, 'muted')
    for index in range(6):
        column = index % 3
        f.node(index, 32+column*312, 112 if index < 3 else 384, shape='label')
    for x in (168,480,792):
        f.edge([(x,280),(x,384)], dashed=True)
    return f


def observation(panel):
    return pairs(panel)


def recovery(panel):
    return pairs(panel)


def adoption(panel):
    return sequence(panel, 'Candidate runtime, checked before adoption')


def identity(panel):
    f = Figure(panel)
    f.text(52, 100, 'Identity', 19, 'muted')
    f.text(352, 100, 'What it identifies', 19, 'muted')
    tags = ['commandId','revisionId','activationId','taskId','attemptId','operationId / artifact hash']
    for index, (node, tag) in enumerate(zip(panel['nodes'], tags)):
        y = 120+index*72
        active = index == 4
        f.rect(32, y, 896, 68, 'tint' if active else 'paper', 'accent' if active else 'rule', 8)
        f.lines(52, y+29, tag, 260, 20, 'accent' if active else 'muted')
        f.front.append(f'<g data-node="{index}" data-bounds="352,{y},556,68">')
        f.text(352, y+28, node['title'], 22, 'ink', 600)
        f.text(352, y+54, node['body'], 18, 'muted')
        f.front.append('</g>')
    return f


def reconnect(panel):
    f = Figure(panel)
    for x, label in [(168,'Desktop client'),(480,'Ada Server'),(792,'Open views')]:
        f.text(x, 112, label, 23, 'ink', 600, 'middle')
        f.edge([(x,136),(x,564)], dashed=True, arrow=False, color='rule')
    for index, x, y in [(0,32,160),(1,344,160),(2,656,160),(4,32,384),(5,344,384),(3,656,384)]:
        f.node(index, x, y)
    f.edge([(168,356),(480,356)], dashed=True)
    f.edge([(480,356),(792,356)], dashed=True)
    return f


def sync(panel):
    f = Figure(panel)
    for x, label in [(16,'PC A'),(640,'PC B')]:
        f.rect(x, 104, 304, 464, 'paper', 'rule', 16)
        f.text(x+24, 138, label, 23, 'ink', 600)
    for index, x, y in [(0,32,168),(2,32,376),(1,656,168),(3,656,376)]:
        f.node(index, x, y, 272, 168, 'label')
    f.node(4, 352, 196, 256, 184)
    f.node(5, 352, 416, 256, 168, 'label')
    f.edge([(320,288),(352,288)], dashed=True)
    f.edge([(640,288),(608,288)], dashed=True)
    f.edge([(480,380),(480,416)], dashed=True)
    return f


def schedule(panel):
    return sequence(panel)


def migration(panel):
    f = Figure(panel)
    for x, label in [(16,'Old server home'),(640,'Fresh server home')]:
        f.rect(x, 104, 304, 464, 'paper', 'rule', 16)
        f.text(x+24, 138, label, 23, 'ink', 600)
    for index, x, y in [(0,32,168),(1,32,376),(3,656,168),(4,656,376)]:
        f.node(index, x, y, 272, 168, 'label')
    f.node(2, 352, 196, 256, 184, 'paper')
    f.node(5, 352, 416, 256, 168, 'label')
    f.edge([(168,336),(168,376)])
    f.edge([(320,460),(336,460),(336,288),(352,288)])
    f.edge([(608,288),(624,288),(624,252),(640,252)])
    f.edge([(792,336),(792,376)])
    f.edge([(640,500),(608,500)])
    return f


def learning(panel):
    f = Figure(panel)
    for index, x, y in [(0,32,112),(1,344,112),(2,656,112),(3,656,384),(4,344,384),(5,32,384)]:
        f.node(index, x, y)
    f.edge([(304,196),(344,196)])
    f.edge([(616,196),(656,196)])
    f.edge([(792,280),(792,384)])
    f.edge([(656,468),(616,468)])
    f.edge([(344,468),(304,468)], dashed=True)
    f.edge([(480,384),(480,280)], dashed=True)
    f.text(500, 337, 'revisit', 18, 'muted')
    return f


def dreaming(panel):
    f = Figure(panel)
    f.node(0,32,112,240,184,'card')
    f.node(1,616,112,312,184)
    f.node(2,616,356,312,184,'paper')
    f.node(3,32,392,240,96)
    for center_y, first, second in [(204,'Pending','changes?'),(448,'Revisit','due?')]:
        f.front.append(f'<path d="M440 {center_y-72}L520 {center_y}L440 {center_y+72}L360 {center_y}Z" fill="{PALETTE["surface"]}" stroke="{PALETTE["rule"]}" stroke-width="2"/>')
        f.text(440,center_y-7,first,22,'ink',600,'middle')
        f.text(440,center_y+21,second,22,'ink',600,'middle')
    f.edge([(272,204),(360,204)])
    f.edge([(520,204),(616,204)],color='accent')
    f.text(568,184,'Yes',18,'accent',anchor='middle')
    f.edge([(440,276),(440,376)])
    f.text(460,334,'No',18,'muted')
    f.edge([(520,448),(616,448)],color='accent')
    f.text(568,428,'Yes',18,'accent',anchor='middle')
    f.edge([(360,448),(272,448)])
    f.text(316,428,'No',18,'muted',anchor='middle')
    return f
