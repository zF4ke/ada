import { parseNavigationShortcuts } from '../../../packages/protocol/src/navigation.ts';
import { parseAlertPreferences } from '../../../packages/protocol/src/desktop-alerts.ts';
import { parseDisplayPreferences } from '../../../packages/protocol/src/display.ts';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseAttachments, type Attachment } from '../../../packages/protocol/src/attachments.ts';
import { maxTextLength, parseInput, type LocalState } from '../../../packages/protocol/src/index.ts';
import { parseTaskAction } from '../../../packages/protocol/src/work.ts';
import { parseToolkitCommand } from '../../../packages/protocol/src/toolkit.ts';
import { readStoredFile, writeStoredFile } from '../../../packages/security/src/files.ts';

/** Serialized, replace-on-commit writes keep drafts and retry identities together. */
export class LocalStateStore {
  private value: LocalState = { version: 1, draft: '', outbox: [] };
  private latestDraft = '';
  private writeFailure?: unknown;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private readonly path: string) {}
  async load() {
    await mkdir(dirname(this.path), { recursive: true });
    let text: string;
    try { text = (await readStoredFile(this.path)).toString('utf8'); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
    const value = JSON.parse(text) as LocalState;
    if (value.version !== 1 || typeof value.draft !== 'string' || value.draft.length > maxTextLength || !Array.isArray(value.outbox)) {
      throw new Error('The saved draft could not be read. It has been left untouched.');
    }
    if (value.insightClientId !== undefined && !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.insightClientId)) throw new Error('The saved insight client identity could not be read.');
    for (const entry of value.outbox) parseInput(entry.command);
    if (value.draftAttachments) parseAttachments(value.draftAttachments);
    if (value.toolkit !== undefined) {
      if (!Array.isArray(value.toolkit)) throw new Error('The saved application actions could not be read.');
      for (const entry of value.toolkit) parseToolkitCommand(entry.command);
    }
    if (value.draftTargetId !== undefined && (typeof value.draftTargetId !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value.draftTargetId))) throw new Error('The saved task target could not be read.');
    if (value.controls !== undefined) {
      if (!Array.isArray(value.controls)) throw new Error('The saved task controls could not be read.');
      for (const entry of value.controls) parseTaskAction(entry.command);
    }
    if (value.dismissedTasks !== undefined && (!Array.isArray(value.dismissedTasks) || !value.dismissedTasks.every(id => typeof id === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)))) throw new Error('The saved task view state could not be read.');
    if (value.dismissedTaskAnswers !== undefined && (!Array.isArray(value.dismissedTaskAnswers) || !value.dismissedTaskAnswers.every(id => typeof id === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)))) throw new Error('The saved task answer view state could not be read.');
    if (value.reminderNotices !== undefined && (!value.reminderNotices || typeof value.reminderNotices !== 'object' || Array.isArray(value.reminderNotices) || Object.entries(value.reminderNotices).some(([host, ids]) => host.length > 300 || !Array.isArray(ids) || ids.length > 100 || !ids.every(id => typeof id === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))))) throw new Error('The saved reminder notification state could not be read.');
    if (value.reminderDeliveryCursors !== undefined && (!value.reminderDeliveryCursors || typeof value.reminderDeliveryCursors !== 'object' || Array.isArray(value.reminderDeliveryCursors) || Object.entries(value.reminderDeliveryCursors).some(([host, cursor]) => host.length > 300 || !Number.isSafeInteger(cursor) || cursor < 0))) throw new Error('The saved reminder delivery state could not be read.');
    if (value.reminderDelivery !== undefined && (!value.reminderDelivery || typeof value.reminderDelivery !== 'object' || Array.isArray(value.reminderDelivery) ||
      Object.entries(value.reminderDelivery).some(([host, items]) => host.length > 300 || !Array.isArray(items) || items.some(item => !item ||
        !item.occurrence || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(item.occurrence.id) || typeof item.occurrence.text !== 'string' || item.occurrence.text.length > 64000 ||
        typeof item.soundClaimed !== 'boolean' || !['pending', 'sending', 'failed', 'unsupported'].includes(item.native) || !Number.isInteger(item.attempts) || item.attempts < 0 || item.attempts > 3 ||
        !Number.isFinite(item.retryAt) || item.retryAt < 0 || item.error !== undefined && (typeof item.error !== 'string' || item.error.length > 500))))) throw new Error('The saved reminder notification queue could not be read.');
    if (value.dismissed !== undefined && (!Array.isArray(value.dismissed) || !value.dismissed.every(id => typeof id === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)))) throw new Error('The saved view state could not be read. It has been left untouched.');
    if (value.shortcut !== undefined && (typeof value.shortcut !== 'string' || value.shortcut.length > 80)) throw new Error('The saved shortcut could not be read.');
    if (value.keepOpen !== undefined && typeof value.keepOpen !== 'boolean') throw new Error('The saved window setting could not be read.');
    if (value.autoHide !== undefined && typeof value.autoHide !== 'boolean') throw new Error('The saved auto-hide setting could not be read.');
    if (value.openExpanded !== undefined && typeof value.openExpanded !== 'boolean') throw new Error('The saved opening size could not be read.');
    if (value.onboarded !== undefined && typeof value.onboarded !== 'boolean') throw new Error('The saved setup state could not be read.');
    if (value.navigationShortcuts !== undefined) parseNavigationShortcuts(value.navigationShortcuts);
    if (value.alertPreferences !== undefined) value.alertPreferences = parseAlertPreferences(value.alertPreferences);
    if (value.display !== undefined) parseDisplayPreferences(value.display);
    if (value.alertLedger !== undefined && (!value.alertLedger || typeof value.alertLedger !== 'object' || Array.isArray(value.alertLedger) || Object.entries(value.alertLedger).some(([host, ledger]) => host.length > 300 || !ledger || !Number.isSafeInteger(ledger.cursor) || ledger.cursor < 0 || !Number.isSafeInteger(ledger.unread) || ledger.unread < 0 || !Array.isArray(ledger.claims) || ledger.claims.some(id => typeof id !== 'string' || id.length > 200)))) throw new Error('The saved alert state could not be read.');
    this.value = value;
    this.latestDraft = value.draft;
  }
  read(): LocalState { return structuredClone(this.value); }
  change(update: (current: LocalState) => LocalState): Promise<void> {
    const write = this.tail.then(async () => {
      const draftAtStart = this.latestDraft;
      const next = update({ ...this.read(), draft: draftAtStart });
      const temporary = `${this.path}.${randomUUID()}.next`;
      try { await writeStoredFile(temporary, Buffer.from(JSON.stringify(next))); await rename(temporary, this.path); }
      finally { await rm(temporary, { force: true }); }
      this.value = next;
      if (this.latestDraft === draftAtStart) this.latestDraft = next.draft;
      this.writeFailure = undefined;
    });
    this.tail = write.catch(error => { this.writeFailure = error; });
    return write;
  }
  saveDraft(content: string) {
    if (typeof content !== 'string' || content.length > maxTextLength) throw new Error('Draft is too long.');
    this.latestDraft = content;
    return this.change(state => state);
  }
  saveAttachments(attachments: Attachment[]) {
    const parsed = parseAttachments(attachments);
    return this.change(state => ({ ...state, draftAttachments: parsed }));
  }
  submit(content: string, targetTaskId?: string, attachments?: Attachment[]) {
    const command = parseInput({ version: 1, commandId: randomUUID(), conversationId: 'main', content: content.trim() ? content : attachments?.length ? `Attached: ${attachments.map(item => item.name).join(', ')}` : content, ...(targetTaskId ? { targetTaskId } : {}), ...(attachments?.length ? { attachments } : {}) });
    return this.change(state => ({ ...state, draft: state.draft === content ? '' : state.draft,
      draftAttachments: state.draftAttachments?.filter(item => !command.attachments?.some(sent => sent.id === item.id)),
      draftTargetId: state.draft === content && state.draftTargetId === targetTaskId ? undefined : state.draftTargetId, outbox: [...state.outbox, { command }] }));
  }
  acknowledge(ids: Set<string>) { return this.change(state => ({ ...state, outbox: state.outbox.filter(entry => !ids.has(entry.command.commandId)) })); }
  reject(id: string) { return this.change(state => ({ ...state, outbox: state.outbox.map(entry => entry.command.commandId === id ? { ...entry, error: 'This input conflicts with an existing receipt. Your text is retained.' } : entry) })); }
  async flush() {
    let pending;
    do { pending = this.tail; await pending; } while (pending !== this.tail);
    if (this.writeFailure) throw this.writeFailure;
  }
}
