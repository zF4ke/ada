import { persistenceDetail } from '../persistence.ts';

const limits = { messageCharacters: 512, consequences: 64, knowledgeChanges: 100 };

/** Preserve the worker's semantic rejection without copying rejected source material. */
export function interpretationValidationDiagnostic(error: unknown, source: string, arguments_: Record<string, unknown>) {
  const consequences = Array.isArray(arguments_.consequences) ? arguments_.consequences.slice(0, limits.consequences) : [];
  const knowledge = Array.isArray(arguments_.knowledge) ? arguments_.knowledge.slice(0, limits.knowledgeChanges) : [];
  return {
    kind: 'source-or-knowledge-validation',
    message: persistenceDetail(error, 'The proposed interpretation failed source or knowledge validation.').slice(0, limits.messageCharacters),
    sourceLength: source.length,
    noteConsequences: consequences.flatMap((item, consequenceIndex) => item?.kind === 'note' || item?.kind === 'tentative' ? [{ consequenceIndex, kind: item.kind }] : []),
    statementAssignments: knowledge.flatMap((item, knowledgeIndex) => item?.content?.kind === 'statement' ? [{ knowledgeIndex,
      consequenceIndex: Number.isInteger(item.consequenceIndex) ? item.consequenceIndex : null }] : []),
    spans: spanDiagnostics(source, consequences),
  };
}

/** Suggest positions only for an exact, unique quotation. Never repair or commit model meaning. */
function spanDiagnostics(source: string, consequences: unknown[]) {
  return consequences.flatMap((raw, index) => {
    const span = (raw as { span?: { quote?: unknown; start?: number; end?: number } } | null)?.span;
    if (!span || typeof span.quote !== 'string' || !span.quote || Number.isSafeInteger(span.start) && Number.isSafeInteger(span.end) &&
        span.start! >= 0 && span.end! <= source.length && span.end! > span.start! && source.slice(span.start, span.end) === span.quote) return [];
    const start = source.indexOf(span.quote), unique = start >= 0 && source.indexOf(span.quote, start + 1) === -1;
    return [{ consequenceIndex: index, exactQuoteFound: start >= 0, ...(unique ? { exactSpan: { start, end: start + span.quote.length } } : {}) }];
  });
}
