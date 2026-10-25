// Validation copies the archive, verifies retained rows and tests both migration directions.
export const schemaMigrationPolicy = { workerMs: 15 * 60_000 } as const;
