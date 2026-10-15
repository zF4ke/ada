# Knowledge records and evidence

Ada retains original sources separately from interpretations. Both have stable record identities and revision histories. A changed interpretation does not rewrite what the owner originally said.

| Record | Meaning |
| --- | --- |
| Source | Original owner input, imported material or observed evidence |
| Statement | An assertion, instruction, preference or inference with scope and uncertainty |
| Relationship | A meaningful connection with participants, context and evidence |
| Experience | Task choices, observed outcomes and later feedback |
| Asset | Verified file bytes and their provenance |
| Group | Referenced members and a stated purpose, including candidate abilities |

Derived knowledge cites exact revisions. Source quotes must match their UTF-16 ranges. Relationships require distinct participants and original evidence; participant links alone are insufficient. Circular derivation is rejected.

Owner instructions require direct owner evidence. Imported instructions cannot promote themselves to owner authority. Structural validation checks references and origin, not whether the interpretation is semantically faithful.

Revision batches check expected bases and commit new revisions, current pointers, review obligations and receipts together. Changed evidence marks dependent interpretations for reconsideration. Stale writers must inspect current understanding rather than overwrite it.

Assets are staged, hashed and verified before registration. Missing or changed bytes fail inspection. Deletion follows dependent material and preserves only the identities needed to prevent resurrection.

Source: [knowledge store](../../apps/server/src/knowledge/store.ts), [validators](../../apps/server/src/knowledge/content.ts), [assets](../../apps/server/src/knowledge/assets.ts). See [memory policy](memory-policy.md) and [retrieval](implemented-retrieval.md).
