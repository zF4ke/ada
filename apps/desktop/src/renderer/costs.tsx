import { useEffect, useRef, useState } from 'react';
import type { AccountingHistory, CostSummary, CostTotal } from '../../../../packages/protocol/src/costs.ts';
import { allModelChoices } from '../../../../packages/protocol/src/models.ts';
import { ModelBrandIcon } from './design-system/brand-icon.tsx';
import { ScrollLoader } from './scroll-loader.tsx';
import { ViewTitle, Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import './costs.css';
import { useReaderNavigation } from './use-reader-navigation.ts';

const money = (value: number) => value > 0 && value < .000001 ? '<$0.000001' : `$${value.toLocaleString(undefined, { minimumFractionDigits: value === 0 ? 0 : 2, maximumFractionDigits: 6 })}`;
function amount(total: CostTotal) { return total.known ? money(total.usd) : total.subscription === total.requests && total.requests > 0 ? 'Subscription' : total.requests ? 'Unknown' : money(0); }
function missing(total: CostTotal) {
  return [total.pending ? `${total.pending} pending` : '', total.unknown ? `${total.unknown} with unknown cost` : '', total.unsupported ? `${total.unsupported} without provider accounting` : '', total.conflicts ? `${total.conflicts} conflicting reports` : '', total.subscription ? `${total.subscription} via subscription` : ''].filter(Boolean).join(', ');
}

function AccountingEvidence({ id, ready, connectionEpoch }: { id: string; ready: boolean; connectionEpoch: number }) {
  const [history, setHistory] = useState<AccountingHistory>(), [error, setError] = useState(false), [busy, setBusy] = useState(false);
  const generation = useRef(0), fetching = useRef(false);
  useEffect(() => { ++generation.current; fetching.current = false; setBusy(false); let alive = true; setHistory(undefined); setError(false); if (!ready) return; void window.ada.accountingHistory(id).then(value => { if (alive) setHistory(value); }, () => { if (alive) setError(true); }); return () => { alive = false; generation.current++; }; }, [id, ready, connectionEpoch]);
  return <div className="accounting-evidence">{error && !history ? <InlineNotice tone="danger">Could not load accounting reports.</InlineNotice> : !history ? ready ? <p>Loading reports…</p> : null : <>
    {!history.reports.length && <p>No separate provider report is available.</p>}
    {history.reports.map(report => <p key={report.sequence}><span>{report.origin === 'stream' ? 'Response stream' : 'Provider lookup'}</span><time dateTime={report.observedAt}>{new Date(report.observedAt).toLocaleString()}</time><strong>{report.usage.cost === null ? 'Unknown cost' : money(report.usage.cost)}</strong></p>)}
    <ScrollLoader cursor={ready ? history.olderCursor : null} busy={busy} error={error ? 'Could not load earlier accounting reports.' : undefined} load={async () => {
      if (fetching.current) return;
      const epoch = generation.current; fetching.current = true; setBusy(true); setError(false);
      try {
        const page = await window.ada.accountingHistory(id, history.olderCursor!);
        if (epoch === generation.current) setHistory(previous => previous && ({ reports: [...new Map([...previous.reports, ...page.reports].map(report => [report.sequence, report])).values()], olderCursor: page.olderCursor }));
      } catch { if (epoch === generation.current) setError(true); }
      finally { if (epoch === generation.current) { fetching.current = false; setBusy(false); } }
    }} label="Loading earlier reports..." />
  </>}</div>;
}

export function Costs({ ready = true, connectionEpoch = 0 }: { ready?: boolean; connectionEpoch?: number }) {
  const [summary, setSummary] = useState<CostSummary>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const reader = useReaderNavigation<NonNullable<CostSummary['recent']>[number]>(request => `cost:${request.id}`), selected = reader.value;
  useEffect(() => { setSummary(undefined); reader.close(); }, [connectionEpoch]);
  useEffect(() => {
    setError(false); if (!ready) return;
    let alive = true;
    let inFlight = false;
    const refresh = async () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      try {
        const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
        const next = await window.ada.costs(midnight.toISOString());
        if (alive) { setSummary(next); setError(false); }
      } catch { if (alive) setError(true); }
      finally { inFlight = false; }
    };
    const onVisible = () => { void refresh(); };
    const timer = setInterval(onVisible, 5000);
    document.addEventListener('visibilitychange', onVisible);
    void refresh();
    return () => { alive = false; clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [revision, ready, connectionEpoch]);
  const request = summary?.recent?.find(item => item.id === selected?.id) ?? selected;
  if (request) return <div className="costs-content"><TextButton className="back-link" icon="arrow" autoFocus onClick={reader.close}>Back to costs</TextButton><h2 className="accounting-detail-heading">{allModelChoices.find(choice => choice.id === request.model)?.name ?? request.model}</h2><p className="costs-coverage">{new Date(request.startedAt).toLocaleString()}. {request.providers.join(', ') || 'Provider not recorded'}</p>{request.pending && <p className="costs-coverage">Ada checks again automatically. This does not repeat the model request.</p>}{request.conflict && <InlineNotice tone="warning">Provider reports disagree. This request is excluded from the recorded total.</InlineNotice>}<AccountingEvidence id={request.id} ready={ready} connectionEpoch={connectionEpoch} /></div>;
  return <div className="costs-content">
    <div className="costs-heading view-heading"><ViewTitle icon="costs">Costs</ViewTitle><span>USD</span></div>
    {error && <InlineNotice tone="danger"><span>Could not update costs.</span><button onClick={() => setRevision(value => value + 1)}>Retry</button></InlineNotice>}
    {ready && !summary && !error && <p role="status" className="costs-empty">Loading costs…</p>}
    {summary && <>
      <dl className="costs-totals">
        <div><dt>Today</dt><dd>{amount(summary.today)}{missing(summary.today) && <small>{missing(summary.today)}</small>}</dd></div>
        <div><dt>Total recorded</dt><dd>{amount(summary.total)}{missing(summary.total) && <small>{missing(summary.total)}</small>}</dd></div>
      </dl>
      {summary.total.requests === 0 ? <p className="costs-empty">No model usage yet.</p> : <>
        <div className="costs-table-head"><span>Model</span><span>Requests</span><span>Recorded</span></div>
        <ul className="costs-models" aria-label="Costs by model">{summary.models.map(row => <li key={row.model}>
          <div className="costs-model"><ModelBrandIcon model={row.model} /><div><span title={row.model}>{allModelChoices.find(choice => choice.id === row.model)?.name ?? (row.kind === 'embedding' ? 'Memory search' : row.model)}</span>
            <small>{missing(row.total)}</small></div></div>
          <span>{row.total.requests.toLocaleString()}</span><span className="costs-amount">{amount(row.total)}</span>
        </li>)}</ul>
        <p className="costs-coverage">Recorded by Ada since {new Date(summary.since!).toLocaleDateString()}.{summary.total.pending || summary.total.unknown ? ' Unreported charges are excluded.' : ''}{error ? ' Updates unavailable.' : ''}</p>
        {!!summary.recent?.length && <section className="accounting-requests" aria-label="Recent requests"><h3 className="accounting-title"><Icon name="history" />Recent requests</h3>{summary.recent.map(request => <button className="accounting-request-link" key={request.id} data-reader-trigger={`cost:${request.id}`} onClick={() => reader.open(request)}><span>{allModelChoices.find(choice => choice.id === request.model)?.name ?? request.model}<small>{new Date(request.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></span><strong>{request.conflict ? 'Conflicting reports' : request.pending ? 'Updating cost' : request.cost === null ? 'Unknown' : money(request.cost)}</strong><Icon name="arrow" /></button>)}</section>}
      </>}
    </>}
  </div>;
}
