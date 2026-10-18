---
colors:
  background: '#08090a'
  surface: '#121416'
  foreground: '#e7ebee'
  muted: '#aab3bb'
  accent: '#9ed6c6'
typography:
  family: 'Segoe UI'
  figureTitle: 32
  nodeTitle: 22
  body: 19
  relationship: 18
spacing:
  canvas: [960, 600]
  inset: 32
  nodePadding: 20
---

# Manual and diagram redesign

The owner's review rejected the previous figures. Icons floated away from their objects, important text became tiny in the PDF, and repeated empty space weakened the explanation. Preserve the current behavior and source manifest while replacing that composition.

Use Hyperframes' creative guidance for visual hierarchy, meaningful foreground detail and a deliberate reading path. The requested deliverable is a static handbook and editable diagrams. Video timing, decorative animation, narration and video approval gates do not apply to it.

References: [Hyperframes router](https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes/SKILL.md), [creative composition guidance](https://github.com/heygen-com/hyperframes/blob/main/skills/hyperframes-creative/SKILL.md). The skill packages are installed locally; the handbook exports use the existing SVG and XeLaTeX build.

Keep Ada's established near-black ground, Segoe UI and aqua focus. Put each object icon inside its heading group, aligned with the first title line. A source has a quiet boundary; an active result can use an aqua fill and border. A connector meets the object boundary. Its label belongs to that relationship, away from text and other paths.

Use different forms for different questions. Ordered work follows a numbered path. Ownership uses labelled boundaries. Records and causal links use an evidence graph. A decision has explicit Yes and No branches. Identity comparisons use a ledger. Avoid unrelated decorations, detached icons and a universal grid of identical cards.

The PDF gets a typographic cover, grouped contents and consistent chapter openings. Keep the main manual text readable and preserve clickable navigation. Rebuild diagrams before the PDF and inspect all final pages. A successful geometry check does not certify the design.
