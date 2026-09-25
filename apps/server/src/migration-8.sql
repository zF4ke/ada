CREATE TABLE knowledge_segment_projection (
  generation TEXT NOT NULL REFERENCES knowledge_index_generation(generation),
  revision_id TEXT NOT NULL REFERENCES knowledge_revision(revision_id), input_hash TEXT NOT NULL,
  error TEXT, PRIMARY KEY(generation,revision_id)
) STRICT;
CREATE TABLE knowledge_segment (
  generation TEXT NOT NULL, revision_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
  span_start INTEGER NOT NULL, span_end INTEGER NOT NULL, tokens INTEGER NOT NULL,
  input_hash TEXT NOT NULL, vector BLOB, indexed_at TEXT,
  PRIMARY KEY(generation,revision_id,ordinal),
  FOREIGN KEY(generation,revision_id) REFERENCES knowledge_segment_projection(generation,revision_id),
  CHECK(span_start>=0 AND span_end>span_start AND tokens>0), CHECK((vector IS NULL)=(indexed_at IS NULL))
) STRICT;
CREATE TABLE knowledge_embedding_batch (
  batch_id TEXT PRIMARY KEY, generation TEXT NOT NULL REFERENCES knowledge_index_generation(generation),
  state TEXT NOT NULL CHECK(state IN ('prepared','running','complete','failed','obsolete','retired')),
  items TEXT NOT NULL CHECK(json_valid(items)), error TEXT, created_at TEXT NOT NULL, ended_at TEXT
) STRICT;
CREATE TABLE knowledge_query_vector (
  generation TEXT NOT NULL REFERENCES knowledge_index_generation(generation), input_hash TEXT NOT NULL,
  vectors TEXT NOT NULL CHECK(json_valid(vectors)), attempt_ids TEXT NOT NULL CHECK(json_valid(attempt_ids)),
  error TEXT,
  PRIMARY KEY(generation,input_hash)
) STRICT;
