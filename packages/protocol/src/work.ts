import { parseOwnerAnswer, type OwnerAnswer } from './questions.ts';
export type TaskIntent = 'run' | 'pause' | 'stop';
export type TaskStatus = 'ready' | 'running' | 'waiting' | 'recovering' | 'completed' | 'failed' | 'stopped';
export type Task = {
  id: string; parentId: string | null; sourceCommandId: string | null;
  goal: string; model: string; intent: TaskIntent; status: TaskStatus; revision: number;
  continuation: unknown; generation: string | null; waitReason: string | null;
  createdAt: string; updatedAt: string; dependencies: string[]; activeMs?: number; activeSince?: string | null;
  purpose?: 'owner' | 'memory-review';
};
export type TaskCommand = { commandId: string } & (
  { kind: 'start'; taskId: string; goal: string; model: string; sourceCommandId?: string;
    parent?: { id: string; revision: number }; dependencies?: string[]; directToolkit?: import('./toolkit.ts').ToolkitAction } |
  { kind: 'stop' | 'pause'; taskId: string; revision: number } |
  { kind: 'resume'; taskId: string; revision: number; model?: string } |
  { kind: 'answer'; taskId: string; revision: number; questionId: string; answer: OwnerAnswer } |
  { kind: 'steer'; taskId: string; revision: number; goal: string; dependencies?: string[] }
);
export type TaskClaim = { taskId: string; revision: number; generation: string };
export type Resource = { key: string; mode: 'read' | 'write' };
export type OperationRequest = {
  id: string; effectKey: string; adapter: string; request: unknown;
  resources: Resource[];
  activationId?: string;
};
export type WorkAttempt = {
  id: string; operationId: string; taskId: string; taskRevision: number; generation: string;
  number: number; adapter: string; request: unknown;
  outcome: 'pending' | 'succeeded' | 'failed' | 'cancelled' | 'uncertain';
  admittedAt: string; sentAt: string | null; endedAt: string | null;
  retryAt: string | null;
  released: boolean; result: unknown;
};
export type AttemptObservation = {
  id: string; attemptId: string; outcome: Exclude<WorkAttempt['outcome'], 'pending'>;
  result: unknown; released: boolean;
  retryAt?: string;
};
export type TaskEvent = { sequence: number; id: string; kind: string; task: Task; at: string };
export type WorkSnapshot = { sequence: number; tasks: Task[] };
export type TaskProgress = { at: string; text: string; state: 'active' | 'done' | 'retrying'; message?: boolean }[];
export type TaskControl = Extract<TaskCommand, { kind: 'stop' | 'pause' | 'resume' }>;
export function parseTaskControl(value: unknown): TaskControl {
  const command = value as TaskControl | null;
  const identity = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
  if (!command || !identity(command.commandId) || !identity(command.taskId) || !Number.isSafeInteger(command.revision) || command.revision < 1 || !['stop', 'pause', 'resume'].includes(command.kind)) throw new Error('Invalid task control.');
  if (command.kind === 'resume' && command.model !== undefined && (typeof command.model !== 'string' || !command.model.trim() || command.model.length > 256)) throw new Error('Invalid resume model.');
  return { commandId: command.commandId, taskId: command.taskId, revision: command.revision, kind: command.kind,
    ...(command.kind === 'resume' && command.model !== undefined ? { model: command.model } : {}) };
}

export type TaskAnswer = Extract<TaskCommand, { kind: 'answer' }>;
export type TaskAction = TaskControl | TaskAnswer;
export function parseTaskAction(value: unknown): TaskAction {
  const command = value as TaskAction | null;
  if (command?.kind !== 'answer') return parseTaskControl(value);
  const control = parseTaskControl({ ...command, kind: 'resume' });
  if (typeof command.questionId !== 'string' || !command.questionId.length || command.questionId.length > 200) throw new Error('Invalid question identity.');
  return { ...control, kind: 'answer', questionId: command.questionId, answer: parseOwnerAnswer(command.answer) };
}
