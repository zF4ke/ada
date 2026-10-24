import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { RecallEvidence, RecallReceipt, RecallScope } from '../../../../packages/protocol/src/retrieval.ts';
import { IconButton, InlineNotice, TextButton } from './design-system/components.tsx';
import { Dialog } from './design-system/dialog.tsx';
import { MemoryInspection } from './memory-inspection.tsx';
import './recall-evidence.css';

const date = (value: string) => new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const stops: Record<RecallReceipt['stopReason'], string> = {
  'initial-context': 'Initial context returned', 'local-context': 'Existing context was sufficient',
  'evidence-found': 'Requested evidence found', 'needs-evidence': 'More evidence is needed',
  budget: 'Search budget reached', cancelled: 'Search interrupted', stale: 'Evidence changed after retrieval',
};
const states: Record<RecallEvidence['state'], string> = { retrieved: 'Retrieved', inspected: 'Inspected', used: 'Selected for answer' };
const reasons: Record<RecallEvidence['reasons'][number], string> = { direct: 'an exact reference', instruction: 'owner guidance', lexical: 'matching text', semantic: 'similar meaning', experience: 'related experience', related: 'a connection' };
const facets: Record<RecallReceipt['facets'][number]['status'], string> = { supported: 'Supported', inferred: 'Inferred', unresolved: 'Unresolved', 'not-found': 'Not found' };

