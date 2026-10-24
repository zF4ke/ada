ALTER TABLE knowledge_query_vector ADD COLUMN retry_at TEXT;
ALTER TABLE knowledge_query_vector ADD COLUMN retryable INTEGER NOT NULL DEFAULT 1 CHECK(retryable IN (0,1));
CREATE TABLE knowledge_query_segment (
  generation TEXT NOT NULL REFERENCES embedding_generation(generation), input_hash TEXT NOT NULL,
  ordinal INTEGER NOT NULL, segment_hash TEXT NOT NULL, vectors TEXT NOT NULL CHECK(json_valid(vectors)),
  attempt_ids TEXT NOT NULL CHECK(json_valid(attempt_ids)), PRIMARY KEY(generation,input_hash,ordinal)
) STRICT;
CREATE TABLE recall_receipt (
  sequence INTEGER PRIMARY KEY, receipt_id TEXT NOT NULL UNIQUE, command_id TEXT, task_id TEXT,
  value TEXT NOT NULL CHECK(json_valid(value)), created_at TEXT NOT NULL
) STRICT;
CREATE INDEX recall_command ON recall_receipt(command_id,sequence);
CREATE INDEX recall_task ON recall_receipt(task_id,sequence);
CREATE TABLE recall_dependency (
  receipt_id TEXT NOT NULL REFERENCES recall_receipt(receipt_id) ON DELETE CASCADE,
  record_id TEXT NOT NULL, revision_id TEXT NOT NULL, PRIMARY KEY(receipt_id,record_id,revision_id)
) STRICT;
CREATE INDEX recall_reverse ON recall_dependency(record_id,receipt_id);
CREATE TABLE recall_topic_brief (
  brief_id TEXT PRIMARY KEY, topic TEXT NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), created_at TEXT NOT NULL
) STRICT;
CREATE TABLE recall_brief_dependency (
  brief_id TEXT NOT NULL REFERENCES recall_topic_brief(brief_id) ON DELETE CASCADE,
  record_id TEXT NOT NULL, revision_id TEXT NOT NULL, PRIMARY KEY(brief_id,record_id,revision_id)
) STRICT;
CREATE INDEX recall_brief_reverse ON recall_brief_dependency(record_id,brief_id);
