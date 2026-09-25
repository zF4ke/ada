CREATE TABLE knowledge_review_decision (
  command_id TEXT NOT NULL REFERENCES knowledge_command(command_id) DEFERRABLE INITIALLY DEFERRED,
  cause_sequence INTEGER NOT NULL, record_id TEXT NOT NULL, reason TEXT NOT NULL,
  reviewed_revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id),
  resulting_revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id),
  rationale TEXT NOT NULL, recorded_at TEXT NOT NULL,
  PRIMARY KEY(command_id,cause_sequence,record_id,reason),
  FOREIGN KEY(cause_sequence,record_id,reason) REFERENCES knowledge_review(cause_sequence,record_id,reason)
) STRICT;
