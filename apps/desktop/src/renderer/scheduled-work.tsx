import { useEffect, useRef, useState } from 'react';
import type { Schedule, ScheduleControl, ScheduleOccurrence, SchedulePage, ScheduleSpec, ReminderPage } from '../../../../packages/protocol/src/schedules.ts';
import { ScrollLoader } from './scroll-loader.tsx';
import { Icon, IconButton, InlineNotice, TextButton, ViewTitle } from './design-system/components.tsx';
import { Disclosure } from './design-system/disclosure.tsx';
import { SelectField } from './design-system/select.tsx';
import './scheduled-work.css';

export type ScheduleBridge = {
  schedules(before?: number, includeFinished?: boolean): Promise<SchedulePage>;
  controlSchedule(command: ScheduleControl): Promise<Schedule>;
  acknowledgeReminder(id: string): Promise<ScheduleOccurrence[]>;
  pendingReminders(after?: number): Promise<ReminderPage>;
};
const dateLabel = (schedule: Schedule) => schedule.nextDueAt ? new Intl.DateTimeFormat(undefined, {
  timeZone: schedule.timeZone, dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(schedule.nextDueAt)) : 'Finished';

function ScheduleRow({ schedule, api, refresh }: { schedule: Schedule; api: ScheduleBridge; refresh(): void }) {
  const [editing, setEditing] = useState(false), [draft, setDraft] = useState<ScheduleSpec>(schedule), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  async function control(action: ScheduleControl['action']) {
    setBusy(true); setError(undefined);
    try {
      const { kind, text, localTime, timeZone, recurrence } = draft;
      await api.controlSchedule({ id: schedule.id, revision: schedule.revision, action, ...(action === 'edit' ? { spec: { kind, text, localTime: localTime.length === 16 ? `${localTime}:00` : localTime, timeZone, ...(recurrence ? { recurrence } : {}) } } : {}) });
      setEditing(false); refresh();
    } catch (error) { setError(error instanceof Error ? error.message : 'Could not update this schedule.'); }
    finally { setBusy(false); }
  }
  return <li className="schedule-row">
    <Disclosure title={<><Icon name={schedule.kind === 'reminder' ? 'clock' : 'tasks'} /><span className="schedule-title">{schedule.text}</span><span className="schedule-date">{schedule.status === 'paused' ? 'Paused' : schedule.status === 'cancelled' ? 'Cancelled' : dateLabel(schedule)}</span></>}>
      <p className="schedule-context">{schedule.kind === 'task' ? 'Starts a task' : 'Reminds you'} in {schedule.timeZone}{schedule.recurrence ? `, every ${schedule.recurrence.interval === 1 ? '' : `${schedule.recurrence.interval} `}${({ daily: 'day', weekly: 'week', monthly: 'month' })[schedule.recurrence.frequency]}${schedule.recurrence.interval > 1 ? 's' : ''}` : ''}.</p>
      {editing ? <form className="schedule-editor" onSubmit={event => { event.preventDefault(); void control('edit'); }}>
        <label>What to {draft.kind === 'reminder' ? 'remember' : 'do'}<textarea aria-label={draft.kind === 'reminder' ? 'What to remember' : 'What to do'} value={draft.text} required onChange={event => setDraft({ ...draft, text: event.target.value })} /></label>
        <label>Local date and time<input type="datetime-local" step="1" value={draft.localTime} required onChange={event => setDraft({ ...draft, localTime: event.target.value })} /></label>
        <label>Time zone<input value={draft.timeZone} required onChange={event => setDraft({ ...draft, timeZone: event.target.value })} /></label>
        <SelectField label="Repeat" value={draft.recurrence?.frequency ?? 'once'} options={[{ value: 'once', label: 'Once' }, { value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }]}
          onChange={value => setDraft({ ...draft, recurrence: value === 'once' ? undefined : { frequency: value as 'daily' | 'weekly' | 'monthly', interval: draft.recurrence?.interval ?? 1 } })} />
        {draft.recurrence && <label>Every<input type="number" min="1" max={Number.MAX_SAFE_INTEGER} value={draft.recurrence.interval} required onChange={event => setDraft({ ...draft, recurrence: { ...draft.recurrence!, interval: Number(event.target.value) } })} /></label>}
        <div className="schedule-actions"><TextButton type="submit" icon="check" disabled={busy}>{busy ? 'Saving...' : 'Save changes'}</TextButton><TextButton disabled={busy} onClick={() => setEditing(false)}>Keep current schedule</TextButton></div>
      </form> : <div className="schedule-actions">
        {schedule.status !== 'cancelled' && <TextButton icon="document" disabled={busy} onClick={() => { setDraft(schedule); setEditing(true); }}>Edit</TextButton>}
        {['active', 'paused'].includes(schedule.status) && <TextButton icon={schedule.status === 'paused' ? 'play' : 'pause'} disabled={busy} onClick={() => void control(schedule.status === 'paused' ? 'resume' : 'pause')}>{schedule.status === 'paused' ? 'Resume' : 'Pause'}</TextButton>}
        {schedule.status !== 'cancelled' && <TextButton icon="close" disabled={busy} onClick={() => void control('cancel')}>Cancel schedule</TextButton>}
      </div>}
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    </Disclosure>
  </li>;
}

export function ScheduledWork({ api, ready = true, connectionEpoch = 0 }: { api: ScheduleBridge; ready?: boolean; connectionEpoch?: number }) {
  const [page, setPage] = useState<SchedulePage>(), [error, setError] = useState<string>(), [finished, setFinished] = useState(false), [revision, setRevision] = useState(0);
  const [reminders, setReminders] = useState<ReminderPage>();
  const [loading, setLoading] = useState(false), [moreError, setMoreError] = useState<string>();
  const generation = useRef(0), fetching = useRef(false);
  const scheduleCursors = useRef<number[]>([]), reminderCursors = useRef<number[]>([]);
  useEffect(() => { scheduleCursors.current = []; reminderCursors.current = []; fetching.current = false; setPage(undefined); setReminders(undefined); setLoading(false); setMoreError(undefined); }, [api, ready, connectionEpoch]);
  const refresh = () => setRevision(value => value + 1);
  useEffect(() => {
    ++generation.current; fetching.current = false; setLoading(false);
    let alive = true, timer: ReturnType<typeof setTimeout>;
    setError(undefined); if (!ready) return;
    const load = async () => {
      try {
        if (fetching.current) return;
        const scheduleBefore = [...scheduleCursors.current], reminderAfter = [...reminderCursors.current];
        const next = await api.schedules(undefined, finished);
        const older = await Promise.all(scheduleBefore.map(cursor => api.schedules(cursor, finished)));
        const pendingPages = await Promise.all(reminderAfter.map(cursor => api.pendingReminders(cursor)));
        if (scheduleBefore.length !== scheduleCursors.current.length || reminderAfter.length !== reminderCursors.current.length) return;
        const schedulePages = [next, ...older], pending = { items: [...new Map([next.reminders, ...pendingPages.map(page => page.items)].flat().map(item => [item.id, item])).values()], nextCursor: pendingPages.length ? pendingPages.at(-1)!.nextCursor : next.nextReminderCursor };
        next.items = [...new Map(schedulePages.flatMap(page => page.items).map(item => [item.id, item])).values()];
        next.nextCursor = older.length ? older.at(-1)!.nextCursor : next.nextCursor;
        if (alive) { setPage(next); setReminders(pending); setError(undefined); }
      }
      catch { if (alive) { setError('Could not load schedules.'); } }
      finally { if (alive) timer = setTimeout(() => void load(), 2000); }
    };
    void load(); return () => { alive = false; clearTimeout(timer); };
  }, [api, finished, revision, ready, connectionEpoch]);
  async function more(kind: 'schedules' | 'reminders') {
    const cursor = kind === 'schedules' ? page?.nextCursor : reminders?.nextCursor;
    if (!ready || cursor === null || cursor === undefined || fetching.current) return;
    const epoch = generation.current; fetching.current = true; setLoading(true); setMoreError(undefined);
    try {
      if (kind === 'schedules') {
        const next = await api.schedules(cursor, finished);
        if (epoch !== generation.current) return;
        if (!scheduleCursors.current.includes(cursor)) scheduleCursors.current.push(cursor);
        setPage(previous => previous && ({ ...previous, items: [...new Map([...previous.items, ...next.items].map(item => [item.id, item])).values()], nextCursor: next.nextCursor }));
      } else {
        const next = await api.pendingReminders(cursor);
        if (epoch !== generation.current) return;
        if (!reminderCursors.current.includes(cursor)) reminderCursors.current.push(cursor);
        setReminders(previous => previous && ({ items: [...new Map([...previous.items, ...next.items].map(item => [item.id, item])).values()], nextCursor: next.nextCursor }));
      }
    } catch { if (epoch === generation.current) setMoreError('Could not load more scheduled work.'); }
    finally { if (epoch === generation.current) { fetching.current = false; setLoading(false); } }
  }
  return <section className="scheduled-work" aria-label="Scheduled work">
    {reminders?.items.map(reminder => <div className="scheduled-reminder" role="status" key={reminder.id}><Icon name="clock" /><p>{reminder.text}</p><IconButton icon="check" label="Dismiss reminder" onClick={() => { void api.acknowledgeReminder(reminder.id).then(refresh).catch(() => setError('Could not dismiss this reminder.')); }} /></div>)}
    <ScrollLoader cursor={ready ? reminders?.nextCursor : null} busy={loading} error={moreError} load={() => more('reminders')} label="Loading more reminders..." />
    <div className="schedule-heading view-heading">
      <ViewTitle icon="clock">Scheduled{page?.items.length ? <span className="schedule-count">{page.items.length}</span> : null}</ViewTitle>
      <TextButton icon="history" aria-pressed={finished} onClick={() => { scheduleCursors.current = []; setPage(undefined); setFinished(value => !value); }}>{finished ? 'Upcoming only' : 'Show history'}</TextButton>
    </div>
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      {ready && !page && !error && <p className="schedule-context" role="status">Loading schedules…</p>}
      {page && !page.items.length && <p className="schedule-empty">{finished ? 'No schedules yet.' : 'No upcoming schedules.'}</p>}
      <ul className="schedule-list">{page?.items.map(schedule => <ScheduleRow key={schedule.id} schedule={schedule} api={api} refresh={refresh} />)}</ul>
      <ScrollLoader cursor={ready ? page?.nextCursor : null} busy={loading} error={moreError} load={() => more('schedules')} label="Loading earlier schedules..." />
  </section>;
}
