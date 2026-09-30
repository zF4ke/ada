CREATE TABLE memory_insight (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  insight_id TEXT NOT NULL UNIQUE,
  task_id TEXT NOT NULL REFERENCES task(task_id),
  kind TEXT NOT NULL CHECK(kind IN ('contradiction','question','connection')),
  text TEXT NOT NULL,
  fingerprint TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE memory_insight_reference (
  insight_id TEXT NOT NULL REFERENCES memory_insight(insight_id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('evidence','trigger')),
  record_id TEXT NOT NULL REFERENCES knowledge_record(record_id),
  revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id),
  PRIMARY KEY(insight_id,role,record_id)
);
CREATE INDEX memory_insight_record ON memory_insight_reference(record_id,insight_id);
CREATE TABLE memory_insight_receipt (
  insight_id TEXT NOT NULL REFERENCES memory_insight(insight_id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('notified','dismissed')),
  created_at TEXT NOT NULL,
  PRIMARY KEY(insight_id,client_id,kind)
);
