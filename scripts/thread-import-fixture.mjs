/** Deterministic HTTP data for the native settings check. No history database or model is opened. */
export function createThreadImportFixture() {
  const now = '2026-10-15T00:00:00.000Z';
  const shared = { provider: 't3code', id: 't3-shared', title: `Repair notification sounds and inline screenshots ${'VeryLongConversationTitle'.repeat(6)}`,
    project: 'C:/Users/Owner/Projects/ada', nativeThreadId: 'codex-shared', createdAt: now, updatedAt: now };
  const standalone = { ...shared, provider: 'codex', id: 'codex-alone', nativeThreadId: undefined, title: 'Review memory relationships and pending work' };
  const state = { empty: false, failProvider: null, failPreview: false, failImport: false, holdImports: false, calls: [], listCalls: [], searchCalls: [], pending: [], saved: new Set() };
  const reply = (response, value, status = 200) => { response.writeHead(status, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(value)); };
  const release = () => { for (const send of state.pending.splice(0)) send(); };
  function handle(request, response) {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/v1/models/calendar') { reply(response, { configured: false, connected: false }); return true; }
    if (!url.pathname.startsWith('/v1/thread-history')) return false;
    const provider = url.searchParams.get('provider');
    if (url.pathname === '/v1/thread-history') {
      state.listCalls.push({ provider, cursor: url.searchParams.get('cursor'), allHistory: url.searchParams.get('allHistory') });
      if (state.failProvider === provider) reply(response, { error: 'source_unavailable', message: `${provider === 'codex' ? 'Codex' : 'T3 Code'} history is unavailable on this PC.` }, 400);
      else if (state.empty) reply(response, { threads: [], nextCursor: null });
      else if (provider === 't3code') reply(response, { threads: [shared], nextCursor: null });
      else reply(response, { threads: url.searchParams.has('cursor') ? [standalone] : [{ ...shared, provider: 'codex', id: shared.nativeThreadId }], nextCursor: url.searchParams.has('cursor') ? null : 'next-page' });
      return true;
    }
    if (url.pathname === '/v1/thread-history/search') {
      state.searchCalls.push({ provider, query: url.searchParams.get('query'), cursor: url.searchParams.get('cursor'), allHistory: url.searchParams.get('allHistory') });
      if (state.failProvider === provider) reply(response, { error: 'source_unavailable', message: `${provider === 'codex' ? 'Codex' : 'T3 Code'} history is unavailable on this PC.` }, 400);
      else {
        const more = !url.searchParams.has('cursor'), thread = provider === 't3code' ? shared : standalone;
        reply(response, { matches: more ? [{ thread, messageId: 'topic', readCursor: 0, role: 'user', occurredAt: now, excerpt: 'Read Calendar events without creating or editing them.', start: 0, end: 56 }] : [],
          nextCursor: more ? 'search-next' : null, coverage: { scannedRows: more ? 200 : 20, searchedMessages: more ? 190 : 20, skippedMessages: 0, complete: !more, since: url.searchParams.get('allHistory') === 'true' ? '1970-01-01T00:00:00.000Z' : now } });
      }
      return true;
    }
    if (url.pathname === '/v1/thread-history/preview') {
      if (state.failPreview) reply(response, { error: 'source_unavailable', message: 'Could not preview this conversation. Refresh and try again.' }, 400);
      else reply(response, { thread: url.searchParams.get('id') === standalone.id ? standalone : shared, namespace: 'fixture-thread-history', nextCursor: null,
        records: [{ id: 'one', author: 't3code:user', occurredAt: now, text: 'Historical metadata\n\nPlease fix the missing notification sound.' },
          { id: 'two', author: 't3code:assistant', occurredAt: now, text: `Historical metadata\n\nI found the missing waiting-state notification. ${'EvidenceReference'.repeat(24)}` }] });
      return true;
    }
    if (url.pathname === '/v1/thread-history/import') {
      let body = ''; request.on('data', chunk => { body += chunk; });
      request.on('end', () => {
        const input = JSON.parse(body); state.calls.push(input);
        const send = () => {
          if (state.failImport) { reply(response, { error: 'source_unavailable', message: 'Import stopped. Saved messages remain available; retry to continue.' }, 400); return; }
          const thread = input.provider === 'codex' ? standalone : shared, key = `${input.provider}:${input.id}:${input.cursor ?? 0}`;
          const unchanged = state.saved.has(key), count = input.id === shared.id && !input.cursor ? 2 : 1;
          state.saved.add(key);
          reply(response, { thread, imported: unchanged ? 0 : count, unchanged: unchanged ? count : 0,
            nextCursor: input.id === shared.id && !input.cursor ? 50 : null, records: [] });
        };
        if (state.holdImports) state.pending.push(send); else send();
      });
      return true;
    }
    reply(response, { error: 'not_found' }, 404); return true;
  }
  return { state, handle, release };
}
