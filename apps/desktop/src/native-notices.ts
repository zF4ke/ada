/** Outcome of showing a reminder popup. Uncertain attempts are never replayed. */
export type NativeNoticeResult = { status: 'sent' } | { status: 'failed' | 'uncertain'; error: string };
