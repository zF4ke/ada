import type Database from 'better-sqlite3';
import type { Task, TaskIntent, TaskStatus, WorkSnapshot } from '../../../../packages/protocol/src/work.ts';

type ClockTransition = { status: TaskStatus; intent: TaskIntent; at: string };
export function taskActiveTime(transitions: ClockTransition[]) {
  let activeMs = 0, activeSince: string | null = null;
  for (const state of transitions) {
    const running = state.status === 'running' && state.intent === 'run';
    if (activeSince && !running) { activeMs += Math.max(0, Date.parse(state.at) - Date.parse(activeSince)); activeSince = null; }
    if (!activeSince && running) activeSince = state.at;
  }
  return { activeMs, activeSince };
}

const continuationFields = ['ownerQuestion', 'ownerQuestionId', 'ownerQuestionMode', 'ownerQuestionOptions', 'browserOwner'] as const;
const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
/** Public task state excludes model messages, proposals, and private working context. */
export function presentTask(task: Task): Task {
  const state = object(task.continuation);
  if (!state) return { ...task, continuation: null };
  const direct = object(state.directToolkit), result = object(state.result);
  return { ...task, continuation: {
    ...Object.fromEntries(continuationFields.filter(key => state[key] !== undefined).map(key => [key, state[key]])),
    ...(direct ? { directToolkit: { application: direct.application } } : {}),
    ...(result ? { result: direct ? result : { summary: result.summary, files: result.files } } : {}),
  } };
}

const continuationSql = `CASE WHEN json_type(continuation)='object' THEN json_object(
  ${continuationFields.map(key => `'${key}',json_extract(continuation,'$.${key}')`).join(',')},
  'directToolkit',CASE WHEN json_type(continuation,'$.directToolkit')='object' THEN json_object('application',json_extract(continuation,'$.directToolkit.application')) END,
  'result',CASE WHEN json_type(continuation,'$.result')='object' THEN CASE WHEN json_type(continuation,'$.directToolkit')='object'
    THEN json_extract(continuation,'$.result') ELSE json_object('summary',json_extract(continuation,'$.result.summary'),'files',json_extract(continuation,'$.result.files')) END END
) ELSE NULL END`;

/** Read the desktop projection inside SQLite rather than transferring full task histories between processes. */
export function desktopTaskSnapshot(db: Database.Database): WorkSnapshot {
  const rows = db.prepare(`SELECT task_id AS id,parent_task_id AS parentId,source_command_id AS sourceCommandId,
    goal,model,intent,status,revision,${continuationSql} AS continuation,worker_generation AS generation,wait_reason AS waitReason,
    created_at AS createdAt,updated_at AS updatedAt,purpose FROM task WHERE purpose='owner' ORDER BY created_at DESC,task_id DESC`).all() as
    (Omit<Task, 'continuation' | 'dependencies'> & { continuation: string | null })[];
  const clocks = db.prepare("SELECT json_extract(value,'$.status') AS status,json_extract(value,'$.intent') AS intent,committed_at AS at FROM task_transition WHERE task_id=? ORDER BY revision");
  const dependencies = db.prepare('SELECT prerequisite_id AS id FROM task_dependency WHERE task_id=? ORDER BY prerequisite_id');
  return { sequence: (db.prepare('SELECT coalesce(max(sequence),0) AS n FROM task_transition').get() as { n: number }).n,
    tasks: rows.map(row => ({ ...row, ...taskActiveTime(clocks.all(row.id) as ClockTransition[]), continuation: row.continuation ? JSON.parse(row.continuation) : null,
      dependencies: (dependencies.all(row.id) as { id: string }[]).map(item => item.id) })) };
}
