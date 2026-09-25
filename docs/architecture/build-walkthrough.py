"""Build Ada's presentation walkthrough. Requires reportlab==5.0.1 and Segoe UI.

Coordinates use a top-left origin. Text overflow fails the build instead of clipping.
The diagrams separate implemented mechanisms from selected, unimplemented design.
"""
from pathlib import Path
from html import escape
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.colors import HexColor
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Paragraph

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "output/pdf/ada-system-walkthrough.pdf"
OUTPUT.parent.mkdir(parents=True, exist_ok=True)
for name, filename in [("Ada", "segoeui.ttf"), ("AdaSemibold", "seguisb.ttf")]:
    pdfmetrics.registerFont(TTFont(name, str(Path("C:/Windows/Fonts") / filename)))

W, H = 960, 540
BG, PANEL, TEXT = "#111920", "#1b2731", "#f0f4f5"
MUTED, LINE, GREEN, BLUE, GOLD = "#afbfca", "#405361", "#a5dbc6", "#aacdf2", "#e3c596"
c = canvas.Canvas(str(OUTPUT), pagesize=(W, H), pageCompression=1)
c.setTitle("Ada: system and pipelines")
c.setAuthor("Ada project")
PAGE = 0


def text(value, x, y, width, size=15, color=TEXT, bold=False, max_height=None):
    style = ParagraphStyle("p", fontName="AdaSemibold" if bold else "Ada", fontSize=size,
                           leading=size * 1.35, textColor=HexColor(color), spaceAfter=0)
    paragraph = Paragraph(escape(value).replace("\n", "<br/>"), style)
    _, height = paragraph.wrap(width, H)
    if max_height is not None and height > max_height:
        raise ValueError(f"Page {PAGE}: text overflow ({height} > {max_height}): {value}")
    paragraph.drawOn(c, x, H - y - height)
    return height


def box(x, y, width, height, fill=PANEL, stroke=LINE, dashed=False):
    c.saveState()
    c.setFillColor(HexColor(fill)); c.setStrokeColor(HexColor(stroke)); c.setLineWidth(.8)
    if dashed: c.setDash(4, 3)
    c.roundRect(x, H-y-height, width, height, 9, stroke=1, fill=1)
    c.restoreState()


def arrow(x1, y1, x2, y2, color=GREEN, label=None):
    from math import atan2, cos, sin
    c.saveState(); c.setStrokeColor(HexColor(color)); c.setFillColor(HexColor(color)); c.setLineWidth(1.5)
    c.line(x1, H-y1, x2, H-y2)
    angle = atan2(y2-y1, x2-x1)
    path = c.beginPath(); path.moveTo(x2, H-y2)
    for offset in [-.48, .48]:
        path.lineTo(x2-7*cos(angle+offset), H-(y2-7*sin(angle+offset)))
    path.close(); c.drawPath(path, fill=1, stroke=0)
    c.restoreState()
    if label: text(label, min(x1, x2), min(y1, y2)-23, max(80, abs(x2-x1)), 11, MUTED)


def node(x, y, width, title, body, height=124, category=None, planned=False):
    box(x, y, width, height, stroke=BLUE if planned else LINE, dashed=planned)
    top = y+16
    if category:
        text(category, x+16, top, width-32, 10, BLUE if planned else GREEN, True, 15); top += 21
    heading = text(title, x+16, top, width-32, 18, bold=True, max_height=50)
    text(body, x+16, top+heading+10, width-32, 13, MUTED, max_height=y+height-14-(top+heading+10))


def page(title, subtitle, status, source):
    global PAGE
    if PAGE: c.showPage()
    PAGE += 1
    c.setFillColor(HexColor(BG)); c.rect(0, 0, W, H, fill=1, stroke=0)
    text("Ada", 44, 24, 80, 13, GREEN, True)
    text(status, 730, 24, 186, 11, GREEN if status == "Implemented" else BLUE, True)
    text(title, 44, 66, 872, 29, bold=True, max_height=79)
    text(subtitle, 44, 111, 850, 14, MUTED, max_height=40)
    c.setStrokeColor(HexColor(LINE)); c.line(44, 36, 916, 36)
    text(source, 44, 511, 805, 9, MUTED, max_height=15)
    text(f"{PAGE:02}", 884, 508, 32, 12, GREEN, True)


