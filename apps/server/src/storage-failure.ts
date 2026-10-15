const codes = new Set(['storage_failure', 'storage_unavailable', 'SQLITE_FULL', 'SQLITE_IOERR', 'SQLITE_CANTOPEN', 'SQLITE_READONLY', 'SQLITE_CORRUPT', 'SQLITE_NOTADB', 'ENOSPC']);

/** Only stable storage codes cross diagnostics boundaries, never arbitrary SQL or error text. */
export function storageFailureCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  for (const key of ['code', 'message'] as const) {
    const value = (error as Record<string, unknown>)[key];
    if (typeof value === 'string' && codes.has(value)) return value;
  }
  return undefined;
}
