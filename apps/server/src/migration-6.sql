CREATE TABLE knowledge_search_record (
  record_id TEXT PRIMARY KEY REFERENCES knowledge_record(record_id), revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id),
  body TEXT NOT NULL, input_hash TEXT NOT NULL
) STRICT;
CREATE VIRTUAL TABLE knowledge_fts USING fts5(record_id UNINDEXED,revision_id UNINDEXED,body,tokenize='unicode61');
CREATE TRIGGER knowledge_search_insert AFTER INSERT ON knowledge_search_record BEGIN
  INSERT INTO knowledge_fts(rowid,record_id,revision_id,body) VALUES(new.rowid,new.record_id,new.revision_id,new.body);
END;
CREATE TRIGGER knowledge_search_update AFTER UPDATE ON knowledge_search_record BEGIN
  DELETE FROM knowledge_fts WHERE rowid=old.rowid;
  INSERT INTO knowledge_fts(rowid,record_id,revision_id,body) VALUES(new.rowid,new.record_id,new.revision_id,new.body);
END;
CREATE TRIGGER knowledge_search_delete AFTER DELETE ON knowledge_search_record BEGIN
  DELETE FROM knowledge_fts WHERE rowid=old.rowid;
END;
CREATE TABLE knowledge_index_generation (
  generation TEXT PRIMARY KEY REFERENCES embedding_generation(generation), input_version TEXT NOT NULL,
  distance TEXT NOT NULL CHECK(distance='cosine'), normalization TEXT NOT NULL CHECK(normalization='none')
) STRICT;
CREATE TABLE knowledge_vector (
  generation TEXT NOT NULL REFERENCES knowledge_index_generation(generation), revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id),
  input_hash TEXT NOT NULL, vector BLOB NOT NULL, indexed_at TEXT NOT NULL,
  PRIMARY KEY(generation,revision_id)
) STRICT;
CREATE TABLE knowledge_search_state (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1), lexical_version TEXT NOT NULL, coverage_sequence INTEGER NOT NULL
) STRICT;
INSERT INTO knowledge_search_state VALUES(1,'typed-record-v1',0);