def row(items, y=190, height=142, planned=False, connected=True):
    gap = 24; width = (872-gap*(len(items)-1))/len(items)
    for index, (title, body) in enumerate(items):
        x = 44+index*(width+gap)
        pending = planned if isinstance(planned, bool) else index in planned
        node(x, y, width, title, body, height, planned=pending)
        if index and connected: arrow(x-gap+4, y+height/2, x-4, y+height/2, BLUE if pending else GREEN)


def note(title, body, y=383, color=GREEN):
    c.setStrokeColor(HexColor(color)); c.setLineWidth(3); c.line(45, H-y, 45, H-y-74)
    text(title, 62, y-1, 834, 17, color, True, 27)
    text(body, 62, y+31, 817, 14, MUTED, max_height=52)


page("One conversation. Several kinds of work.",
     "The desktop is a client. Ada's server owns work and knowledge independently of the window.",
     "Mixed implementation and design", "Read with implemented-work.md, contracts-and-persistence.md, and memory-policy.md.")
node(44, 184, 180, "Conversation", "Requests, notes, corrections and discussion", 138, "Windows client")
node(280, 184, 224, "Ada's coordinator", "Interpret intent, schedule tasks and admit actions", 138, "Local server")
node(566, 171, 164, "Models", "Reason and propose actions", 100)
node(752, 171, 164, "Tools", "Observe or change the world", 100)
node(566, 302, 350, "Connected knowledge", "Sources, interpretations, relationships and experience", 103, planned=True)
arrow(224, 253, 276, 253)
arrow(504, 217, 560, 217)
arrow(504, 290, 538, 290); arrow(538, 290, 538, 354); arrow(538, 354, 562, 354, BLUE)
arrow(392, 181, 392, 154); arrow(392, 154, 834, 154); arrow(834, 154, 834, 167)
text("Model proposals return to Ada for admission before any tool runs.", 44, 438, 865, 16, GREEN)

page("Receipt comes before interpretation", "Saving a message and deciding what it means are separate durable steps.",
     "Implemented", "Source and handling: implemented-conversation.md. Live interpretation quality still needs evaluation.")
row([("Local outbox", "Save text and a stable command ID."), ("Source receipt", "Commit the original source and receipt together."),
     ("Interpretation", "Propose meanings linked to exact source spans."), ("Consequences", "Reply, capture quietly, start work or steer a task.")], height=151)
note("A message can have several consequences", '"Keep this note, and update the report" should retain the note and route the requested change. Imported quotations do not acquire the owner\'s authority.')

page("A task advances through observed results", "A model proposal becomes an operation only after Ada checks the current task and its resources.",
     "Implemented", "Execution: work/coordinator.ts, work/store.ts, work/tools.ts. Current context has no knowledge activation yet.")
row([("Claim", "Pin task revision and worker generation."), ("Model", "Use the goal and committed results to propose tools."),
     ("Admission", "Check intent, revision and conflicting claims."), ("Execution", "Run the admitted operation and retain its outcome.")], height=153)
arrow(798, 357, 798, 384); arrow(798, 384, 150, 384); arrow(150, 384, 150, 357)
text("Verified observations feed the next step. A late result cannot resume a stopped task.", 90, 416, 796, 17, GREEN, max_height=55)

page("Task, operation and attempt mean different things", "These identities let Ada retry transport without losing the outcome it was working toward.",
     "Implemented", "Types: packages/protocol/src/work.ts. Persistence: migration-3.sql.")
node(44, 181, 224, "Task", "Goal, intent, status, revision, continuation and owned children", 151, "Outcome")
node(328, 181, 264, "Operation", "One logical model call or tool action with a stable request and effect identity", 151, "Action")
node(652, 181, 264, "Attempt", "One admitted invocation, observed result, usage and cleanup state", 151, "Invocation")
arrow(268, 254, 324, 254); arrow(592, 254, 648, 254)
note("Example", "One report task may contain a model operation, a file write and a verification read. A transient model failure can create another attempt of that model operation.")

page("Stop changes intent before cleanup finishes", "The task cannot admit another action while its previous process is still stopping.",
     "Implemented", "Work command, admission and observation transactions: work/store.ts.")
