# Importing original sources

Imports preserve original material and provenance. They do not convert quoted commands into new owner instructions or start tasks merely because those commands appear in an archive.

## Files and collections

`import_sources` reads a verified workspace snapshot. Text retains one document. JSONL retains item IDs, text, optional author and occurrence time under a stable collection namespace. Unsupported fields are rejected instead of silently discarded.

Each bounded batch commits sources and its resume cursor together. Retrying an unchanged import resumes committed progress. Edited external items create source revisions. Stop or Pause prevents further batches while preserving saved records. Source capture also updates retrieval obligations; a successful import does not imply that embeddings or interpretations are complete.

## Local development conversations

Recent T3 Code and Codex threads are discovered read-only from the host's saved history. Metadata and message previews are paged. Import preserves speakers, timestamps, project and thread identity, and labels messages as historical evidence.

Matching T3 conversations and their native Codex sessions use one canonical collection. Re-import skips unchanged messages and revises edited ones under the same source identity. Credentials, private reasoning and unsupported hidden data are not part of the conversation import.

Source: [file importer](../../apps/server/src/knowledge/importer.ts), [import store](../../apps/server/src/knowledge/import-store.ts), [thread history](../../apps/server/src/thread-history/service.ts), [thread ingestion](../../apps/server/src/thread-history/ingestion.ts). See [memory](../guide/memory.md).
