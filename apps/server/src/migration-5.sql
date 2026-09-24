CREATE TABLE knowledge_link (
  owner_revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id), ordinal INTEGER NOT NULL CHECK(ordinal >= 0),
  target_record_id TEXT NOT NULL REFERENCES knowledge_record(record_id), target_revision_id TEXT,
  role TEXT NOT NULL CHECK(role IN ('derived_from','supports','challenges','supersedes','qualifies','participant','choice','outcome','feedback','member','related')),
  span_start INTEGER, span_end INTEGER, span_quote TEXT,
  PRIMARY KEY(owner_revision_id,ordinal),
  FOREIGN KEY(target_record_id,target_revision_id) REFERENCES knowledge_revision(record_id,revision_id),
  CHECK(role NOT IN ('derived_from','supports','challenges','supersedes','choice','outcome','feedback') OR target_revision_id IS NOT NULL),
  CHECK((span_start IS NULL AND span_end IS NULL AND span_quote IS NULL) OR
    (span_start>=0 AND span_end>span_start AND span_quote IS NOT NULL AND target_revision_id IS NOT NULL))
) STRICT;
CREATE INDEX knowledge_reverse ON knowledge_link(target_record_id,target_revision_id,role);
CREATE TABLE knowledge_command (
  command_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, result TEXT NOT NULL CHECK(json_valid(result))
) STRICT;
CREATE TABLE source_identity (
  namespace TEXT NOT NULL, external_id TEXT NOT NULL, record_id TEXT NOT NULL UNIQUE REFERENCES knowledge_record(record_id),
  PRIMARY KEY(namespace,external_id)
) STRICT;
CREATE TABLE knowledge_change_record (
  change_sequence INTEGER NOT NULL REFERENCES memory_change(sequence), record_id TEXT NOT NULL, revision_id TEXT NOT NULL,
  PRIMARY KEY(change_sequence,record_id), FOREIGN KEY(record_id,revision_id) REFERENCES knowledge_revision(record_id,revision_id)
) STRICT;
CREATE TABLE knowledge_review (
  cause_sequence INTEGER NOT NULL REFERENCES memory_change(sequence), record_id TEXT NOT NULL REFERENCES knowledge_record(record_id),
  revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id), reason TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','complete','failed')), error TEXT,
  PRIMARY KEY(cause_sequence,record_id,reason)
) STRICT;
CREATE TABLE knowledge_delivery (
  task_id TEXT NOT NULL REFERENCES task(task_id), change_sequence INTEGER NOT NULL REFERENCES memory_change(sequence),
  state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','reviewed')), PRIMARY KEY(task_id,change_sequence)
) STRICT;
CREATE TABLE knowledge_experience (
  revision_id TEXT PRIMARY KEY REFERENCES knowledge_revision(revision_id), task_id TEXT NOT NULL REFERENCES task(task_id)
) STRICT;
CREATE TABLE knowledge_experience_attempt (
  revision_id TEXT NOT NULL REFERENCES knowledge_experience(revision_id), attempt_id TEXT NOT NULL REFERENCES operation_attempt(attempt_id),
  PRIMARY KEY(revision_id,attempt_id)
) STRICT;
CREATE TABLE managed_asset (
  hash TEXT PRIMARY KEY, bytes INTEGER NOT NULL CHECK(bytes>=0), path TEXT NOT NULL UNIQUE, verified_at TEXT NOT NULL
) STRICT;
CREATE TABLE knowledge_asset (
  revision_id TEXT PRIMARY KEY REFERENCES knowledge_revision(revision_id), hash TEXT NOT NULL REFERENCES managed_asset(hash)
) STRICT;
-- Existing owner sources retain their revision identity and source bytes.
INSERT INTO knowledge_change_record SELECT change_sequence,record_id,revision_id FROM knowledge_revision;
ALTER TABLE interpretation_consequence ADD COLUMN knowledge_record_id TEXT REFERENCES knowledge_record(record_id);
