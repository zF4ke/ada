CREATE TABLE memory_review_policy (
  id INTEGER PRIMARY KEY CHECK(id=1),
  settings TEXT NOT NULL CHECK(json_valid(settings)),
  last_started_at TEXT,
  next_revisit_at TEXT NOT NULL
) STRICT;
INSERT INTO memory_review_policy VALUES(1,
  '{"minimumIntervalSeconds":120,"idleSeconds":30,"revisitIntervalSeconds":86400,"maxTriggers":8,"maxModelCalls":16}',
  NULL,'1970-01-02T00:00:00.000Z');
CREATE TABLE memory_review_visit (
  record_id TEXT PRIMARY KEY REFERENCES knowledge_record(record_id),
  revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id),
  last_queued_at TEXT NOT NULL
) STRICT;
CREATE INDEX input_command_pending ON input_command(handling) WHERE handling IN ('pending','interpreting');
