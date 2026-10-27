const text = { type: 'string', minLength: 1 };
const reference = { type: 'object', additionalProperties: false, required: ['recordId', 'revisionId'], properties: { recordId: text, revisionId: text } };
export const recallFacetsSchema = { type: 'array', minItems: 1, maxItems: 8, description: 'Batch unresolved parts of the question. Aliases are search alternatives, never proof of identity. Do not mark relevance or coverage complete from ranking alone.', items: {
  type: 'object', additionalProperties: false, required: ['id', 'query'], properties: { id: { ...text, maxLength: 100 }, query: { type: 'string', maxLength: 64000 },
    aliases: { type: 'array', maxItems: 4, items: { ...text, maxLength: 1000 } }, capturedAfter: { ...text, maxLength: 64, description: 'Inclusive UTC capture-time lower bound. Use an empty query to browse by capture time regardless of language. Capture time is not a deadline.' }, capturedBefore: { ...text, maxLength: 64, description: 'Exclusive UTC capture-time upper bound. Does not restrict required supporting or correcting evidence.' }, directIds: { type: 'array', maxItems: 128, items: text }, at: text },
} };
export const recallUseSchema = { type: 'object', additionalProperties: false, required: ['receiptId', 'used'], description: 'For a memory answer, identify the exact evidence actually used and the support or gaps for the requested facets. Retrieved candidates do not by themselves establish support.', properties: {
  receiptId: text, used: { type: 'array', maxItems: 256, items: reference }, facets: { type: 'array', maxItems: 8, items: {
    type: 'object', additionalProperties: false, required: ['id', 'status', 'evidence'], properties: { id: text, status: { enum: ['supported', 'inferred', 'unresolved', 'not-found'] },
      evidence: { type: 'array', maxItems: 256, items: reference }, reason: { type: 'string', maxLength: 2000 } },
  } },
} };
