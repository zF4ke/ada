import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import Ajv from 'ajv';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { TaskClaim } from '../../../../packages/protocol/src/work.ts';
import type { ToolkitManifest, ToolkitRelease, ToolkitState, ToolkitResponse } from '../../../../packages/protocol/src/toolkit.ts';
import type { KnowledgeStore } from '../knowledge/store.ts';
import type { WorkStore } from '../work/store.ts';
import { validateManifest, validateResponse, sameToolkitResponse } from './manifest.ts';

const conflict = (message: string): never => { throw new CommandError('conflict', message); };
const releases = 'SELECT release_id AS id,application_id AS application,version,task_id AS taskId,record_id AS recordId,revision_id AS revisionId,created_at AS createdAt FROM toolkit_release';
export class ToolkitStore {
  constructor(private readonly db: Database.Database, private readonly knowledge: KnowledgeStore, private readonly work: WorkStore) {}
  list(): ToolkitRelease[] {
    return (this.db.prepare(`${releases} ORDER BY created_at,id`).all() as ToolkitRelease[]).filter(release => this.knowledge.inspect(release.recordId, release.revisionId));
  }
  release(id: string) { return this.list().find(release => release.id === id); }
  state(application: string): ToolkitState | undefined {
    const row = this.db.prepare('SELECT application_id AS application,release_id AS releaseId,revision,state FROM toolkit_state WHERE application_id=?').get(application) as (Omit<ToolkitState, 'state'> & { state: string }) | undefined;
    if (!row || !this.release(row.releaseId)) return undefined;
    return { ...row, state: JSON.parse(row.state) };
  }
  events(application: string, after = 0) {
    if (!this.state(application)) return conflict('This application is unavailable.');
    if (!Number.isSafeInteger(after) || after < 0) throw new CommandError('invalid_input', 'Invalid event cursor.');
    const rows = this.db.prepare('SELECT sequence,revision,attempt_id AS attemptId,value,recorded_at AS recordedAt FROM toolkit_event WHERE application_id=? AND sequence>? ORDER BY sequence LIMIT 100')
      .all(application, after) as { sequence: number; revision: number; attemptId: string; value: string; recordedAt: string }[];
    return rows.map(row => ({ ...row, value: JSON.parse(row.value) as ToolkitResponse['events'][number] }));
  }
  register(claim: TaskClaim, attemptId: string, raw: ToolkitManifest, asset: { hash: string; bytes: number }, checks: { name: string; actual: ToolkitResponse }[]) {
    return this.db.transaction(() => {
      const attempt = this.work.attempt(attemptId);
      if (!attempt || attempt.adapter !== 'register_toolkit') return conflict('Unknown toolkit registration.');
      if (attempt.outcome === 'succeeded') return attempt;
      this.work.markSent(claim, attemptId);
      const manifest = validateManifest(raw);
      const requested = attempt.request as { expectedRevision?: number | null };
      const stored = this.db.prepare('SELECT revision,state FROM toolkit_state WHERE application_id=?').get(manifest.id) as { revision: number; state: string } | undefined;
      if ((stored?.revision ?? null) !== requested.expectedRevision) return conflict('Application state changed. Read its current revision before registering.');
      if (checks.length !== manifest.checks.length || checks.some((check, i) => check.name !== manifest.checks[i]!.name || !sameToolkitResponse(check.actual, manifest.checks[i]!.expected))) return conflict('Toolkit checks did not pass.');
      if (this.db.prepare('SELECT 1 FROM toolkit_release WHERE application_id=? AND version=?').get(manifest.id, manifest.version)) return conflict('This application version already exists. Use a new version.');
      if (stored && !new Ajv({ strict: false }).compile(manifest.stateSchema)(JSON.parse(stored.state))) return conflict('This version cannot read the current application state.');
      const source = this.knowledge.capture({ id: randomUUID(), causeId: attemptId, source: { kind: 'source', origin: 'observation',
        text: JSON.stringify({ taskId: claim.taskId, requirement: this.work.task(claim.taskId)!.goal, manifest, checks }), external: { namespace: `ada/toolkit/${claim.taskId}`, id: attemptId } } });
      const [record] = this.knowledge.commit({ id: randomUUID(), causeId: attemptId, changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
        content: { kind: 'asset', name: manifest.name, purpose: manifest.purpose, mediaType: 'application/vnd.ada.toolkit+json', ...asset }, links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }] }] });
      const id = randomUUID(), now = new Date().toISOString();
      this.db.prepare('INSERT INTO toolkit_release VALUES(?,?,?,?,?,?,?)').run(id, manifest.id, manifest.version, claim.taskId, record!.recordId, record!.revisionId, now);
      this.db.prepare(`INSERT INTO toolkit_state VALUES(?,?,1,?) ON CONFLICT(application_id) DO UPDATE SET release_id=excluded.release_id,revision=toolkit_state.revision+1`)
        .run(manifest.id, id, JSON.stringify(manifest.initialState));
      return this.work.observe({ id: randomUUID(), attemptId, outcome: 'succeeded', released: true, result: { release: this.release(id), state: this.state(manifest.id), checks: checks.map(check => check.name) } });
    })();
  }
  commit(claim: TaskClaim, attemptId: string, manifest: ToolkitManifest, expected: { releaseId: string; revision: number }, action: string, response: ToolkitResponse) {
    return this.db.transaction(() => {
      const attempt = this.work.attempt(attemptId);
      if (!attempt || attempt.adapter !== 'toolkit_action') return conflict('Unknown toolkit action.');
      if (attempt.outcome === 'succeeded') return attempt;
      this.work.markSent(claim, attemptId);
      const request = attempt.request as { application?: string; releaseId?: string; expectedRevision?: number; action?: string };
      if (request.application !== manifest.id || request.releaseId !== expected.releaseId || request.expectedRevision !== expected.revision || request.action !== action) return conflict('The toolkit result does not match its admitted action.');
      const current = this.state(manifest.id);
      if (!current || current.releaseId !== expected.releaseId || current.revision !== expected.revision) return conflict('Application state changed. Read it again before issuing another action.');
      validateResponse(manifest, action, response);
      const revision = current.revision + 1;
      this.db.prepare('UPDATE toolkit_state SET revision=?,state=? WHERE application_id=?').run(revision, JSON.stringify(response.state), manifest.id);
      const now = new Date().toISOString();
      for (const event of response.events) this.db.prepare('INSERT INTO toolkit_event(application_id,revision,attempt_id,value,recorded_at) VALUES(?,?,?,?,?)').run(manifest.id, revision, attemptId, JSON.stringify(event), now);
      return this.work.observe({ id: randomUUID(), attemptId, outcome: 'succeeded', released: true, result: { application: manifest.id, releaseId: current.releaseId, revision, result: response.result, events: response.events } });
    })();
  }
  restore(claim: TaskClaim, attemptId: string, manifest: ToolkitManifest) {
    return this.db.transaction(() => {
      const attempt = this.work.attempt(attemptId);
      if (!attempt || attempt.adapter !== 'restore_toolkit') return conflict('Unknown toolkit restoration.');
      if (attempt.outcome === 'succeeded') return attempt;
      this.work.markSent(claim, attemptId);
      const request = attempt.request as { application: string; releaseId: string; expectedRevision: number };
      const release = this.release(request.releaseId), current = this.state(request.application);
      if (!release || release.application !== request.application || manifest.id !== request.application || manifest.version !== release.version) return conflict('The release does not belong to this application.');
      if (!current || current.revision !== request.expectedRevision) return conflict('Application state changed. Read its current revision before restoring.');
      if (!new Ajv({ strict: false }).compile(manifest.stateSchema)(current.state)) return conflict('This version cannot read the current application state.');
      const revision = current.revision + 1;
      this.db.prepare('UPDATE toolkit_state SET release_id=?,revision=? WHERE application_id=?').run(release.id, revision, request.application);
      const event = { type: 'release-restored', value: { previousReleaseId: current.releaseId, releaseId: release.id, statePreserved: true } };
      this.db.prepare('INSERT INTO toolkit_event(application_id,revision,attempt_id,value,recorded_at) VALUES(?,?,?,?,?)').run(request.application, revision, attemptId, JSON.stringify(event), new Date().toISOString());
      return this.work.observe({ id: randomUUID(), attemptId, outcome: 'succeeded', released: true, result: { application: request.application, releaseId: release.id, revision, statePreserved: true } });
    })();
  }
}
export type ToolkitMethod = keyof ToolkitStore;
export type ToolkitRequest = { [K in ToolkitMethod]: { method: K; args: Parameters<ToolkitStore[K]> } }[ToolkitMethod];
export function executeToolkit(store: ToolkitStore, request: ToolkitRequest) { return Reflect.apply(store[request.method], store, request.args); }
