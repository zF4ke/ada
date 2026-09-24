-- Existing captures remain historical. Only newly accepted input is queued for interpretation.
CREATE TABLE input_handling (
  command_id TEXT PRIMARY KEY REFERENCES input_command(command_id),
  revision INTEGER NOT NULL DEFAULT 1 CHECK(revision > 0),
  status TEXT NOT NULL CHECK(status IN ('pending','interpreting','handled','needs_input','failed')),
  explicit_task_id TEXT REFERENCES task(task_id),
  attempt_id TEXT, value TEXT NOT NULL CHECK(json_valid(value))
) STRICT;
CREATE TABLE interpretation_attempt (
  attempt_id TEXT PRIMARY KEY, command_id TEXT NOT NULL REFERENCES input_handling(command_id),
  request TEXT NOT NULL CHECK(json_valid(request)),
  status TEXT NOT NULL CHECK(status IN ('prepared','continued','committed','failed')),
  error TEXT, proposal TEXT CHECK(proposal IS NULL OR json_valid(proposal)), created_at TEXT NOT NULL
) STRICT;
CREATE TABLE interpretation_consequence (
  attempt_id TEXT NOT NULL REFERENCES interpretation_attempt(attempt_id),
  ordinal INTEGER NOT NULL CHECK(ordinal >= 0), source_revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id),
  span_start INTEGER NOT NULL CHECK(span_start >= 0), span_end INTEGER NOT NULL CHECK(span_end > span_start),
  value TEXT NOT NULL CHECK(json_valid(value)), task_id TEXT REFERENCES task(task_id),
  PRIMARY KEY(attempt_id,ordinal)
) STRICT;
ALTER TABLE client_event RENAME TO previous_client_event;
CREATE TABLE client_event (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE,
  conversation_id TEXT NOT NULL REFERENCES conversation(conversation_id),
  command_id TEXT REFERENCES input_command(command_id),
  task_event_sequence INTEGER UNIQUE REFERENCES task_transition(sequence),
  kind TEXT NOT NULL CHECK(kind IN ('input.accepted','task.changed','input.handled')),
  value TEXT CHECK(value IS NULL OR json_valid(value)), committed_at TEXT NOT NULL,
  CHECK((kind='input.accepted' AND command_id IS NOT NULL AND task_event_sequence IS NULL AND value IS NULL) OR
        (kind='task.changed' AND command_id IS NULL AND task_event_sequence IS NOT NULL AND value IS NULL) OR
        (kind='input.handled' AND command_id IS NOT NULL AND task_event_sequence IS NULL AND value IS NOT NULL))
) STRICT;
CREATE UNIQUE INDEX accepted_command ON client_event(command_id) WHERE kind='input.accepted';
INSERT INTO client_event(sequence,event_id,conversation_id,command_id,task_event_sequence,kind,committed_at)
  SELECT sequence,event_id,conversation_id,command_id,task_event_sequence,kind,committed_at FROM previous_client_event;
DROP TABLE previous_client_event;
