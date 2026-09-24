-- Executable schema proposal, not an application migration.
-- SQLite. Runtime must enable foreign keys on every connection.
PRAGMA foreign_keys = ON;

CREATE TABLE schema_version (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
) STRICT;

-- Content is separated from references so deletion can remove bytes while
-- retaining a content-free account of what a historical operation referenced.
CREATE TABLE payload (
  payload_id TEXT PRIMARY KEY,
  media_type TEXT NOT NULL,
  inline_text TEXT,
  asset_path TEXT,
  content_hash TEXT NOT NULL,
  byte_length INTEGER NOT NULL CHECK(byte_length >= 0),
  deleted_at TEXT,
  CHECK (deleted_at IS NOT NULL OR
         (inline_text IS NOT NULL AND asset_path IS NULL) OR
         (inline_text IS NULL AND asset_path IS NOT NULL)),
  CHECK (deleted_at IS NULL OR (inline_text IS NULL AND asset_path IS NULL))
) STRICT;

CREATE TABLE knowledge_record (
  record_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('source','statement','relationship','experience','asset','group')),
  current_revision_id TEXT NOT NULL,
  deleted_at TEXT,
  FOREIGN KEY (record_id, current_revision_id)
    REFERENCES knowledge_revision(record_id, revision_id) DEFERRABLE INITIALLY DEFERRED
) STRICT;

CREATE TABLE memory_change (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  change_id TEXT NOT NULL UNIQUE,
  cause_id TEXT NOT NULL,
  recorded_at TEXT NOT NULL
) STRICT;

CREATE TABLE knowledge_revision (
  revision_id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES knowledge_record(record_id),
  revision_number INTEGER NOT NULL CHECK(revision_number > 0),
  base_revision_id TEXT,
  change_sequence INTEGER NOT NULL REFERENCES memory_change(sequence),
  content_payload_id TEXT REFERENCES payload(payload_id),
  origin_kind TEXT NOT NULL CHECK(origin_kind IN ('owner','import','observation','inference')),
  status TEXT NOT NULL CHECK(status IN ('proposed','current','disputed','superseded','deleted')),
  valid_from TEXT,
  valid_until TEXT,
  recorded_at TEXT NOT NULL,
  attributes_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(attributes_json)),
  UNIQUE(record_id, revision_number),
  UNIQUE(record_id, revision_id),
  FOREIGN KEY(record_id, base_revision_id)
    REFERENCES knowledge_revision(record_id, revision_id) DEFERRABLE INITIALLY DEFERRED,
  CHECK(valid_until IS NULL OR valid_from IS NULL OR valid_until >= valid_from)
) STRICT;

-- Structured scope narrows eligibility; prose conditions remain interpretation.
CREATE TABLE knowledge_scope (
  revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id),
  scope_key TEXT NOT NULL,
  scope_value TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('include','exclude','condition')),
  PRIMARY KEY(revision_id, scope_key, scope_value, mode)
) STRICT;

CREATE TABLE knowledge_link (
  link_id TEXT PRIMARY KEY,
  owner_revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id),
  target_record_id TEXT NOT NULL REFERENCES knowledge_record(record_id),
  target_revision_id TEXT,
  role TEXT NOT NULL CHECK(role IN
    ('derived_from','supports','challenges','supersedes','qualifies','participant','selected','choice','outcome','feedback','member','related')),
  source_span_json TEXT CHECK(source_span_json IS NULL OR json_valid(source_span_json)),
  FOREIGN KEY(target_record_id, target_revision_id)
    REFERENCES knowledge_revision(record_id, revision_id),
  CHECK(role NOT IN ('derived_from','supports','challenges','supersedes','selected','choice','outcome','feedback') OR target_revision_id IS NOT NULL)
) STRICT;
CREATE INDEX knowledge_link_reverse ON knowledge_link(target_record_id, target_revision_id, role);
CREATE INDEX knowledge_revision_changes ON knowledge_revision(change_sequence, record_id);
CREATE INDEX knowledge_scope_lookup ON knowledge_scope(scope_key, scope_value, mode);

CREATE TABLE source_identity (
  origin TEXT NOT NULL,
  external_id TEXT NOT NULL,
  record_id TEXT NOT NULL UNIQUE REFERENCES knowledge_record(record_id),
  PRIMARY KEY(origin, external_id)
) STRICT;

CREATE TABLE conversation (
  conversation_id TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
) STRICT;

CREATE TABLE input_command (
  command_id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversation(conversation_id),
  source_revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id),
  fingerprint TEXT NOT NULL,
  received_at TEXT NOT NULL,
  handling TEXT NOT NULL CHECK(handling IN ('pending','interpreting','handled','needs_input','failed')),
  interpretation_revision_id TEXT REFERENCES knowledge_revision(revision_id)
) STRICT;

