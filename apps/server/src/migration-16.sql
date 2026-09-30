CREATE TABLE model_accounting_report (
  sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  attempt_id TEXT NOT NULL REFERENCES model_attempt(attempt_id),
  fingerprint TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  origin TEXT NOT NULL CHECK(origin IN ('stream','generation')),
  usage_json TEXT NOT NULL CHECK(json_valid(usage_json)),
  UNIQUE(attempt_id, origin, fingerprint)
) STRICT;
CREATE INDEX pending_model_accounting ON model_attempt(
  json_extract(value,'$.accounting.nextLookupAt')
) WHERE json_extract(value,'$.accountingPending')=1;
CREATE INDEX task_coordination_operations ON operation(adapter,task_id)
  WHERE adapter IN ('send_task_message','copy_task_artifact');
CREATE TABLE model_accounting_backoff (
  provider TEXT PRIMARY KEY,
  next_lookup_at TEXT NOT NULL
) STRICT;
CREATE TABLE task_context_dependency (
  task_id TEXT NOT NULL REFERENCES task(task_id),
  source_task_id TEXT NOT NULL REFERENCES task(task_id),
  PRIMARY KEY(task_id,source_task_id),
  CHECK(task_id<>source_task_id)
) STRICT;
