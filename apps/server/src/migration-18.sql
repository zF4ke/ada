CREATE TABLE schedule (
  schedule_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL,
  source_command_id TEXT NOT NULL REFERENCES input_command(command_id),
  model TEXT NOT NULL,
  spec TEXT NOT NULL CHECK(json_valid(spec)),
  status TEXT NOT NULL CHECK(status IN ('active','paused','cancelled','completed')),
  next_due_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX schedule_due ON schedule(status,next_due_at);
CREATE TABLE schedule_command (
  command_id TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL,
  receipt TEXT NOT NULL CHECK(json_valid(receipt))
) STRICT;
CREATE TABLE schedule_occurrence (
  delivery_sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  occurrence_id TEXT NOT NULL UNIQUE,
  schedule_id TEXT NOT NULL REFERENCES schedule(schedule_id),
  due_at TEXT NOT NULL,
  fired_at TEXT NOT NULL,
  text TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('reminder','task')),
  task_id TEXT REFERENCES task(task_id),
  acknowledged_at TEXT,
  UNIQUE(schedule_id,due_at)
) STRICT;
CREATE INDEX schedule_reminders ON schedule_occurrence(kind,acknowledged_at,delivery_sequence);