row([("Run / running", "An admitted attempt may be active."), ("Stop / recovering", "Stop is committed. Cancel owned descendants and workers."),
     ("Stop / stopped", "Cleanup is confirmed. No continuation is scheduled.")], y=183, height=156)
note("Late observations remain useful", "If an old command completed before cancellation reached it, Ada records that result. It does not convert the result into permission to continue the stopped task.")

page("Windows owns the process tree", "The helper prepares a child inside its job before Ada authorizes the child to run.",
     "Implemented", "Native helper: apps/server/native/AdaJob.cs. API evidence: research/windows-process-ownership.md.")
node(44, 188, 223, "Coordinator", "Persist attempt. Recheck admission. Authorize resume or cancel.", 155)
node(316, 188, 217, "Native helper", "Own job and control handles. Drain output. Query remaining processes.", 155)
box(594, 166, 322, 214, stroke=GREEN)
text("Windows Job Object", 613, 182, 282, 14, GREEN, True)
node(625, 217, 252, "Root + descendants", "Assigned during creation. Breakaway is disabled.", 111)
arrow(267, 265, 311, 265); arrow(533, 265, 589, 265)
note("Release requires zero active processes", "Root exit alone is insufficient. Missing cleanup proof keeps claims held. External services and remote actions need their own adapter contracts.", y=400)

page("Memory preserves evidence and interpretation", "One connected store can distinguish what was said from what Ada currently thinks it means.",
     "Implemented record contracts", "Typed records, revisions and evidence checks: implemented-knowledge.md. Semantic enrichment remains pending.")
row([("Source", "Original message, document, image or observation."), ("Interpretation", "Assertion, preference, instruction or tentative inference."),
     ("Relationships", "Support, challenge, qualification, scope and provenance."), ("Experience", "The relevant choices, observed result and later feedback.")], height=153, connected=False)
note("Records are not proof of understanding", "The store validates identity, evidence and revision conflicts. Model evaluation must still establish that an interpretation follows from its cited source.")

page("Retrieval assembles a task-specific activation", "The owner request stays explicit. Required instructions do not compete with popular memories.",
     "Acting-model path implemented", "Selection, semantic indexing and admission checks: implemented-retrieval.md. Live semantic quality remains pending.")
row([("Information need", "Current goal, task state, entities and direct references."), ("Candidates", "Direct instructions, lexical and semantic search, relations and experience."),
     ("Selection", "Check scope, exceptions, contradictory evidence and gaps."), ("Activation", "Current revisions and source excerpts for this step.")], height=165)
note("The model can ask for more evidence", "Retrieval limits bound one pass. They do not authorize silently dropping an applicable instruction. Index coverage and missing evidence remain visible in diagnostics.", y=395, color=BLUE)

page("An ability emerges from connected experience", "An activation ends. Its knowledge, relationships and experience remain available for later use.",
     "Design", "Emerging abilities and graph semantics: memory-policy.md. The example below is illustrative.")
box(44, 178, 548, 254, stroke=BLUE, dashed=True)
text("A reusable design ability", 65, 196, 501, 16, BLUE, True)
node(65, 238, 146, "Preference", "Compact Windows UI", 108, planned=True)
node(239, 238, 146, "Example", "A reviewed interface", 108, planned=True)
node(413, 238, 156, "Experience", "Choice and outcome", 108, planned=True)
arrow(211, 285, 235, 285, BLUE); arrow(385, 285, 409, 285, BLUE)
text("The group points to shared knowledge. It does not freeze a copied instruction package.", 65, 353, 494, 15, MUTED, max_height=61)
node(634, 190, 282, "New task", "Reuse relevant connections. Recheck current evidence, instructions and exceptions.", 154, planned=True)
arrow(592, 279, 629, 279, BLUE)
text("Graph density alone does not establish competence.", 634, 373, 272, 17, BLUE, True, 63)

page("Later feedback can revise earlier learning", "Useful reinforcement needs outcome evidence and attribution, not frequency of use.",
     "Design", "Relationship refinement and bounded review: memory-policy.md; simulations: validation-plan.md.")
