import type Database from 'better-sqlite3';
import type { TaskIntent, TaskStatus } from '../../../../packages/protocol/src/work.ts';
import { SqlStatements } from '../statements.ts';

type Transition = { status: TaskStatus; intent: TaskIntent; at: string };
type Clock = { activeMs: number; activeSince: string | null };
const empty = (): Clock => ({ activeMs: 0, activeSince: null });

function advance(clock: Clock, state: Transition): Clock {
  const running = state.status === 'running' && state.intent === 'run';
  let { activeMs, activeSince } = clock;
  if (activeSince && !running) { activeMs += Math.max(0, Date.parse(state.at) - Date.parse(activeSince)); activeSince = null; }
  if (!activeSince && running) activeSince = state.at;
  return { activeMs, activeSince };
}

export function taskActiveTime(transitions: Transition[]): Clock {
  return transitions.reduce(advance, empty());
}

/** Each journal entry retains the clock before its transition. Apply that final transition once. */
export function taskClock(db: Database.Database, taskId: string, revision: number): Clock {
  const sql = new SqlStatements(db);
  const latest = sql.prepare(`SELECT json_extract(value,'$.status') AS status,json_extract(value,'$.intent') AS intent,
    json_extract(value,'$.activeMs') AS activeMs,json_extract(value,'$.activeSince') AS activeSince,
    json_type(value,'$.activeSince') AS anchorType,committed_at AS at
    FROM task_transition WHERE task_id=? AND revision<=? ORDER BY revision DESC LIMIT 1`).get(taskId, revision) as
    (Transition & { activeMs: number | null; activeSince: string | null; anchorType: string | null }) | undefined;
  if (latest && Number.isFinite(latest.activeMs) && latest.activeMs! >= 0 &&
    (latest.anchorType === 'null' || latest.anchorType === 'text' && Number.isFinite(Date.parse(latest.activeSince!)))) {
    return advance({ activeMs: latest.activeMs!, activeSince: latest.activeSince }, latest);
  }
  // Older entries predate clock anchors. Their canonical transitions remain the reference.
  return taskActiveTime(sql.prepare(`SELECT json_extract(value,'$.status') AS status,json_extract(value,'$.intent') AS intent,
    committed_at AS at FROM task_transition WHERE task_id=? AND revision<=? ORDER BY revision`).all(taskId, revision) as Transition[]);
}
