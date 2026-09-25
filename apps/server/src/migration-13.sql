CREATE TABLE checkpoint_restore (
  restore_id TEXT PRIMARY KEY, checkpoint_id TEXT NOT NULL, result TEXT NOT NULL CHECK(json_valid(result)),
  restored_at TEXT NOT NULL
) STRICT;
