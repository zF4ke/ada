// Planning check only. Uses local Node SQLite to validate the SQL artifact.
// Runtime validation must repeat on the selected production binding.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const db = new DatabaseSync(':memory:');
db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
let checks = 1;
function rejects(sql) { assert.throws(() => db.exec(sql)); checks++; }
db.exec(`
 INSERT INTO payload VALUES ('p','text/plain','example',NULL,'h',7,NULL);
 INSERT INTO memory_change(change_id,cause_id,recorded_at) VALUES('m','c','2026-09-24T00:00:00Z');
 BEGIN;
 INSERT INTO knowledge_record VALUES ('s','source','r',NULL);
 INSERT INTO knowledge_revision(revision_id,record_id,revision_number,change_sequence,content_payload_id,origin_kind,status,recorded_at)
 VALUES ('r','s',1,1,'p','owner','current','2026-09-24T00:00:00Z');
 COMMIT;
 INSERT INTO conversation VALUES ('chat','2026-09-24T00:00:00Z');
 INSERT INTO input_command VALUES ('c','chat','r','fingerprint','2026-09-24T00:00:00Z','pending',NULL);
 INSERT INTO task(task_id,created_by_command_id,intent,status,revision,goal_payload_id,continuation_version,model_policy_json,created_at)
 VALUES('t','c','run','ready',1,'p',1,'{}','2026-09-24T00:00:00Z');
 INSERT INTO activation VALUES('a','t',1,1,'assembly-v1','p',NULL,'ready','2026-09-24T00:00:00Z');
 INSERT INTO operation VALUES ('op','t',1,'a','effect-1','adapter','v1','p','{}','prepared');
`);
checks++;
rejects("INSERT INTO input_command VALUES ('c','chat','r','different','2026-09-24T00:00:00Z','pending',NULL)");
rejects("INSERT INTO operation VALUES ('wrong','t',2,'a','effect-2','adapter','v1','p','{}','prepared')");
rejects("INSERT INTO operation VALUES ('duplicate','t',1,'a','effect-1','adapter','v1','p','{}','prepared')");
rejects("INSERT INTO knowledge_link VALUES ('bad','r','s',NULL,'supports',NULL)");
rejects("INSERT INTO knowledge_link VALUES ('bad','r','s','absent','supports',NULL)");
rejects("UPDATE task SET intent='surprise' WHERE task_id='t'");
rejects("INSERT INTO task_dependency VALUES ('t','t')");
rejects("INSERT INTO task_transition VALUES (NULL,'tr','t',1,3,'c','wrong','start',NULL,'2026-09-24T00:00:00Z')");
rejects("UPDATE payload SET deleted_at='now' WHERE payload_id='p'");
db.exec('BEGIN;');
db.exec("UPDATE task SET intent='stop',revision=2 WHERE task_id='t'");
db.exec("INSERT INTO task_transition VALUES (NULL,'tr','t',1,2,'c','stop','stop',NULL,'2026-09-24T00:00:00Z')");
db.exec('ROLLBACK;');
assert.equal(db.prepare("SELECT intent FROM task WHERE task_id='t'").get().intent, 'run');
assert.equal(db.prepare('SELECT count(*) AS n FROM task_transition').get().n, 0);
checks++;
db.exec('BEGIN;');
db.exec("INSERT INTO knowledge_record VALUES ('s2','source','r2',NULL)");
db.exec("INSERT INTO knowledge_revision(revision_id,record_id,revision_number,change_sequence,origin_kind,status,recorded_at) VALUES('r2','s2',1,1,'owner','current','2026-09-24T00:00:00Z')");
db.exec('COMMIT;');
db.exec('BEGIN;');
db.exec("UPDATE knowledge_record SET current_revision_id='r2' WHERE record_id='s'");
assert.throws(() => db.exec('COMMIT;'));
db.exec('ROLLBACK;');
checks++;
db.exec("UPDATE payload SET deleted_at='2026-09-24T00:00:00Z',inline_text=NULL,asset_path=NULL WHERE payload_id='p'");
assert.equal(db.prepare("SELECT inline_text FROM payload WHERE payload_id='p'").get().inline_text, null);
assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
checks++;
console.log(JSON.stringify({ checks, sqlite: db.prepare('SELECT sqlite_version() AS v').get().v, result: 'passed', limitation: 'Schema constraints only; no runtime, model, concurrency or recovery validation.' }));
db.close();