CREATE TABLE task (
  task_id TEXT PRIMARY KEY,
  parent_task_id TEXT REFERENCES task(task_id),
  created_by_command_id TEXT REFERENCES input_command(command_id),
  intent TEXT NOT NULL CHECK(intent IN ('run','pause','stop')),
  status TEXT NOT NULL CHECK(status IN ('ready','running','waiting','recovering','completed','failed','stopped')),
  revision INTEGER NOT NULL CHECK(revision > 0),
  goal_payload_id TEXT NOT NULL REFERENCES payload(payload_id),
  continuation_payload_id TEXT REFERENCES payload(payload_id),
  continuation_version INTEGER NOT NULL CHECK(continuation_version > 0),
  model_policy_json TEXT NOT NULL CHECK(json_valid(model_policy_json)),
  reviewed_memory_sequence INTEGER NOT NULL DEFAULT 0 CHECK(reviewed_memory_sequence >= 0),
  wait_reason TEXT,
  next_eligible_at TEXT,
  created_at TEXT NOT NULL,
  CHECK(parent_task_id IS NULL OR parent_task_id <> task_id)
) STRICT;

CREATE TABLE task_dependency (
  task_id TEXT NOT NULL REFERENCES task(task_id),
  prerequisite_id TEXT NOT NULL REFERENCES task(task_id),
  PRIMARY KEY(task_id, prerequisite_id),
  CHECK(task_id <> prerequisite_id)
) STRICT;

CREATE TABLE task_transition (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  transition_id TEXT NOT NULL UNIQUE,
  task_id TEXT NOT NULL REFERENCES task(task_id),
  from_revision INTEGER NOT NULL,
  to_revision INTEGER NOT NULL,
  cause_id TEXT NOT NULL,
  effect_key TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_id TEXT REFERENCES payload(payload_id),
  recorded_at TEXT NOT NULL,
  CHECK(to_revision = from_revision + 1),
  UNIQUE(task_id, to_revision),
  UNIQUE(cause_id, effect_key)
) STRICT;

CREATE TABLE control_hold (
  command_id TEXT NOT NULL REFERENCES input_command(command_id),
  task_id TEXT NOT NULL REFERENCES task(task_id),
  state TEXT NOT NULL CHECK(state IN ('pending','applied','released')),
  PRIMARY KEY(command_id, task_id)
) STRICT;

CREATE TABLE activation (
  activation_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES task(task_id),
  task_revision INTEGER NOT NULL,
  reviewed_memory_sequence INTEGER NOT NULL,
  assembly_version TEXT NOT NULL,
  context_payload_id TEXT REFERENCES payload(payload_id),
  gaps_payload_id TEXT REFERENCES payload(payload_id),
  status TEXT NOT NULL CHECK(status IN ('ready','stale','deleted')),
  created_at TEXT NOT NULL,
  UNIQUE(activation_id, task_id, task_revision)
) STRICT;

CREATE TABLE activation_selection (
  activation_id TEXT NOT NULL REFERENCES activation(activation_id),
  revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id),
  purpose TEXT NOT NULL,
  position INTEGER NOT NULL CHECK(position >= 0),
  PRIMARY KEY(activation_id, revision_id, purpose)
) STRICT;

CREATE TABLE memory_review (
  task_id TEXT NOT NULL REFERENCES task(task_id),
  change_sequence INTEGER NOT NULL REFERENCES memory_change(sequence),
  task_revision INTEGER NOT NULL,
  disposition TEXT NOT NULL CHECK(disposition IN ('applicable','irrelevant','uncertain')),
  reason_payload_id TEXT REFERENCES payload(payload_id),
  PRIMARY KEY(task_id, change_sequence, task_revision)
) STRICT;

CREATE TABLE operation (
  operation_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES task(task_id),
  task_revision INTEGER NOT NULL,
  activation_id TEXT NOT NULL,
  effect_key TEXT NOT NULL,
  adapter_id TEXT NOT NULL,
  adapter_version TEXT NOT NULL,
  request_payload_id TEXT NOT NULL REFERENCES payload(payload_id),
  effect_contract_json TEXT NOT NULL CHECK(json_valid(effect_contract_json)),
  status TEXT NOT NULL CHECK(status IN ('prepared','admitted','observed','uncertain','cancelled','failed')),
  UNIQUE(task_id, effect_key),
  FOREIGN KEY(activation_id, task_id, task_revision)
    REFERENCES activation(activation_id, task_id, task_revision)
) STRICT;

