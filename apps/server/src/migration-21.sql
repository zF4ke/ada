CREATE INDEX knowledge_link_target_revision ON knowledge_link(target_revision_id);
CREATE INDEX knowledge_review_revision ON knowledge_review(revision_id,reason,state);
CREATE INDEX knowledge_review_decision_cause ON knowledge_review_decision(cause_sequence,record_id,reason);
CREATE INDEX knowledge_record_live_statement ON knowledge_record(record_id,current_revision_id)
  WHERE kind='statement' AND deleted_at IS NULL;
