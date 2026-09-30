CREATE TABLE knowledge_sync_tombstone (record_id TEXT PRIMARY KEY, deleted_at TEXT NOT NULL) STRICT;
CREATE TABLE knowledge_sync_erased_identity (namespace_hash TEXT NOT NULL, external_id_hash TEXT NOT NULL, PRIMARY KEY(namespace_hash,external_id_hash)) STRICT;
CREATE TABLE knowledge_sync_parent (revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id), parent_revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id), PRIMARY KEY(revision_id,parent_revision_id)) STRICT;
CREATE TABLE knowledge_sync_conflict (record_id TEXT NOT NULL REFERENCES knowledge_record(record_id), revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id), PRIMARY KEY(record_id,revision_id)) STRICT;
CREATE TABLE knowledge_sync_experience (revision_id TEXT PRIMARY KEY REFERENCES knowledge_revision(revision_id), context TEXT NOT NULL CHECK(json_valid(context))) STRICT;
CREATE VIEW knowledge_sync_uncertain AS WITH RECURSIVE uncertain(record_id) AS (
  SELECT record_id FROM knowledge_sync_conflict
  UNION SELECT r.record_id FROM knowledge_link l JOIN knowledge_revision r ON r.revision_id=l.owner_revision_id
    JOIN uncertain u ON u.record_id=l.target_record_id
) SELECT record_id FROM uncertain;
