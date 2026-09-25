CREATE TABLE knowledge_deletion_job (
  deletion_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, plan TEXT NOT NULL CHECK(json_valid(plan)),
  state TEXT NOT NULL CHECK(state IN ('files_pending','complete')), created_at TEXT NOT NULL, error TEXT
) STRICT;
CREATE TABLE knowledge_erasure (
  record_id TEXT PRIMARY KEY REFERENCES knowledge_record(record_id),
  deletion_id TEXT NOT NULL REFERENCES knowledge_deletion_job(deletion_id), deleted_at TEXT NOT NULL
) STRICT;
CREATE TABLE erased_source_identity (
  namespace_hash TEXT NOT NULL, external_id_hash TEXT NOT NULL, record_id TEXT NOT NULL REFERENCES knowledge_record(record_id),
  PRIMARY KEY(namespace_hash,external_id_hash)
) STRICT;
CREATE TABLE erased_model_attempt (attempt_id TEXT PRIMARY KEY) STRICT;
CREATE TABLE erased_task (task_id TEXT PRIMARY KEY REFERENCES task(task_id)) STRICT;
INSERT INTO knowledge_fts(knowledge_fts,rank) VALUES('secure-delete',1);