export function RecallEvidenceReader({ id, sequence, ready = true, connectionEpoch = 0, onClose }: {
  id: string; sequence: number; ready?: boolean; connectionEpoch?: number; onClose(): void;
}) {
  const [receipt, setReceipt] = useState<RecallReceipt | null>(), [error, setError] = useState<string>(), [retry, setRetry] = useState(0);
  const [source, setSource] = useState<RecallEvidence>();
  const reader = useRef<HTMLDivElement>(null), sourceTrigger = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (source) reader.current?.querySelector<HTMLElement>('.recall-original h3')?.focus();
    else if (sourceTrigger.current) reader.current?.querySelector<HTMLButtonElement>(`[data-recall-source="${sourceTrigger.current}"]`)?.focus();
  }, [source?.recordId, source?.revisionId]);
  useEffect(() => { setReceipt(undefined); setSource(undefined); setError(undefined); }, [id, ready, connectionEpoch]);
  useEffect(() => {
    let current = true;
    setError(undefined);
    if (ready) void window.ada.recallReceipt(id).then(value => {
      if (current) {
        setReceipt(value);
        setSource(previous => previous ? value?.evidence.find(item => item.recordId === previous.recordId && item.revisionId === previous.revisionId) : undefined);
      }
    }, () => {
      if (current) setError('Could not load this memory evidence.');
    });
    return () => { current = false; };
  }, [id, sequence, ready, connectionEpoch, retry]);
  return createPortal(<Dialog title="Memory used" onClose={onClose}>
    <div ref={reader} className="recall-reader" aria-busy={ready && receipt === undefined && !error}>
      {ready && receipt !== undefined && error && <InlineNotice>{error}<TextButton onClick={() => setRetry(value => value + 1)}>Retry</TextButton></InlineNotice>}
      {!ready ? <p role="status">Reconnect to read memory evidence.</p> : error && receipt === undefined ? <InlineNotice tone="danger">{error}<TextButton onClick={() => setRetry(value => value + 1)}>Retry</TextButton></InlineNotice>
        : receipt === undefined ? <p role="status">Loading memory evidence…</p>
        : receipt === null ? <p role="status">This evidence receipt is no longer available. Its source may have been erased.</p>
        : source ? <section aria-label={source.kind === 'source' ? 'Original source' : 'Memory record'} className="recall-original">
          <TextButton icon="history" onClick={() => setSource(undefined)}>Back to evidence</TextButton>
          <h3 tabIndex={-1}>{source.kind === 'source' ? 'Original source' : 'Memory record'}</h3>
          <p>Captured <time dateTime={source.capturedAt}>{date(source.capturedAt)}</time></p>
          {source.occurredAt && <p>Source date <time dateTime={source.occurredAt}>{date(source.occurredAt)}</time></p>}
          <p className="recall-reference">Record {source.recordId}<br />Revision {source.revisionId}</p>
          {source.freshness !== 'current' && <InlineNotice>This is the revision checked for the answer. Later evidence may qualify it.</InlineNotice>}
          <MemoryInspection key={`${source.recordId}/${source.revisionId}`} id={source.recordId} revision={source.revisionId} sequence={sequence} ready={ready} connectionEpoch={connectionEpoch} />
        </section> : <>
          <p className="recall-checked">Searched <time dateTime={receipt.createdAt}>{date(receipt.createdAt)}</time><br />Checked <time dateTime={receipt.checkedAt}>{date(receipt.checkedAt)}</time></p>
          {receipt.freshness !== 'current' && <InlineNotice>{receipt.freshness === 'erased' ? "Some evidence has been erased. This receipt cannot establish the answer's current basis." : 'Memory changed after this answer. Inspect the current source before relying on it.'}</InlineNotice>}
          <section aria-label="Evidence coverage">
            <h3>Evidence checked</h3>
            <dl className="recall-counts">
              <div><dt>Retrieved</dt><dd>{receipt.coverage.retrieved}</dd></div>
              {receipt.deliveryTracked && <div><dt>Returned</dt><dd>{receipt.evidence.filter(item => item.delivered).length}</dd></div>}
              <div><dt>Inspected</dt><dd>{receipt.coverage.inspected}</dd></div>
              <div><dt>Selected</dt><dd>{receipt.coverage.used}</dd></div>
            </dl>
            <p>These counts describe this search. They do not establish complete coverage of memory.</p>
            {!receipt.deliveryTracked && <p>Delivery to the model was not recorded for this receipt.</p>}
          </section>
          <section aria-label="Sources">
            <h3>Sources</h3>
            {!receipt.evidence.length ? <p>No source references were retained in this receipt.</p> : <ol className="recall-sources">{receipt.evidence.map((evidence, index) => <li key={`${evidence.recordId}/${evidence.revisionId}`}>
              <div className="recall-source-heading" data-state={evidence.state}><span>{evidence.kind === 'source' ? 'Source' : evidence.kind === 'statement' ? 'Interpretation' : evidence.kind[0]!.toUpperCase() + evidence.kind.slice(1)} {index + 1}</span><span>{evidence.state === 'retrieved' && evidence.delivered ? 'Returned' : states[evidence.state]}</span></div>
              <p>Captured <time dateTime={evidence.capturedAt}>{date(evidence.capturedAt)}</time><br />Revision <time dateTime={evidence.revisedAt}>{date(evidence.revisedAt)}</time></p>
              {evidence.occurredAt && <p>Source date <time dateTime={evidence.occurredAt}>{date(evidence.occurredAt)}</time></p>}
              {evidence.validFrom && <p>Applies from {date(evidence.validFrom)}</p>}
              {evidence.validUntil && <p>Applies until {date(evidence.validUntil)}</p>}
              {evidence.freshness !== 'current' && <p className="recall-changed">{evidence.freshness === 'erased' ? 'Source erased' : 'Source or its qualifications changed'}</p>}
              {evidence.passages.length > 0 && <p title="Positions count UTF-16 code units.">Retrieved text positions {evidence.passages.map(passage => `${passage.start} to ${passage.end} of ${passage.totalLength}`).join(', ')}</p>}
              {evidence.deliveredPassages && evidence.deliveredPassages.length > 0 && <p title="Positions count UTF-16 code units.">Returned text positions {evidence.deliveredPassages.map(passage => `${passage.start} to ${passage.end}`).join(', ')}</p>}
              {evidence.delivered === false && <p>Not returned to the model.</p>}
              {evidence.reasons.length > 0 && <p>Found through {evidence.reasons.map(reason => reasons[reason]).join(', ')}{evidence.reused ? '. Reused evidence' : ''}.</p>}
              {evidence.requiredBy.length > 0 && <p>Required qualification for {evidence.requiredBy.length === 1 ? 'another source' : `${evidence.requiredBy.length} sources`}.</p>}
              <TextButton icon="document" data-recall-source={index} disabled={evidence.freshness === 'erased'} aria-label={`Inspect source ${index + 1}`} onClick={() => { sourceTrigger.current = String(index); setSource(evidence); }}>Inspect source</TextButton>
            </li>)}</ol>}
          </section>
          {receipt.facets.length > 0 && <section aria-label="Questions checked"><h3>Questions checked</h3><ul className="recall-facets">{receipt.facets.map(facet => <li key={facet.id}>
            <span>{facet.query}</span><span className="recall-facet-state">{facets[facet.status]}</span>{facet.reason && <p>{facet.reason}</p>}
            {facet.at && <p>As of <time dateTime={facet.at}>{date(facet.at)}</time></p>}
            {facet.evidence.length > 0 && <p>Evidence {facet.evidence.map(ref => { const index = receipt.evidence.findIndex(item => item.recordId === ref.recordId && item.revisionId === ref.revisionId); return index < 0 ? 'reference unavailable' : `source ${index + 1}`; }).join(', ')}</p>}
          </li>)}</ul></section>}
          {receipt.gaps.length > 0 && <section aria-label="Known gaps"><h3>Known gaps</h3><ul className="recall-gaps">{receipt.gaps.map((gap, index) => <li key={index}>{gap.message}</li>)}</ul></section>}
          <section aria-label="Search limits"><h3>Why search stopped</h3><p>{stops[receipt.stopReason]}</p>
            <dl className="recall-budget">
              <div><dt>Searches</dt><dd>{receipt.spent.queries} of {receipt.budget.maximumQueries}</dd></div>
              <div><dt>Rounds</dt><dd>{receipt.spent.rounds} of {receipt.budget.maximumRounds}</dd></div>
              <div><dt>Candidates</dt><dd>{receipt.spent.candidates} of {receipt.budget.maximumCandidates}</dd></div>
              <div><dt>Evidence read</dt><dd>{receipt.spent.hydratedBytes.toLocaleString()} of {receipt.budget.maximumHydratedBytes.toLocaleString()} bytes</dd></div>
              {receipt.spent.preparedBytes !== undefined && <div><dt>Prepared evidence</dt><dd>{receipt.spent.preparedBytes.toLocaleString()} bytes</dd></div>}
              <div><dt>Estimated prepared input</dt><dd>{receipt.spent.estimatedInputTokens.toLocaleString()} of {receipt.budget.maximumInputTokens.toLocaleString()} tokens</dd></div>
              {receipt.spent.embeddingRequests !== undefined && <div><dt>Embedding requests</dt><dd>{receipt.spent.embeddingRequests}</dd></div>}
              <div><dt>Elapsed</dt><dd>{(receipt.spent.elapsedMs / 1000).toFixed(1)} of {(receipt.budget.maximumElapsedMs / 1000).toFixed(1)} seconds</dd></div>
            </dl>
          </section>
        </>}
    </div>
  </Dialog>, document.body);
}

