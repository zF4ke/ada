-- Work state is committed on the same SQLite connection as conversation and knowledge.
CREATE TABLE task (
  task_id TEXT PRIMARY KEY, parent_task_id TEXT REFERENCES task(task_id),
  source_command_id TEXT REFERENCES input_command(command_id), goal TEXT NOT NULL, model TEXT NOT NULL,
  intent TEXT NOT NULL CHECK(intent IN ('run','pause','stop')),
  status TEXT NOT NULL CHECK(status IN ('ready','running','waiting','recovering','completed','failed','stopped')),
  revision INTEGER NOT NULL CHECK(revision > 0),
  continuation TEXT NOT NULL DEFAULT 'null' CHECK(json_valid(continuation)),
  worker_generation TEXT, wait_reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK(parent_task_id IS NULL OR parent_task_id <> task_id)
) STRICT;
CREATE TABLE task_dependency (
  task_id TEXT NOT NULL REFERENCES task(task_id), prerequisite_id TEXT NOT NULL REFERENCES task(task_id),
  PRIMARY KEY(task_id,prerequisite_id), CHECK(task_id <> prerequisite_id)
) STRICT;
CREATE TABLE task_command (
  command_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, receipt TEXT NOT NULL CHECK(json_valid(receipt))
) STRICT;
CREATE TABLE task_transition (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE,
  task_id TEXT NOT NULL REFERENCES task(task_id), revision INTEGER NOT NULL,
  kind TEXT NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), committed_at TEXT NOT NULL,
  UNIQUE(task_id,revision)
) STRICT;
CREATE TABLE control_hold (
  command_id TEXT NOT NULL REFERENCES input_command(command_id), task_id TEXT NOT NULL REFERENCES task(task_id),
  PRIMARY KEY(command_id,task_id)
) STRICT;
CREATE TABLE operation (
  operation_id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES task(task_id), task_revision INTEGER NOT NULL,
  worker_generation TEXT NOT NULL, effect_key TEXT NOT NULL, adapter TEXT NOT NULL,
  request TEXT NOT NULL CHECK(json_valid(request)), fingerprint TEXT NOT NULL,
  UNIQUE(task_id,effect_key)
) STRICT;
CREATE TABLE operation_attempt (
  attempt_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES operation(operation_id),
  attempt_number INTEGER NOT NULL CHECK(attempt_number > 0),
  outcome TEXT NOT NULL CHECK(outcome IN ('pending','succeeded','failed','cancelled','uncertain')),
  admitted_at TEXT NOT NULL, sent_at TEXT, ended_at TEXT, retry_at TEXT,
  released INTEGER NOT NULL DEFAULT 0 CHECK(released IN (0,1)),
  result TEXT NOT NULL DEFAULT 'null' CHECK(json_valid(result)),
  UNIQUE(operation_id,attempt_number)
) STRICT;
CREATE TABLE operation_observation (
  observation_id TEXT PRIMARY KEY, attempt_id TEXT NOT NULL REFERENCES operation_attempt(attempt_id),
  fingerprint TEXT NOT NULL, value TEXT NOT NULL CHECK(json_valid(value)), observed_at TEXT NOT NULL
) STRICT;
CREATE TABLE resource_claim (
  resource_id TEXT NOT NULL, attempt_id TEXT NOT NULL REFERENCES operation_attempt(attempt_id),
  mode TEXT NOT NULL CHECK(mode IN ('read','write')),
  state TEXT NOT NULL CHECK(state IN ('owned','reconciling')),
  PRIMARY KEY(resource_id,attempt_id)
) STRICT;
CREATE TABLE pending_delivery (
  delivery_id TEXT PRIMARY KEY, event_sequence INTEGER NOT NULL REFERENCES task_transition(sequence),
  destination TEXT NOT NULL, acknowledged INTEGER NOT NULL DEFAULT 0 CHECK(acknowledged IN (0,1)),
  UNIQUE(event_sequence,destination)
) STRICT;
CREATE INDEX task_eligible ON task(intent,status,worker_generation);
CREATE INDEX operation_task ON operation(task_id,task_revision);
CREATE INDEX attempt_unfinished ON operation_attempt(outcome,released);

-- Preserve existing input sequence numbers while adding task projections to the same replay stream.
ALTER TABLE client_event RENAME TO previous_client_event;
CREATE TABLE client_event (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE,
  conversation_id TEXT NOT NULL REFERENCES conversation(conversation_id),
  command_id TEXT UNIQUE REFERENCES input_command(command_id),
  task_event_sequence INTEGER UNIQUE REFERENCES task_transition(sequence),
  kind TEXT NOT NULL CHECK(kind IN ('input.accepted','task.changed')), committed_at TEXT NOT NULL,
  CHECK((kind='input.accepted' AND command_id IS NOT NULL AND task_event_sequence IS NULL) OR
        (kind='task.changed' AND command_id IS NULL AND task_event_sequence IS NOT NULL))
) STRICT;
INSERT INTO client_event(sequence,event_id,conversation_id,command_id,kind,committed_at)
  SELECT sequence,event_id,conversation_id,command_id,kind,committed_at FROM previous_client_event;
DROP TABLE previous_client_event;
