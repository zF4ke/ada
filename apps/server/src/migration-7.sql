CREATE VIEW knowledge_inaccessible AS WITH RECURSIVE inaccessible(revision_id) AS (
  SELECT r.revision_id FROM knowledge_revision r JOIN knowledge_record k USING(record_id) LEFT JOIN payload p ON p.payload_id=r.content_payload_id
    WHERE k.deleted_at IS NOT NULL OR p.payload_id IS NULL OR p.deleted_at IS NOT NULL
  UNION SELECT l.owner_revision_id FROM inaccessible i JOIN knowledge_record k ON k.current_revision_id=i.revision_id
    JOIN knowledge_link l ON l.target_revision_id=i.revision_id OR l.target_revision_id IS NULL AND l.target_record_id=k.record_id
  UNION SELECT l.owner_revision_id FROM knowledge_link l JOIN inaccessible i ON i.revision_id=l.target_revision_id
) SELECT revision_id FROM inaccessible;
CREATE TABLE knowledge_offer (
  offer_id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES task(task_id), task_revision INTEGER NOT NULL,
  value TEXT NOT NULL CHECK(json_valid(value)), created_at TEXT NOT NULL
) STRICT;
CREATE TABLE knowledge_activation (
  activation_id TEXT PRIMARY KEY, offer_id TEXT NOT NULL UNIQUE REFERENCES knowledge_offer(offer_id),
  task_id TEXT NOT NULL REFERENCES task(task_id), task_revision INTEGER NOT NULL,
  reviewed_sequence INTEGER NOT NULL, decision TEXT NOT NULL CHECK(json_valid(decision)), created_at TEXT NOT NULL
) STRICT;
CREATE TABLE activation_selection (
  activation_id TEXT NOT NULL REFERENCES knowledge_activation(activation_id), record_id TEXT NOT NULL,
  revision_id TEXT NOT NULL, purpose TEXT NOT NULL,
  PRIMARY KEY(activation_id,record_id), FOREIGN KEY(record_id,revision_id) REFERENCES knowledge_revision(record_id,revision_id)
) STRICT;
CREATE INDEX activation_reverse ON activation_selection(revision_id,activation_id);
CREATE TABLE active_knowledge (
  task_id TEXT PRIMARY KEY REFERENCES task(task_id), activation_id TEXT NOT NULL UNIQUE REFERENCES knowledge_activation(activation_id)
) STRICT;
CREATE TABLE task_memory_review (
  activation_id TEXT NOT NULL REFERENCES knowledge_activation(activation_id), change_sequence INTEGER NOT NULL REFERENCES memory_change(sequence),
  disposition TEXT NOT NULL CHECK(disposition IN ('applicable','irrelevant','uncertain')), reason TEXT NOT NULL,
  PRIMARY KEY(activation_id,change_sequence)
) STRICT;
ALTER TABLE operation ADD COLUMN activation_id TEXT REFERENCES knowledge_activation(activation_id);