CREATE TABLE operation_attempt (
  attempt_id TEXT PRIMARY KEY,
  operation_id TEXT NOT NULL REFERENCES operation(operation_id),
  attempt_number INTEGER NOT NULL CHECK(attempt_number > 0),
  worker_generation TEXT NOT NULL,
  provider_request_id TEXT,
  selected_model TEXT,
  admitted_at TEXT NOT NULL,
  sent_at TEXT,
  ended_at TEXT,
  outcome TEXT NOT NULL CHECK(outcome IN ('pending','succeeded','failed','cancelled','uncertain')),
  usage_json TEXT CHECK(usage_json IS NULL OR json_valid(usage_json)),
  UNIQUE(operation_id, attempt_number)
) STRICT;

CREATE TABLE operation_observation (
  observation_id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES operation_attempt(attempt_id),
  kind TEXT NOT NULL,
  payload_id TEXT REFERENCES payload(payload_id),
  observed_at TEXT NOT NULL,
  external_event_id TEXT,
  UNIQUE(attempt_id, external_event_id)
) STRICT;

CREATE TABLE resource_claim (
  resource_id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES task(task_id),
  worker_generation TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('owned','reconciling')),
  acquired_at TEXT NOT NULL
) STRICT;

CREATE TABLE pending_delivery (
  delivery_id TEXT PRIMARY KEY,
  cause_id TEXT NOT NULL,
  destination TEXT NOT NULL,
  kind TEXT NOT NULL,
  payload_id TEXT REFERENCES payload(payload_id),
  state TEXT NOT NULL CHECK(state IN ('pending','delivered','acknowledged','failed')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  next_attempt_at TEXT,
  UNIQUE(cause_id, destination, kind)
) STRICT;

CREATE TABLE client_event (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE,
  conversation_id TEXT REFERENCES conversation(conversation_id),
  task_id TEXT REFERENCES task(task_id),
  kind TEXT NOT NULL,
  payload_id TEXT REFERENCES payload(payload_id),
  committed_at TEXT NOT NULL
) STRICT;

CREATE TABLE index_generation (
  generation_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('lexical','embedding')),
  model_id TEXT,
  dimensions INTEGER CHECK(dimensions IS NULL OR dimensions > 0),
  configuration_json TEXT NOT NULL CHECK(json_valid(configuration_json)),
  status TEXT NOT NULL CHECK(status IN ('building','active','retired','failed')),
  coverage_sequence INTEGER NOT NULL DEFAULT 0,
  CHECK(kind <> 'embedding' OR (model_id IS NOT NULL AND dimensions IS NOT NULL))
) STRICT;

CREATE TABLE index_entry (
  generation_id TEXT NOT NULL REFERENCES index_generation(generation_id),
  revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id),
  chunk_key TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  derived_payload_id TEXT REFERENCES payload(payload_id),
  PRIMARY KEY(generation_id, revision_id, chunk_key)
) STRICT;

CREATE TABLE embedding_vector (
  generation_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  chunk_key TEXT NOT NULL,
  vector BLOB NOT NULL,
  PRIMARY KEY(generation_id, revision_id, chunk_key),
  FOREIGN KEY(generation_id, revision_id, chunk_key)
    REFERENCES index_entry(generation_id, revision_id, chunk_key)
) STRICT;

-- Search entries duplicate derived searchable text intentionally; deletion and
-- generation rebuild remove it. Canonical payloads/references remain authority.
CREATE VIRTUAL TABLE lexical_fts USING fts5(
  generation_id UNINDEXED, revision_id UNINDEXED, chunk_key UNINDEXED, body
);

CREATE TABLE maintenance_job (
  job_id TEXT PRIMARY KEY,
  cause_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  target_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('ready','running','waiting','completed','failed')),
  progress_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(progress_json)),
  attempts INTEGER NOT NULL DEFAULT 0,
  UNIQUE(cause_id, kind, target_id)
) STRICT;

CREATE TABLE deletion_marker (
  deletion_id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES knowledge_record(record_id),
  command_id TEXT NOT NULL REFERENCES input_command(command_id),
  deletion_sequence INTEGER NOT NULL REFERENCES memory_change(sequence),
  state TEXT NOT NULL CHECK(state IN ('pending','local_complete','needs_reconciliation')),
  recorded_at TEXT NOT NULL
) STRICT;

CREATE TABLE restore_record (
  restore_id TEXT PRIMARY KEY,
  code_version TEXT NOT NULL,
  configuration_version TEXT NOT NULL,
  data_version INTEGER NOT NULL,
  manifest_path TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('preparing','complete','failed')),
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX task_eligible ON task(intent, status, next_eligible_at);
CREATE INDEX attempt_unfinished ON operation_attempt(outcome, operation_id);
CREATE INDEX activation_reverse ON activation_selection(revision_id, activation_id);
CREATE INDEX pending_delivery_ready ON pending_delivery(state, next_attempt_at);
