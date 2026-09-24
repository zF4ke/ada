-- First runtime migration: source capture and conversation continuity only.
-- Broader knowledge/work records remain in the planning schema until implemented.
CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL) STRICT;
CREATE TABLE payload (
  payload_id TEXT PRIMARY KEY, media_type TEXT NOT NULL, inline_text TEXT, asset_path TEXT,
  content_hash TEXT NOT NULL, byte_length INTEGER NOT NULL CHECK(byte_length >= 0), deleted_at TEXT,
  CHECK(deleted_at IS NOT NULL OR ((inline_text IS NOT NULL) <> (asset_path IS NOT NULL))),
  CHECK(deleted_at IS NULL OR (inline_text IS NULL AND asset_path IS NULL))
) STRICT;
CREATE TABLE knowledge_record (
  record_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('source','statement','relationship','experience','asset','group')),
  current_revision_id TEXT NOT NULL, deleted_at TEXT,
  FOREIGN KEY(record_id,current_revision_id) REFERENCES knowledge_revision(record_id,revision_id)
    DEFERRABLE INITIALLY DEFERRED
) STRICT;
CREATE TABLE memory_change (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, change_id TEXT NOT NULL UNIQUE,
  cause_id TEXT NOT NULL, recorded_at TEXT NOT NULL
) STRICT;
CREATE TABLE knowledge_revision (
  revision_id TEXT PRIMARY KEY, record_id TEXT NOT NULL REFERENCES knowledge_record(record_id),
  revision_number INTEGER NOT NULL CHECK(revision_number > 0), base_revision_id TEXT,
  change_sequence INTEGER NOT NULL REFERENCES memory_change(sequence),
  content_payload_id TEXT REFERENCES payload(payload_id),
  origin_kind TEXT NOT NULL CHECK(origin_kind IN ('owner','import','observation','inference')),
  status TEXT NOT NULL CHECK(status IN ('proposed','current','disputed','superseded','deleted')),
  valid_from TEXT, valid_until TEXT, recorded_at TEXT NOT NULL,
  attributes_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(attributes_json)),
  UNIQUE(record_id,revision_number), UNIQUE(record_id,revision_id),
  FOREIGN KEY(record_id,base_revision_id) REFERENCES knowledge_revision(record_id,revision_id)
    DEFERRABLE INITIALLY DEFERRED,
  CHECK(valid_until IS NULL OR valid_from IS NULL OR valid_until >= valid_from)
) STRICT;
CREATE TABLE conversation (conversation_id TEXT PRIMARY KEY, created_at TEXT NOT NULL) STRICT;
CREATE TABLE input_command (
  command_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversation(conversation_id),
  source_revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id), fingerprint TEXT NOT NULL,
  received_at TEXT NOT NULL,
  handling TEXT NOT NULL CHECK(handling IN ('pending','interpreting','handled','needs_input','failed')),
  interpretation_revision_id TEXT REFERENCES knowledge_revision(revision_id)
) STRICT;
CREATE TABLE client_event (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL UNIQUE,
  conversation_id TEXT NOT NULL REFERENCES conversation(conversation_id),
  command_id TEXT NOT NULL UNIQUE REFERENCES input_command(command_id),
  kind TEXT NOT NULL CHECK(kind='input.accepted'), committed_at TEXT NOT NULL
) STRICT;