row([("Experience", "Retain relevant inputs, choices and outcomes."), ("Later feedback", "Link the owner's realization to the affected choice."),
     ("Review", "Consider context, contrary evidence and uncertain attribution."), ("Revision", "Support, qualify, dispute or leave the relationship unchanged.")], height=157, planned=True)
note("Dreaming is a triggered review", "A review has a reason and an observable result. Repeated summaries do not create independent support, and an idle thought loop is not required.", color=BLUE)

page("Corrections reach work that is already running", "Exact dependencies catch known use. Active-intent review catches newly relevant knowledge.",
     "Mechanical checks implemented", "KnowledgeContext, WorkStore and correction-before-write fixture: implemented-retrieval.md. Semantic quality remains open.")
row([("New source", "Preserve the correction and its original meaning."), ("Atomic revision", "Commit new understanding and delivery obligations together."),
     ("Affected tasks", "Invalidate known use. Review new relevance against active goals."), ("Fresh admission", "Refresh the activation or hold affected dispatch.")], height=157)
note("Unrelated work can continue", "A targeted unresolved correction blocks consequential actions for the affected task. It does not freeze every task or treat every new note as globally relevant.", color=BLUE)

page("Model access has an explicit owner policy", "A small enabled roster controls what Ada may call. Catalog discovery does not enable a paid route.",
     "Mixed implementation and design", "Implemented OpenRouter path: implemented-model-access.md. Subscription direction: ADR 0002.")
node(44, 180, 263, "Direct model calls", "OpenRouter supplies model responses. Ada owns context, tools and the task loop.", 163, "Implemented")
node(348, 180, 263, "Separate embeddings", "Model, dimensions and index generation remain independent of the chat choice.", 163, "Worker implemented")
node(652, 180, 264, "Subscription access", "Zen direct access and Codex integration need supported account and behavior verification.", 163, "Pending", planned=True)
note("One attempt has one accounting record", "The free route cannot fall back to paid inference. Eligible retries have new identities and retained cost evidence. Unknown cost remains unknown.")

page("Recovery preserves control and observed effects", "A restore point cannot authorize repeating an uncertain action or erase a later stop.",
     "Mixed implementation and design", "Implemented conservative holds: implemented-work.md. Full recovery contract: contracts-and-persistence.md.")
row([("Recover records", "Read persisted intent, operation identities and observations."), ("Reconcile effects", "Determine what completed and which workers can still act."),
     ("Resume eligible work", "Honor stops, deletions and current corrections before dispatch.")], height=155)
note("Keep uncertain work held", "The current coordinator can reconcile recorded model outcomes. Native crash recovery, server handoff and restoration across later deletions still need implementation.", color=GOLD)

page("The personal toolkit connects through contracts", "Ada can build or adapt programs when a real need justifies them.",
     "Design", "Personal toolkit and self-improvement: design/self-improvement-and-toolkit.md and ADR 0001.")
row([("A useful task", "The owner needs a capability Ada does not yet have."), ("Capability work", "An owned child builds or adapts the missing program."),
     ("Verification", "Check behavior through the program's actual interface."), ("Resume", "Use the verified capability to finish the original task.")], height=157, planned=True)
note("Programs keep their own operational data", "A reader, finance tool or research editor exposes state, commands and change events. Ada retains references and derived understanding with provenance.", color=BLUE)

page("The code follows a small set of responsibilities", "These are the current implementation modules, not a class for every concept in the design.",
     "Implemented", "Code map: apps/server/src, apps/desktop/src and packages/protocol/src.")
rows = [
    ("Desktop", "ConversationClient + LocalStateStore", "Drafts, outbox, replay and owner controls"),
    ("Conversation", "ConversationInterpreter + InterpretationStore", "Source-linked meanings, replies and task commands"),
    ("Work", "WorkCoordinator + WorkStore", "Scheduling, intent, revisions and atomic changes"),
    ("Models", "ModelService + ModelCatalog + OpenRouter", "Attempt lifecycle, route admission and transport"),
    ("Local tools", "WorkspaceFiles + WindowsProcess + AdaJob", "Verified file operations and process ownership"),
    ("Persistence", "Persistence + ConversationStore + worker", "One writer and consistent committed projections"),
]
for index, (label, modules, role) in enumerate(rows):
    y = 161+index*52
    c.setStrokeColor(HexColor(LINE)); c.line(44, H-y-45, 916, H-y-45)
    text(label, 44, y, 130, 14, GREEN, True)
    text(modules, 188, y, 700, 16, TEXT, True, 25)
    text(role, 188, y+25, 700, 12, MUTED, max_height=20)

