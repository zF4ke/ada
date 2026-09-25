CREATE TABLE task_experience (
  task_id TEXT PRIMARY KEY REFERENCES task(task_id),
  record_id TEXT NOT NULL UNIQUE REFERENCES knowledge_record(record_id),
  observation_record_id TEXT NOT NULL REFERENCES knowledge_record(record_id),
  observation_revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id),
  task_revision INTEGER NOT NULL
) STRICT;
