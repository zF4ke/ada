CREATE TABLE knowledge_text_sweep (
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),
  through_sequence INTEGER NOT NULL,
  cursor_sequence INTEGER NOT NULL,
  cursor_record TEXT NOT NULL
) STRICT;