/** Missing or older evidence endpoints never interfere with the delivered answer. */
export function MemoryUsed({ scope, receiptIds, revision, sequence, ready = true, connectionEpoch = 0 }: { scope: RecallScope; receiptIds?: string[]; revision: number; sequence: number; ready?: boolean; connectionEpoch?: number }) {
  const [id, setId] = useState<string>(), [opened, setOpened] = useState<string>();
  const identities = receiptIds?.join(',');
  useEffect(() => { setId(undefined); setOpened(undefined); }, [scope.commandId, scope.taskId, scope.application, connectionEpoch]);
  useEffect(() => {
    let current = true;
    if (ready) void (receiptIds ? Promise.all(receiptIds.map(id => window.ada.recallReceipt(id))) : window.ada.recallReceipts(scope).then(page => page.items)).then(items => {
      if (current) setId(items.find(item => item?.evidence.some(evidence => evidence.state === 'used'))?.id);
    }).catch(() => { /* A receipt is optional evidence, never a condition for displaying an answer. */ });
    return () => { current = false; };
  }, [scope.commandId, scope.taskId, scope.application, identities, revision, ready, connectionEpoch]);
  return <>{id && <IconButton icon="connections" label="Memory used" onClick={() => setOpened(id)} />}
    {opened && <RecallEvidenceReader id={opened} sequence={sequence} ready={ready} connectionEpoch={connectionEpoch} onClose={() => setOpened(undefined)} />}</>;
}
