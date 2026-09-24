export const protocolVersion = 1;
import type { ModelAttempt, ModelConfiguration, ModelState } from './models.ts';
export const maxTextLength = 64_000;

export type InputCommand = {
  version: 1;
  commandId: string;
  conversationId: 'main';
  content: string;
};
export type Receipt = {
  commandId: string;
  sequence: number;
  receivedAt: string;
  handling: 'pending';
};
export type ConversationEvent = Receipt & { kind: 'input.accepted'; content: string };
export type Snapshot = { version: 1; sequence: number; messages: ConversationEvent[] };
export type RuntimeInfo = { node: string; sqlite: string; vector: string; foreignKeys: boolean; journal: string };
export type Connection = { version: 1; port: number; token: string; instanceId: string; pid: number };
export type PendingInput = { command: InputCommand; error?: string };
export type LocalState = { version: 1; draft: string; outbox: PendingInput[]; dismissed?: string[] };
export type DesktopState = {
  connection: 'connecting' | 'connected' | 'disconnected';
  snapshot: Snapshot;
  local: LocalState;
  error?: string;
};
export type DesktopBridge = {
  state(): Promise<DesktopState>;
  saveDraft(content: string): Promise<void>;
  submit(content: string): Promise<void>;
  dismissInput(id: string): Promise<void>;
  restoreInputs(): Promise<void>;
  retry(): Promise<void>;
  hide(): Promise<void>;
  fitContent(height: number, reducedMotion: boolean): Promise<void>;
  models(refresh?: boolean): Promise<ModelState>;
  configureModels(configuration: ModelConfiguration): Promise<ModelState>;
  connectOpenRouter(key: string): Promise<ModelState>;
  testModel(id: string): Promise<ModelAttempt>;
  modelAttempt(id: string): Promise<ModelAttempt | null>;
  cancelModel(id: string): Promise<void>;
  subscribe(listener: (state: DesktopState) => void): () => void;
};

export class CommandError extends Error {
  constructor(public readonly code: 'invalid_input' | 'conflict', message: string) { super(message); }
}

export function parseInput(value: unknown): InputCommand {
  if (!value || typeof value !== 'object') throw new CommandError('invalid_input', 'Expected an input command.');
  const input = value as Record<string, unknown>;
  if (input.version !== protocolVersion || input.conversationId !== 'main' ||
      typeof input.commandId !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(input.commandId) ||
      typeof input.content !== 'string' || !input.content.trim() || input.content.length > maxTextLength ||
      Object.keys(input).some(key => !['version', 'conversationId', 'commandId', 'content'].includes(key))) {
    throw new CommandError('invalid_input', 'The input is empty, too long, or has an invalid identity.');
  }
  return { version: 1, conversationId: 'main', commandId: input.commandId, content: input.content };
}

export function mergeEvent(snapshot: Snapshot, event: ConversationEvent): Snapshot {
  if (snapshot.messages.some(message => message.commandId === event.commandId)) return snapshot;
  return {
    version: 1,
    sequence: Math.max(snapshot.sequence, event.sequence),
    messages: [...snapshot.messages, event].sort((left, right) => left.sequence - right.sequence),
  };
}
