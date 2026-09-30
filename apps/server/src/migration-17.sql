ALTER TABLE task ADD COLUMN purpose TEXT NOT NULL DEFAULT 'owner' CHECK(purpose IN ('owner','memory-review'));
CREATE TABLE memory_review_cursor (
  id INTEGER PRIMARY KEY CHECK(id=1),
  sequence INTEGER NOT NULL,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1))
) STRICT;
INSERT INTO memory_review_cursor SELECT 1,coalesce(max(sequence),0),1 FROM memory_change;
CREATE TABLE memory_review_job (
  job_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL UNIQUE REFERENCES task(task_id),
  trigger_sequence INTEGER NOT NULL,
  seeds TEXT NOT NULL CHECK(json_valid(seeds)),
  created_at TEXT NOT NULL,
  paused_revision INTEGER,
  budget_after_row INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX memory_review_jobs ON memory_review_job(trigger_sequence);
CREATE TABLE memory_review_pending (
  revision_id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  reason TEXT NOT NULL
) STRICT;
CREATE INDEX memory_review_pending_order ON memory_review_pending(sequence,revision_id);
CREATE INDEX memory_review_pending_record ON memory_review_pending(record_id);
CREATE INDEX memory_review_import_records ON source_import_item(record_id);
