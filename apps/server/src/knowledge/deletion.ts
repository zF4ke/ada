import type Database from 'better-sqlite3';
import { readContextJson, collectContextGarbage } from '../context-storage.ts';
import { createHash, randomUUID } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { WorkStore } from '../work/store.ts';

export type DeletionPlan = {
  roots: string[]; records: { recordId: string; revisionId: string }[];
  taskIds: string[]; inputIds: string[]; interpretationIds: string[]; assetHashes: string[];
  affectedReplyInputIds: string[];
  toolkitApplications: string[];
  scheduleIds?: string[];
  fingerprint: string;
};
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
function references(value: unknown, identities: Set<string>): boolean {
  if (typeof value === 'string') {
    if (identities.has(value)) return true;
    // Provider messages contain JSON as text. Inspect that structure, without
    // guessing dependencies from ordinary prose or matching text substrings.
    if (value.startsWith('{') || value.startsWith('[')) {
      try { return references(JSON.parse(value), identities); } catch { return false; }
    }
    return false;
  }
  if (Array.isArray(value)) return value.some(item => references(item, identities));
  return Boolean(value && typeof value === 'object' && Object.values(value).some(item => references(item, identities)));
}

/** Determines retained copies from explicit evidence and execution references. */
export class KnowledgeDeletion {
  constructor(private readonly db: Database.Database) {}
  receipt(id: string) {
    const row = this.db.prepare('SELECT plan,state,error FROM knowledge_deletion_job WHERE deletion_id=?').get(id) as { plan: string; state: 'files_pending' | 'complete'; error: string | null } | undefined;
    return row ? { plan: JSON.parse(row.plan) as DeletionPlan, state: row.state, error: row.error } : undefined;
  }
  plan(roots: string[]): DeletionPlan {
    if (!Array.isArray(roots) || !roots.length || roots.length > 100 || roots.some(id => !validId(id))) throw new CommandError('invalid_input', 'Choose existing knowledge records to delete.');
    return this.db.transaction(() => {
      const records = new Set([...new Set(roots)].sort()), tasks = new Set<string>(), inputs = new Set<string>(), interpretations = new Set<string>(), replies = new Set<string>(), schedules = new Set<string>();
      for (const id of records) if (!this.db.prepare('SELECT 1 FROM knowledge_record WHERE record_id=?').get(id)) throw new CommandError('invalid_input', 'A selected record no longer exists.');
      const allRecords = this.db.prepare('SELECT record_id AS recordId,current_revision_id AS revisionId FROM knowledge_record').all() as { recordId: string; revisionId: string }[];
      const revisions = this.db.prepare('SELECT record_id AS recordId,revision_id AS revisionId FROM knowledge_revision').all() as { recordId: string; revisionId: string }[];
      const links = this.db.prepare(`SELECT r.record_id AS owner,l.target_record_id AS target FROM knowledge_link l JOIN knowledge_revision r ON r.revision_id=l.owner_revision_id`).all() as { owner: string; target: string }[];
      const owners = this.db.prepare(`SELECT c.command_id AS id,r.record_id AS record FROM input_command c JOIN knowledge_revision r ON r.revision_id=c.source_revision_id`).all() as { id: string; record: string }[];
      const taskRows = this.db.prepare('SELECT task_id AS id,parent_task_id AS parent,source_command_id AS source,continuation FROM task').all() as { id: string; parent: string | null; source: string | null; continuation: string }[];
      const coordination = this.db.prepare(`SELECT task_id AS task,json_extract(request,'$.taskId') AS source FROM operation WHERE adapter='copy_task_artifact'
        UNION SELECT task_id,source_task_id FROM task_context_dependency`).all() as { task: string; source: string | null }[];
      const offers = this.db.prepare('SELECT task_id AS task,value FROM knowledge_offer UNION SELECT task_id,seeds FROM memory_review_job').all() as { task: string; value: string }[];
      const modelRequests = this.db.prepare("SELECT task_id AS task,request FROM operation WHERE adapter='model'").all() as { task: string; request: string }[];
      const attempts = this.db.prepare('SELECT attempt_id AS id,command_id AS input,request FROM interpretation_attempt').all() as { id: string; input: string; request: string }[];
      const consequences = this.db.prepare('SELECT attempt_id AS attempt,knowledge_record_id AS record,task_id AS task FROM interpretation_consequence').all() as { attempt: string; record: string | null; task: string | null }[];
      const scheduleSources = this.db.prepare(`SELECT s.schedule_id AS id,r.record_id AS record FROM schedule s
        JOIN input_command c ON c.command_id=s.source_command_id JOIN knowledge_revision r ON r.revision_id=c.source_revision_id
        UNION SELECT json_extract(c.value,'$.scheduleId'),r.record_id FROM interpretation_consequence c
        JOIN knowledge_revision r ON r.revision_id=c.source_revision_id WHERE json_extract(c.value,'$.kind')='schedule-control'`).all() as { id: string; record: string }[];
      const scheduledTasks = this.db.prepare('SELECT schedule_id AS schedule,task_id AS task FROM schedule_occurrence WHERE task_id IS NOT NULL').all() as { schedule: string; task: string }[];
      const scheduleRows = this.db.prepare('SELECT schedule_id AS id,revision,spec,status FROM schedule').all() as { id: string; revision: number; spec: string; status: string }[];
      const experiences = this.db.prepare('SELECT task_id AS task,record_id AS record,observation_record_id AS observation FROM task_experience').all() as { task: string; record: string; observation: string }[];
      const observations = this.db.prepare('SELECT namespace,record_id AS record FROM source_identity WHERE namespace LIKE ?').all('ada/%') as { namespace: string; record: string }[];
      const assetRows = this.db.prepare(`SELECT a.hash,r.record_id AS record FROM knowledge_asset a JOIN knowledge_revision r USING(revision_id)
        UNION SELECT json_extract(a.value,'$.hash'),r.record_id FROM knowledge_revision r,json_each(r.attributes_json,'$.attachments') a`).all() as { hash: string; record: string }[];
      const imports = this.db.prepare('SELECT i.task_id AS task,i.asset_hash AS hash,x.record_id AS record FROM source_import i JOIN source_import_item x USING(import_id)').all() as { task: string; hash: string; record: string }[];
      const applications = new Set<string>();
      const releases = this.db.prepare('SELECT application_id AS application,task_id AS task,record_id AS record FROM toolkit_release').all() as { application: string; task: string; record: string }[];
      const toolkitOperations = this.db.prepare("SELECT task_id AS task,json_extract(request,'$.application') AS application FROM operation WHERE adapter IN ('toolkit_action','toolkit_state','restore_toolkit')").all() as { task: string; application: string | null }[];
      let changed = true;
      while (changed) {
        const before = records.size + tasks.size + inputs.size + interpretations.size + replies.size + applications.size + schedules.size;
        for (const row of releases) {
          if (records.has(row.record) || tasks.has(row.task)) applications.add(row.application);
          if (applications.has(row.application)) { records.add(row.record); tasks.add(row.task); }
        }
        for (const row of toolkitOperations) if (row.application) {
          if (tasks.has(row.task)) applications.add(row.application);
          if (applications.has(row.application)) tasks.add(row.task);
        }
        for (const link of links) if (records.has(link.target)) records.add(link.owner);
        for (const owner of owners) if (records.has(owner.record)) inputs.add(owner.id);
        for (const source of scheduleSources) if (records.has(source.record)) schedules.add(source.id);
        for (const occurrence of scheduledTasks) if (schedules.has(occurrence.schedule)) tasks.add(occurrence.task);
        for (const row of imports) if (records.has(row.record)) tasks.add(row.task);
        const identities = new Set([...records, ...inputs, ...replies, ...tasks, ...revisions.filter(row => records.has(row.recordId)).map(row => row.revisionId)]);
        for (const row of taskRows) if (row.source && inputs.has(row.source) || row.parent && tasks.has(row.parent) || references(row.continuation, identities)) tasks.add(row.id);
        for (const row of coordination) if (row.source && tasks.has(row.source)) tasks.add(row.task);
        for (const row of offers) if (references(readContextJson(this.db, row.value), identities)) tasks.add(row.task);
        for (const row of modelRequests) if (references(readContextJson(this.db, row.request), identities)) tasks.add(row.task);
        for (const row of attempts) if (inputs.has(row.input) || references(readContextJson(this.db, row.request), identities)) { interpretations.add(row.id); replies.add(row.input); }
        for (const row of consequences) if (interpretations.has(row.attempt)) { if (row.record) records.add(row.record); if (row.task) tasks.add(row.task); }
        for (const row of experiences) if (tasks.has(row.task)) { records.add(row.record); records.add(row.observation); }
        for (const row of observations) for (const task of tasks) if (['browser', 'screen', 'shared-screen', 'image-import', 'asset-import', 'toolkit'].some(kind => row.namespace === `ada/${kind}/${task}`)) records.add(row.record);
        const hashes = new Set(assetRows.filter(row => records.has(row.record)).map(row => row.hash));
        for (const row of assetRows) if (hashes.has(row.hash)) records.add(row.record);
        changed = records.size + tasks.size + inputs.size + interpretations.size + replies.size + applications.size + schedules.size !== before;
      }
      const assetHashes = new Set(assetRows.filter(row => records.has(row.record)).map(row => row.hash));
      for (const row of imports) if (records.has(row.record)) assetHashes.add(row.hash);
      const value = { roots: [...new Set(roots)].sort(), records: allRecords.filter(row => records.has(row.recordId)).sort((a, b) => a.recordId.localeCompare(b.recordId)),
        taskIds: [...tasks].sort(), inputIds: [...inputs].sort(), affectedReplyInputIds: [...replies].sort(), interpretationIds: [...interpretations].sort(), assetHashes: [...assetHashes].sort(), toolkitApplications: [...applications].sort(), scheduleIds: [...schedules].sort() };
      const through = this.db.prepare('SELECT coalesce(max(sequence),0) AS sequence FROM client_event').get();
      const toolkit = this.db.prepare('SELECT application_id AS application,release_id,revision FROM toolkit_state ORDER BY application_id').all() as { application: string; release_id: string; revision: number }[];
      return { ...value, fingerprint: createHash('sha256').update(JSON.stringify({ value, through, toolkit: toolkit.filter(row => applications.has(row.application)), tasks: taskRows.filter(row => tasks.has(row.id)), attempts: attempts.filter(row => interpretations.has(row.id)), schedules: scheduleRows.filter(row => schedules.has(row.id)) })).digest('hex') };
    })();
  }
  /** Called only after inference and workers have stopped. File removal follows the durable receipt. */
  erase(id: string, roots: string[], expectedFingerprint: string, work: WorkStore): DeletionPlan {
    if (!validId(id)) throw new CommandError('invalid_input', 'Invalid deletion identity.');
    this.db.pragma('secure_delete = ON');
    return this.db.transaction(() => {
      const previous = this.db.prepare('SELECT fingerprint,plan FROM knowledge_deletion_job WHERE deletion_id=?').get(id) as { fingerprint: string; plan: string } | undefined;
      if (previous) {
        if (previous.fingerprint !== expectedFingerprint) throw new CommandError('conflict', 'That deletion identity has different content.');
        return JSON.parse(previous.plan) as DeletionPlan;
      }
      if (this.db.prepare('SELECT 1 FROM task WHERE worker_generation IS NOT NULL LIMIT 1').get() ||
          this.db.prepare("SELECT 1 FROM operation_attempt WHERE released=0 OR outcome='pending' LIMIT 1").get() ||
          this.db.prepare("SELECT 1 FROM model_attempt WHERE json_extract(value,'$.status')='running' LIMIT 1").get()) throw new CommandError('conflict', 'Stop active workers before deleting retained content.');
      const plan = this.plan(roots);
      if (plan.fingerprint !== expectedFingerprint) throw new CommandError('conflict', 'Deletion scope changed. Review the current affected records.');
      const now = new Date().toISOString();
      this.db.prepare("INSERT INTO knowledge_deletion_job VALUES(?,?,?,'files_pending',?,NULL)").run(id, expectedFingerprint, JSON.stringify(plan), now);
      this.db.exec(`CREATE TEMP TABLE IF NOT EXISTS erase_records(record_id TEXT PRIMARY KEY); DELETE FROM erase_records;
        CREATE TEMP TABLE IF NOT EXISTS erase_tasks(task_id TEXT PRIMARY KEY); DELETE FROM erase_tasks;
        CREATE TEMP TABLE IF NOT EXISTS erase_inputs(command_id TEXT PRIMARY KEY); DELETE FROM erase_inputs;
        CREATE TEMP TABLE IF NOT EXISTS erase_interpretations(attempt_id TEXT PRIMARY KEY); DELETE FROM erase_interpretations;`);
      for (const row of plan.records) this.db.prepare('INSERT INTO erase_records VALUES(?)').run(row.recordId);
      for (const task of plan.taskIds) this.db.prepare('INSERT INTO erase_tasks VALUES(?)').run(task);
      for (const input of new Set([...plan.inputIds, ...plan.affectedReplyInputIds])) this.db.prepare('INSERT INTO erase_inputs VALUES(?)').run(input);
      for (const attempt of plan.interpretationIds) this.db.prepare('INSERT INTO erase_interpretations VALUES(?)').run(attempt);
      const records = 'SELECT record_id FROM erase_records', tasks = 'SELECT task_id FROM erase_tasks', inputs = 'SELECT command_id FROM erase_inputs', interpretations = 'SELECT attempt_id FROM erase_interpretations';
      const revisions = `SELECT revision_id FROM knowledge_revision WHERE record_id IN (${records})`;
      this.db.prepare(`DELETE FROM memory_insight WHERE task_id IN (${tasks}) OR insight_id IN
        (SELECT insight_id FROM memory_insight_reference WHERE record_id IN (${records}))`).run();
      this.db.prepare(`UPDATE memory_review_job SET seeds='[]' WHERE task_id IN (${tasks})`).run();
      this.db.prepare(`DELETE FROM memory_review_pending WHERE record_id IN (${records})`).run();
      for (const application of plan.toolkitApplications) {
        this.db.prepare('DELETE FROM toolkit_event WHERE application_id=?').run(application);
        this.db.prepare('DELETE FROM toolkit_state WHERE application_id=?').run(application);
      }
      for (const taskId of plan.taskIds) {
        const task = work.task(taskId)!;
        work.apply({ commandId: randomUUID(), taskId, kind: 'stop', revision: task.revision });
      }
      this.db.prepare(`INSERT OR IGNORE INTO erased_task SELECT task_id FROM erase_tasks`).run();
      this.db.prepare(`INSERT OR IGNORE INTO erased_model_attempt SELECT a.attempt_id FROM operation_attempt a JOIN operation o USING(operation_id) WHERE o.task_id IN (${tasks})`).run();
      this.db.prepare(`INSERT OR IGNORE INTO erased_model_attempt SELECT attempt_id FROM erase_interpretations`).run();
      for (const row of this.db.prepare(`SELECT namespace,external_id AS externalId,record_id AS recordId FROM source_identity WHERE record_id IN (${records})`).all() as { namespace: string; externalId: string; recordId: string }[]) {
        this.db.prepare('INSERT OR IGNORE INTO erased_source_identity VALUES(?,?,?)').run(createHash('sha256').update(row.namespace).digest('hex'), createHash('sha256').update(row.externalId).digest('hex'), row.recordId);
      }
      this.db.prepare(`DELETE FROM source_identity WHERE record_id IN (${records})`).run();
      this.db.prepare(`INSERT OR IGNORE INTO knowledge_erasure SELECT record_id,?,? FROM erase_records`).run(id, now);
      this.db.prepare(`UPDATE knowledge_record SET deleted_at=? WHERE record_id IN (${records})`).run(now);
      this.db.prepare(`UPDATE payload SET inline_text=NULL,asset_path=NULL,deleted_at=?,content_hash='',byte_length=0 WHERE payload_id IN (SELECT content_payload_id FROM knowledge_revision WHERE record_id IN (${records}))`).run(now);
      this.db.prepare(`UPDATE knowledge_revision SET status='deleted',attributes_json='{}' WHERE record_id IN (${records})`).run();
      this.db.prepare(`UPDATE knowledge_link SET span_start=NULL,span_end=NULL,span_quote=NULL WHERE owner_revision_id IN (${revisions}) OR target_record_id IN (${records})`).run();
      this.db.prepare(`DELETE FROM knowledge_search_record WHERE record_id IN (${records})`).run();
      this.db.prepare(`DELETE FROM knowledge_vector WHERE revision_id IN (${revisions})`).run();
      this.db.prepare(`DELETE FROM knowledge_segment WHERE revision_id IN (${revisions})`).run();
      this.db.prepare(`DELETE FROM knowledge_segment_projection WHERE revision_id IN (${revisions})`).run();
      this.db.prepare(`DELETE FROM knowledge_asset WHERE revision_id IN (${revisions})`).run();
      this.db.prepare(`DELETE FROM knowledge_sync_experience WHERE revision_id IN (${revisions}) OR json_extract(context,'$.taskId') IN (${tasks})`).run();
      this.db.prepare(`DELETE FROM knowledge_sync_conflict WHERE record_id IN (${records})`).run();
      this.db.prepare(`UPDATE source_import SET namespace='deleted:'||import_id,source_path='',complete=1 WHERE asset_hash IN (SELECT value FROM json_each(?))`).run(JSON.stringify(plan.assetHashes));
      this.db.prepare(`UPDATE source_import_item SET external_id='deleted:'||ordinal WHERE record_id IN (${records})`).run();
      this.db.prepare(`UPDATE knowledge_embedding_batch SET state='obsolete',error=NULL,ended_at=? WHERE EXISTS (SELECT 1 FROM json_each(items) WHERE json_extract(value,'$.revisionId') IN (${revisions}))`).run(now);
      this.db.prepare('DELETE FROM knowledge_query_vector').run();
      this.db.prepare('DELETE FROM knowledge_query_segment').run();
      this.db.prepare(`DELETE FROM recall_receipt WHERE receipt_id IN (SELECT receipt_id FROM recall_dependency WHERE record_id IN (${records})) OR command_id IN (${inputs}) OR task_id IN (${tasks})`).run();
      this.db.prepare(`DELETE FROM recall_topic_brief WHERE brief_id IN (SELECT brief_id FROM recall_brief_dependency WHERE record_id IN (${records}))`).run();
      this.db.prepare(`UPDATE knowledge_review SET state='complete',error=NULL WHERE record_id IN (${records})`).run();
      this.db.prepare(`UPDATE knowledge_review_decision SET rationale='' WHERE record_id IN (${records})`).run();
      this.db.prepare(`UPDATE knowledge_offer SET value='{"erased":true}' WHERE task_id IN (${tasks})`).run();
      this.db.prepare(`DELETE FROM active_knowledge WHERE task_id IN (${tasks})`).run();
      this.db.prepare(`UPDATE activation_selection SET purpose='' WHERE activation_id IN (SELECT activation_id FROM knowledge_activation WHERE task_id IN (${tasks}))`).run();
      this.db.prepare(`UPDATE knowledge_activation SET decision=json_object('offerId',offer_id,'selections',json('[]'),'exclusions',json('[]'),'reviews',json('[]'),'gaps',json('[]')) WHERE task_id IN (${tasks})`).run();
      this.db.prepare(`UPDATE task_memory_review SET reason='' WHERE activation_id IN (SELECT activation_id FROM knowledge_activation WHERE task_id IN (${tasks}))`).run();
      this.db.prepare(`UPDATE task SET goal='Deleted context',continuation='null',wait_reason='Source deleted.' WHERE task_id IN (${tasks})`).run();
      this.db.prepare(`UPDATE task_transition SET value=json_set(value,'$.goal','Deleted context','$.continuation',json('null'),'$.waitReason','Source deleted.') WHERE task_id IN (${tasks})`).run();
      for (const receipt of this.db.prepare('SELECT command_id AS id,receipt FROM task_command').all() as { id: string; receipt: string }[]) {
        const rows = JSON.parse(receipt.receipt) as { id: string }[];
        if (rows.some(row => plan.taskIds.includes(row.id))) this.db.prepare('UPDATE task_command SET receipt=? WHERE command_id=?').run(JSON.stringify(rows.map(row => plan.taskIds.includes(row.id) ? { ...row, goal: 'Deleted context', continuation: null, waitReason: 'Source deleted.' } : row)), receipt.id);
      }
      this.db.prepare(`UPDATE operation SET request='{}' WHERE task_id IN (${tasks})`).run();
      this.db.prepare(`UPDATE operation_attempt SET result='{"erased":true}' WHERE operation_id IN (SELECT operation_id FROM operation WHERE task_id IN (${tasks}))`).run();
      this.db.prepare(`UPDATE operation_observation SET value=json_set(value,'$.result',json('{"erased":true}')) WHERE attempt_id IN (SELECT a.attempt_id FROM operation_attempt a JOIN operation o USING(operation_id) WHERE o.task_id IN (${tasks}))`).run();
      this.db.prepare(`UPDATE model_attempt SET value=json_remove(json_set(value,'$.text','','$.error','Content deleted.'),'$.tools','$.continuation','$.failure','$.thinking') WHERE attempt_id IN (SELECT attempt_id FROM erased_model_attempt)`).run();
      this.db.prepare(`UPDATE interpretation_attempt SET status='failed',request='{}',proposal=NULL,error='Context deleted.' WHERE attempt_id IN (${interpretations})`).run();
      this.db.prepare(`DELETE FROM interpretation_consequence WHERE attempt_id IN (${interpretations})`).run();
      this.db.prepare(`UPDATE input_handling SET status='failed',revision=revision+1,value=json_object('commandId',command_id,'revision',revision+1,'status','failed','consequences',json('[]'),'taskIds',json('[]'),'error','Context deleted.') WHERE command_id IN (${inputs})`).run();
      this.db.prepare(`UPDATE client_event SET value=json_remove(json_set(value,'$.consequences',json('[]'),'$.taskIds',json('[]'),'$.error','Context deleted.'),'$.knowledgeIds') WHERE kind='input.handled' AND command_id IN (${inputs})`).run();
      for (const input of plan.inputIds) {
        this.db.prepare("UPDATE input_handling SET value=json_set(value,'$.deleted',json('true')) WHERE command_id=?").run(input);
        this.db.prepare("UPDATE client_event SET value=json_set(value,'$.deleted',json('true')) WHERE kind='input.handled' AND command_id=?").run(input);
      }
      this.db.prepare(`INSERT INTO client_event(event_id,conversation_id,command_id,kind,value,committed_at)
        SELECT lower(hex(randomblob(16))),'main',command_id,'input.handled',value,? FROM input_handling WHERE command_id IN (${inputs})`).run(now);
      const sequence = Number(this.db.prepare('INSERT INTO memory_change(change_id,cause_id,recorded_at) VALUES(?,?,?)').run(id, id, now).lastInsertRowid);
      for (const record of plan.records) this.db.prepare('INSERT INTO knowledge_change_record VALUES(?,?,?)').run(sequence, record.recordId, record.revisionId);
      this.db.prepare('INSERT OR IGNORE INTO knowledge_delivery SELECT task_id,?,\'pending\' FROM task').run(sequence);
      this.db.prepare(`DELETE FROM context_reference WHERE kind='task-context' AND owner IN (${tasks})`).run();
      collectContextGarbage(this.db);
      return plan;
    })();
  }
  pendingFiles() {
    return (this.db.prepare("SELECT deletion_id AS id,plan FROM knowledge_deletion_job WHERE state='files_pending' ORDER BY rowid").all() as { id: string; plan: string }[])
      .map(row => ({ id: row.id, plan: JSON.parse(row.plan) as DeletionPlan }));
  }
  finishFiles(id: string, error: string | null) {
    this.db.prepare("UPDATE knowledge_deletion_job SET state=?,error=? WHERE deletion_id=?").run(error ? 'files_pending' : 'complete', error, id);
    if (!error) {
      const checkpoint = this.db.pragma('wal_checkpoint(TRUNCATE)') as { busy: number }[];
      if (checkpoint[0]?.busy) {
        this.db.prepare("UPDATE knowledge_deletion_job SET state='files_pending',error='A database reader still holds older pages. Retry local cleanup.' WHERE deletion_id=?").run(id);
        return false;
      }
    }
    return !error;
  }
}
