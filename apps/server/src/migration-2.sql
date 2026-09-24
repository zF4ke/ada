CREATE TABLE model_configuration (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), value TEXT NOT NULL CHECK(json_valid(value))
) STRICT;
CREATE TABLE model_attempt (
  attempt_id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL,
  value TEXT NOT NULL CHECK(json_valid(value))
) STRICT;
CREATE TABLE IF NOT EXISTS embedding_generation (
  generation TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  dimensions INTEGER NOT NULL CHECK (dimensions > 0)
) STRICT;
