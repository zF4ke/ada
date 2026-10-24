CREATE TABLE context_chunk (
  hash TEXT PRIMARY KEY, bytes INTEGER NOT NULL CHECK(bytes>0 AND bytes<=32768), data BLOB NOT NULL
) STRICT;
CREATE TABLE context_document (
  hash TEXT PRIMARY KEY, bytes INTEGER NOT NULL CHECK(bytes>0), chunks TEXT NOT NULL CHECK(json_valid(chunks))
) STRICT;
CREATE TABLE context_document_chunk (
  document TEXT NOT NULL REFERENCES context_document(hash) ON DELETE CASCADE,
  chunk TEXT NOT NULL REFERENCES context_chunk(hash), PRIMARY KEY(document,chunk)
) STRICT;
CREATE INDEX context_chunk_users ON context_document_chunk(chunk);
CREATE TABLE context_reference (
  kind TEXT NOT NULL, owner TEXT NOT NULL, document TEXT NOT NULL REFERENCES context_document(hash), PRIMARY KEY(kind,owner)
) STRICT;
CREATE INDEX context_document_users ON context_reference(document);
CREATE TABLE context_conversion (kind TEXT PRIMARY KEY, after_rowid INTEGER NOT NULL) STRICT;
CREATE TRIGGER context_offer_update AFTER UPDATE OF value ON knowledge_offer WHEN json_extract(OLD.value,'$."$adaContext".hash') IS NOT json_extract(NEW.value,'$."$adaContext".hash') BEGIN
  DELETE FROM context_reference WHERE kind='offer' AND owner=OLD.offer_id AND document=json_extract(OLD.value,'$."$adaContext".hash');
END;
CREATE TRIGGER context_offer_delete AFTER DELETE ON knowledge_offer BEGIN
  DELETE FROM context_reference WHERE kind='offer' AND owner=OLD.offer_id;
END;
CREATE TRIGGER context_operation_update AFTER UPDATE OF request ON operation WHEN json_extract(OLD.request,'$."$adaContext".hash') IS NOT json_extract(NEW.request,'$."$adaContext".hash') BEGIN
  DELETE FROM context_reference WHERE kind='operation' AND owner=OLD.operation_id AND document=json_extract(OLD.request,'$."$adaContext".hash');
END;
CREATE TRIGGER context_operation_delete AFTER DELETE ON operation BEGIN
  DELETE FROM context_reference WHERE kind='operation' AND owner=OLD.operation_id;
END;
CREATE TRIGGER context_interpretation_update AFTER UPDATE OF request ON interpretation_attempt WHEN json_extract(OLD.request,'$."$adaContext".hash') IS NOT json_extract(NEW.request,'$."$adaContext".hash') BEGIN
  DELETE FROM context_reference WHERE kind='interpretation' AND owner=OLD.attempt_id AND document=json_extract(OLD.request,'$."$adaContext".hash');
END;
CREATE TRIGGER context_interpretation_delete AFTER DELETE ON interpretation_attempt BEGIN
  DELETE FROM context_reference WHERE kind='interpretation' AND owner=OLD.attempt_id;
END;
