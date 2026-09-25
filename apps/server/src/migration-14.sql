CREATE TABLE toolkit_release (
  release_id TEXT PRIMARY KEY, application_id TEXT NOT NULL, version TEXT NOT NULL,
  task_id TEXT NOT NULL REFERENCES task(task_id), record_id TEXT NOT NULL REFERENCES knowledge_record(record_id),
  revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id), created_at TEXT NOT NULL,
  UNIQUE(application_id,version)
) STRICT;
CREATE TABLE toolkit_state (
  application_id TEXT PRIMARY KEY, release_id TEXT NOT NULL REFERENCES toolkit_release(release_id),
  revision INTEGER NOT NULL CHECK(revision>0), state TEXT NOT NULL CHECK(json_valid(state))
) STRICT;
CREATE TABLE toolkit_event (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, application_id TEXT NOT NULL REFERENCES toolkit_state(application_id),
  revision INTEGER NOT NULL, attempt_id TEXT NOT NULL REFERENCES operation_attempt(attempt_id),
  value TEXT NOT NULL CHECK(json_valid(value)), recorded_at TEXT NOT NULL
) STRICT;
