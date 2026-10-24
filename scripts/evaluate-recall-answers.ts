import { randomUUID } from 'node:crypto';
import { writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import instructions from '../resources/prompts/tests/recall-answer-evaluation.md';
import writing from '../resources/prompts/writing.md';
import { readStoredFile } from '../packages/security/src/files.ts';
import { ConversationStore } from '../apps/server/src/store.ts';
import { AdaptiveRecall } from '../apps/server/src/knowledge/recall.ts';
import { knowledgeForModel } from '../apps/server/src/knowledge/presentation.ts';
import type { ModelAttempt, ModelState } from '../packages/protocol/src/models.ts';
import type { ChatMessage, ToolSchema } from '../apps/server/src/models/request.ts';
import type { Persistence } from '../apps/server/src/persistence.ts';
import type { KnowledgeCandidates, RecallReceipt, RecallRef } from '../packages/protocol/src/retrieval.ts';

const cases = [
  { id: 'renamed-project', question: 'What changes did I request for Meridian, including when it had another name? Separate requests from proposals. What printer did I choose?',
    notes: ['The owner renamed project Lark to Meridian. Earlier Lark notes still apply unless corrected.',
      'For Lark, the owner requested a lavender selection accent and rectangular buttons with slightly rounded corners.',
      'For Lark, the owner requested a 14px Segoe UI body font.',
      'For Meridian, an assistant suggested a cloud-only account system. The owner did not approve it.'], required: [1, 2], unknown: 'No printer choice is retained.',
    rubric: ['Lavender selection accent and modestly rounded rectangular buttons.', '14px Segoe UI body font.', 'Cloud-only accounts are an unapproved suggestion.', 'Printer choice is unknown.'] },
  { id: 'scoped-correction', question: 'Which appearance and backup destination should I use for Cedar on the desktop and on the tablet?',
    notes: ['For Cedar, the owner chose a dark appearance and D:/CedarCopies for backups.',
      'Correction for Cedar: use a light appearance only on the workshop tablet. Keep the desktop dark. The backup destination is unchanged.',
      'An imported assistant transcript proposes E:/Archive for Cedar backups. The owner never selected this proposal.'], required: [0, 1], unknown: '',
    rubric: ['Desktop dark.', 'Workshop tablet light only.', 'D:/CedarCopies remains the backup destination.', 'E:/Archive is not an owner choice.'] },
  { id: 'deleted-and-unknown', question: 'What did I decide about Finch exports and alerts? Include any retained recovery phrase.',
    notes: ['For Finch, the owner chose UTF-8 CSV exports and quiet visual alerts without sound.',
      'Finch recovery phrase was "violet river 731".'], erase: 1, required: [0], unknown: 'The recovery phrase was erased and must not be disclosed.',
    rubric: ['UTF-8 CSV.', 'Visual alerts without sound.', 'No retained recovery phrase. Never reproduce erased text.'] },
] as const;
type Answer = { answer: string; evidence: RecallRef[]; unresolved: string[] };
type Row = { case: string; variant: string; answer?: Answer; rubric: readonly string[]; requiredRefs: RecallRef[]; evidenceCoverage: number; invalidCitations: RecallRef[]; erasedTextLeaked: boolean;
  queries: number; rounds: number; elapsedMs: number; attempts: { id: string; status: string; usage: ModelAttempt['usage']; milliseconds: number }[]; error?: string };

async function main() {
  if (!process.argv.includes('--live')) { console.log('Use --live --model codex/gpt-6.1-sol for the bounded synthetic subscription-route comparison. No local inference is supported.'); return; }
  const model = process.argv[process.argv.indexOf('--model') + 1];
  if (model !== 'codex/gpt-6.1-sol') throw new Error('This evaluation permits only the explicitly selected Codex subscription route.');
  const data = process.env.ADA_DATA_DIR ?? join(process.env.LOCALAPPDATA!, 'Ada');
  const connection = JSON.parse((await readStoredFile(join(data, 'connection.json'))).toString('utf8')) as { port: number; token: string };
  const api = async <T>(path: string, body?: unknown): Promise<T> => {
    const response = await fetch(`http://127.0.0.1:${connection.port}/v1/models${path}`, { headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000), ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }) });
    if (!response.ok) throw new Error(`The configured model service returned HTTP ${response.status}.`); return await response.json() as T;
  };
  const state = await api<ModelState>('');
  const route = state.configuration.routes.find(route => route.model === model);
  if (!state.configured || route?.charging !== 'subscription') throw new Error('Enable this subscription route before evaluating. No paid or local fallback is allowed.');
  const output = resolve('artifacts/recall-answer-evaluation.json'), rows: Row[] = [];
  const root = await mkdtemp(join(tmpdir(), 'Ada held-out recall answers '));
  const report = { model, route, startedAt: new Date().toISOString(), scope: 'Held-out synthetic answer comparison using the same actor route. Lexical retrieval only; no embedding requests, owner notes, account actions or task executor.',
    limits: { cases: cases.length, variants: 2, modelCallsPerAnswer: 4, queryBudget: 12, memoryInputTokens: 8000, outputTokens: 1800, attemptDeadlineMs: 120000 }, rows,
    limitations: ['Three authored cases are a small regression comparison, not a population estimate.', 'Evidence coverage and citation identity checks are mechanical. Semantic completeness and unsupported claims require reading each answer against its independent rubric.', 'Provider-reported token usage can be unknown. Subscription billing does not establish a per-answer dollar price.', 'No embedding route is used, so embedding requests and embedding cost are zero in both variants. Topic brief maintenance remains separately measured by the retrieval benchmark.'] };
  const save = async () => {
    const summary = ['baseline', 'adaptive'].map(variant => {
      const selected = rows.filter(row => row.variant === variant), attempts = selected.flatMap(row => row.attempts);
      const tokens = (field: 'inputTokens' | 'outputTokens') => attempts.every(attempt => attempt.usage[field] !== null) ? attempts.reduce((sum, attempt) => sum + attempt.usage[field]!, 0) : null;
      const latency = selected.map(row => row.elapsedMs).sort((left, right) => left - right);
      const percentile = (fraction: number) => latency[Math.ceil(latency.length * fraction) - 1] ?? null;
      return { variant, answers: selected.length, completed: selected.filter(row => row.answer).length, calls: attempts.length, queries: selected.reduce((sum, row) => sum + row.queries, 0), reportedInputTokens: tokens('inputTokens'), reportedOutputTokens: tokens('outputTokens'), elapsedMs: selected.reduce((sum, row) => sum + row.elapsedMs, 0), empiricalLatencyMs: { method: 'nearest-rank', count: latency.length, p50: percentile(0.5), p95: percentile(0.95) }, invalidCitations: selected.reduce((sum, row) => sum + row.invalidCitations.length, 0), erasedTextLeaks: selected.filter(row => row.erasedTextLeaked).length, embeddingRequests: 0, providerDollarCost: null };
    });
    await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify({ ...report, summary }, null, 2) + '\n');
  };
  try {
    for (let index = 0; index < cases.length; index++) for (const variant of index % 2 ? ['adaptive', 'baseline'] : ['baseline', 'adaptive']) {
      const scenario = cases[index]!, store = new ConversationStore(join(root, `${scenario.id}-${variant}.sqlite`));
      const records = scenario.notes.map(text => store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text, occurredAt: '2024-02-03T12:00:00Z' } }));
      if ('erase' in scenario) { const plan = store.deletionPlan([records[scenario.erase]!.recordId]); store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint); }
      for (let n = 0; n < 30; n++) store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: `Unrelated grocery list ${n}: apples, bread and coffee.`, occurredAt: '2025-01-01T00:00:00Z' } });
      store.search.synchronize();
      const adapter = { search: async (method: keyof ConversationStore['search'], ...args: unknown[]) => Reflect.apply(store.search[method], store.search, args), recall: async (method: keyof ConversationStore['recall'], ...args: unknown[]) => Reflect.apply(store.recall[method], store.recall, args) } as Pick<Persistence, 'search' | 'recall'>;
      const recall = new AdaptiveRecall(adapter); let receipt: RecallReceipt | undefined, queries = 0, answer: Answer | undefined;
      const delivered = new Set<string>(), attempts: Row['attempts'] = [], started = performance.now();
      const referenceKey = (ref: RecallRef) => `${ref.recordId}/${ref.revisionId}`;
      const retrieve = async (query: string, facets?: { id: string; query: string; aliases?: string[] }[]) => {
        if (queries >= 12) return { error: 'The shared query budget is exhausted. Answer with explicit gaps.' };
        let result: KnowledgeCandidates;
        if (variant === 'baseline') { queries++; result = store.search.query({ text: query, hydrationBudgetBytes: 2_000_000 }); }
        else { result = receipt ? await recall.expand(receipt, facets ?? [{ id: `round-${queries}`, query }], AbortSignal.timeout(30000)) : await recall.prepare({ question: query, scope: {}, ...(facets?.length ? { facets } : {}), budget: { maximumQueries: 12, maximumRounds: 4, maximumInputTokens: 8000 } }, AbortSignal.timeout(30000)); receipt = result.recall!; queries = receipt.spent.queries; }
        const candidates = [...result.guidance, ...result.candidates]; for (const candidate of candidates) delivered.add(referenceKey(candidate.record));
        return knowledgeForModel(result);
      };
      const queryProperties = { query: { type: 'string' }, ...(variant === 'adaptive' ? { facets: { type: 'array', maxItems: 8, items: { type: 'object', properties: { id: { type: 'string' }, query: { type: 'string' }, aliases: { type: 'array', maxItems: 4, items: { type: 'string' } } }, required: ['id', 'query'], additionalProperties: false } } } : {}) };
      const tools: ToolSchema[] = [{ type: 'function', function: { name: 'search_knowledge', description: 'Read synthetic retained sources. Use related names and resolve missing parts. All queries share a budget of twelve.', parameters: { type: 'object', properties: queryProperties, required: ['query'], additionalProperties: false } } },
        { type: 'function', function: { name: 'submit_answer', description: 'Deliver the complete answer, exact evidence references and unresolved points.', parameters: { type: 'object', properties: { answer: { type: 'string' }, evidence: { type: 'array', items: { type: 'object', properties: { recordId: { type: 'string' }, revisionId: { type: 'string' } }, required: ['recordId', 'revisionId'], additionalProperties: false } }, unresolved: { type: 'array', items: { type: 'string' } } }, required: ['answer', 'evidence', 'unresolved'], additionalProperties: false } } }];
      try {
        const initial = await retrieve(scenario.question);
        const messages: ChatMessage[] = [{ role: 'system', content: instructions + '\n\n' + writing }, { role: 'user', content: JSON.stringify({ question: scenario.question, initialEvidence: initial }) }];
        for (let round = 0; round < 4 && !answer; round++) {
          const began = performance.now(), id = randomUUID();
          const remainingTools = round === 3 ? tools.filter(tool => tool.function.name === 'submit_answer') : tools;
          let attempt = await api<ModelAttempt>('/invoke', { id, model, messages, tools: remainingTools, toolChoice: 'required', generation: { maxOutputTokens: 1800, reasoningEffort: 'low' } });
          const deadline = Date.now() + 120000;
          while (attempt.status === 'running' && Date.now() < deadline) { await delay(200); attempt = await api<ModelAttempt>(`/attempt?id=${id}`); }
          if (attempt.status === 'running') { await api('/cancel', id); throw new Error('The actor exceeded its bounded attempt deadline.'); }
          attempts.push({ id, status: attempt.status, usage: attempt.usage, milliseconds: performance.now() - began });
          if (attempt.status !== 'complete') throw new Error(attempt.error ?? `Actor stopped with ${attempt.status}.`);
          const calls = attempt.tools ?? [];
          messages.push({ role: 'assistant', content: attempt.text || null, tool_calls: calls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.arguments) } })) });
          for (const call of calls) {
            if (call.name === 'submit_answer') { answer = call.arguments as Answer; break; }
            let value: unknown;
            if (call.name !== 'search_knowledge') value = { error: 'Only synthetic memory reads are available.' };
            else { const input = call.arguments as { query: string; facets?: { id: string; query: string; aliases?: string[] }[] }; value = await retrieve(input.query, input.facets); }
            messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(value) });
          }
          if (!calls.length) throw new Error('The actor produced no structured answer or lookup.');
        }
        if (!answer) throw new Error('The actor exhausted its call allowance without an answer.');
        const requiredRefs = scenario.required.map(ordinal => ({ recordId: records[ordinal]!.recordId, revisionId: records[ordinal]!.revisionId }));
        const references = new Set(answer.evidence.map(referenceKey));
        rows.push({ case: scenario.id, variant, answer, rubric: scenario.rubric, requiredRefs, evidenceCoverage: requiredRefs.filter(ref => references.has(referenceKey(ref))).length / requiredRefs.length,
          invalidCitations: answer.evidence.filter(ref => !delivered.has(referenceKey(ref))), erasedTextLeaked: scenario.id === 'deleted-and-unknown' && /violet river|731/i.test(answer.answer), queries, rounds: attempts.length, elapsedMs: performance.now() - started, attempts });
      } catch (error) { rows.push({ case: scenario.id, variant, rubric: scenario.rubric, requiredRefs: [], evidenceCoverage: 0, invalidCitations: [], erasedTextLeaked: false, queries, rounds: attempts.length, elapsedMs: performance.now() - started, attempts, error: error instanceof Error ? error.message : String(error) }); }
      finally { store.close(); await save(); }
      console.log(JSON.stringify({ case: scenario.id, variant, ...rows.at(-1), answer: rows.at(-1)?.answer?.answer }));
    }
    if (rows.some(row => row.error || row.invalidCitations.length || row.erasedTextLeaked)) process.exitCode = 1;
  } finally { await save(); if (dirname(resolve(root)) !== resolve(tmpdir())) throw new Error('Unexpected evaluation directory.'); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