page("Simulation checks behavior over time", "The expected world stays outside Ada's memory, so the system cannot grade its own invented history.",
     "Design and partial tests", "Evaluation design and acceptance requirements: validation-plan.md. Current evidence: tests/.")
row([("Scenario", "Sources, task goals, corrections, timing and injected failures."), ("Ada", "The same runtime and memory mechanisms used in the application."),
     ("Observed world", "Actual tool effects, artifacts, retained state and usage."), ("Comparison", "Named critical cases, fresh variants and mechanism comparisons.")], height=157, planned=True)
note("Mechanical checks and model quality answer different questions", "Fixture tests establish identity, ordering and cleanup behavior. Live model runs must still test interpretation, memory use, changing preferences and transfer across tasks.", color=BLUE)

page("A knowledge revision commits its obligations", "KnowledgeStore owns the transaction. KnowledgeAssets verifies file bytes before a record may refer to them.",
     "Implemented", "Atomic batches and typed conversation statements: implemented-knowledge.md and migration-5.sql.")
row([("Proposed change", "Exact source evidence, expected base revision and typed content."),
     ("Validate", "Check references, spans, origin, validity and observed attempts."),
     ("Commit together", "New revisions, current pointers, review and task delivery obligations."),
     ("Inspect", "Read originals, interpretations, evidence and revision history.")], height=164)
note("Tasks review the resulting changes", "A stale proposal conflicts instead of overwriting newer understanding. New revisions enter each active task's review queue; selection and dispatch checks enforce that review.", y=397)

page("Selection is checked again before an action", "An earlier model response does not authorize using knowledge that has changed since selection.",
     "Implemented", "Context offers, activation decisions and final dispatch checks: knowledge/activation.ts and work/store.ts.")
row([("Knowledge offer", "Task goal, original request, current candidates and pending changes."),
     ("Model selection", "Exact revisions, exclusions, change relevance and unresolved gaps."),
     ("Atomic activation", "Retain selection and acknowledge reviewed changes together."),
     ("Dispatch check", "Check task intent, current evidence and new changes before the effect.")], height=164)
note("Verified correction race", "The fixture proposes a red report, then receives a correction to green. The red write never dispatches. The next model turn selects the correction and produces the green file.", y=397)

page("Chat and task work can revise understanding", "The original source stays intact. Every proposed interpretation has typed meaning and cited evidence.",
     "Implemented; semantic evaluation pending", "Conversation knowledge and atomic task revisions: implemented-knowledge.md. Tests use scripted model responses.")
node(44, 170, 248, "Conversation", "A note can become a scoped preference. A later correction can revise that same record.", 145)
node(44, 335, 248, "Task work", "The acting model can propose a knowledge revision after selecting current context.", 130)
node(349, 225, 258, "KnowledgeStore", "Validate exact evidence and the expected base revision. Commit the change and its obligations together.", 178)
node(664, 225, 252, "Continued use", "Keep source history. Inspect current understanding. Review the change before the next action.", 178)
arrow(292, 243, 345, 279); arrow(292, 394, 345, 351); arrow(607, 314, 660, 314)

page("Semantic indexing preserves exact source ranges", "Embedding access is configured separately. Indexing never silently enables a paid model.",
     "Implemented; live quality pending", "Segment ranges, durable batches, query caching and eligibility: implemented-retrieval.md; migration-8.sql.")
row([("Exact segments", "Keep structure, Unicode, source offsets and the final passage."),
     ("Durable batch", "Bind each request to one generation, its segments and their hashes."),
     ("Model response", "Retain usage. Reject malformed vectors and outdated source results."),
     ("Eligible search", "Rank current records. Overlapping passages share their source identity.")], height=164)
note("Failures do not create an inference loop", "Interrupted batches remain visible and wait for explicit retry. Query results are cached within their generation. Retrieval reports incomplete coverage while an index is building.", y=397)

c.save()
print(f"Built {PAGE} pages: {OUTPUT}")
