CREATE TABLE source_import (
  import_id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES task(task_id),
  namespace TEXT NOT NULL, source_path TEXT NOT NULL, format TEXT NOT NULL CHECK(format IN ('text','jsonl')),
  asset_hash TEXT NOT NULL REFERENCES managed_asset(hash), total_bytes INTEGER NOT NULL CHECK(total_bytes>=0),
  next_offset INTEGER NOT NULL DEFAULT 0, next_ordinal INTEGER NOT NULL DEFAULT 0,
  complete INTEGER NOT NULL DEFAULT 0 CHECK(complete IN (0,1)), created_at TEXT NOT NULL,
  UNIQUE(task_id,namespace,source_path,format,asset_hash)
) STRICT;
CREATE TABLE source_import_item (
  import_id TEXT NOT NULL REFERENCES source_import(import_id), ordinal INTEGER NOT NULL,
  start_offset INTEGER NOT NULL, end_offset INTEGER NOT NULL, external_id TEXT NOT NULL,
  record_id TEXT NOT NULL, revision_id TEXT NOT NULL,
  PRIMARY KEY(import_id,ordinal), UNIQUE(import_id,external_id),
  FOREIGN KEY(record_id,revision_id) REFERENCES knowledge_revision(record_id,revision_id)
) STRICT;
CREATE TABLE source_import_attempt (
  attempt_id TEXT PRIMARY KEY REFERENCES operation_attempt(attempt_id),
  import_id TEXT NOT NULL REFERENCES source_import(import_id), start_sequence INTEGER NOT NULL
) STRICT;
