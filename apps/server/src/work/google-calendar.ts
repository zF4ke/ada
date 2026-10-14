import { createServer, type Server } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFile, writeFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { protect } from '../models/credentials.ts';

export const calendarScopes = ['https://www.googleapis.com/auth/calendar.calendarlist.readonly', 'https://www.googleapis.com/auth/calendar.events.readonly'];
type Saved = { clientId: string; clientSecret: string; access?: string; refresh?: string; expires?: number };
export type CalendarState = { configured: boolean; connected: boolean; authorizing: boolean; error?: string };
export class CalendarError extends Error {}
const instances = new Map<string, GoogleCalendar>();
export function googleCalendar(directory: string) { let value = instances.get(directory); if (!value) { value = new GoogleCalendar(directory); instances.set(directory, value); } return value; }
export class GoogleCalendar {
  private saved: Saved = { clientId: '', clientSecret: '' };
  private loaded = false;
  private loading?: Promise<void>;
  private exchanging = false;
  private generation = 0;
  private writes: Promise<void> = Promise.resolve();
  private listener?: Server;
  private timer?: NodeJS.Timeout;
  private error?: string;
  constructor(private directory: string, private fetcher: typeof fetch = fetch) {}
  private async load() {
    if (this.loaded) return;
    if (!this.loading) this.loading = (async () => {
      try { this.saved = JSON.parse((await protect('unprotect', await readFile(join(this.directory, 'google-calendar.dpapi')))).toString()); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new CalendarError('Could not open protected Google Calendar credentials.'); }
      this.loaded = true;
    })().finally(() => { this.loading = undefined; });
    await this.loading;
  }
  private async save(generation: number) {
    const value = JSON.stringify(this.saved);
    const work = this.writes.then(async () => {
      const encrypted = await protect('protect', Buffer.from(value));
      if (generation !== this.generation) return;
      const path = join(this.directory, 'google-calendar.dpapi');
      await writeFile(path + '.next', encrypted, { mode: 0o600 });
      await rename(path + '.next', path);
    });
    this.writes = work.catch(() => undefined); await work;
  }
  async state(): Promise<CalendarState> {
    try { await this.load(); return { configured: Boolean(this.saved.clientId), connected: Boolean(this.saved.refresh), authorizing: Boolean(this.listener) || this.exchanging, ...(this.error ? { error: this.error } : {}) }; }
    catch { return { configured: false, connected: false, authorizing: false, error: 'Protected Google Calendar credentials are unavailable.' }; }
  }
  private stop() { clearTimeout(this.timer); this.listener?.close(); this.listener = undefined; this.exchanging = false; }
  async configure(clientId: unknown, clientSecret: unknown) {
    if (typeof clientId !== 'string' || !/^[a-zA-Z0-9._-]{10,250}\.apps\.googleusercontent\.com$/.test(clientId) || typeof clientSecret !== 'string' || !clientSecret || clientSecret.length > 500 || /\s/.test(clientSecret)) throw new CalendarError('Enter the client ID and secret from a Google Desktop app OAuth client.');
    await this.load(); this.stop(); const g = ++this.generation;
    this.saved = { clientId, clientSecret }; this.error = undefined; await this.save(g); return this.state();
  }
  async disconnect() {
    try { await this.load(); } catch { this.loaded = true; }
    this.stop(); const g = ++this.generation; const token = this.saved.refresh;
    this.saved = { clientId: '', clientSecret: '' }; this.error = undefined;
    await this.writes; if (g === this.generation) await rm(join(this.directory, 'google-calendar.dpapi'), { force: true });
    let revoked = true;
    if (token) { try { const response = await this.fetcher('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token }), redirect: 'error', signal: AbortSignal.timeout(10000) }); revoked = response.ok; } catch { revoked = false; } }
    if (!revoked && g === this.generation) this.error = 'Disconnected locally. Google revocation failed. Remove Ada access in your Google Account permissions.';
    return this.state();
  }
  async authorize() {
    await this.load(); if (!this.saved.clientId) throw new CalendarError('Configure a Google Desktop app OAuth client first.');
    this.stop(); this.error = undefined; const g = ++this.generation;
    const state = randomBytes(32).toString('base64url'), verifier = randomBytes(48).toString('base64url');
    let redirect = '';
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      if (request.headers.host !== new URL(redirect).host || request.method !== 'GET' || url.pathname !== '/oauth/callback' || url.searchParams.get('state') !== state || url.searchParams.getAll('state').length !== 1) { response.writeHead(400); response.end('Invalid authorization callback.'); return; }
      response.setHeader('Content-Type', 'text/plain; charset=utf-8'); response.setHeader('Cache-Control', 'no-store');
      this.stop();
      const code = url.searchParams.get('code');
      if (url.searchParams.has('error') || !code || url.searchParams.getAll('code').length !== 1 || code.length > 4096) { this.error = 'Google authorization was cancelled or denied.'; response.end('Google Calendar was not connected. Return to Ada.'); return; }
      this.exchanging = true;
      void this.exchange(new URLSearchParams({ code, client_id: this.saved.clientId, client_secret: this.saved.clientSecret, redirect_uri: redirect, grant_type: 'authorization_code', code_verifier: verifier }), g, true).then(() => { response.end(g === this.generation ? 'Google Calendar connected with read-only access. Return to Ada.' : 'Authorization cancelled.'); }).catch(() => { if (g === this.generation) this.error = 'Google Calendar authorization failed. Check the OAuth client and try again.'; response.end('Google Calendar was not connected. Return to Ada.'); }).finally(() => { if (g === this.generation) this.exchanging = false; });
    });
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    this.listener = server; const address = server.address(); if (!address || typeof address === 'string') throw new CalendarError('Could not start Google authorization.');
    redirect = `http://127.0.0.1:${address.port}/oauth/callback`;
    this.timer = setTimeout(() => { if (g === this.generation) { this.stop(); this.error = 'Google authorization expired. Connect again.'; ++this.generation; } }, 300000); this.timer.unref();
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({ client_id: this.saved.clientId, redirect_uri: redirect, response_type: 'code', scope: calendarScopes.join(' '), state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false' }).toString();
    return { url: url.toString() };
  }
  private async exchange(body: URLSearchParams, g: number, initial = false) {
    const response = await this.fetcher('https://oauth2.googleapis.com/token', { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) {
      if (!initial && (response.status === 400 || response.status === 401) && g === this.generation) { this.saved = { clientId: this.saved.clientId, clientSecret: this.saved.clientSecret }; this.error = 'Google access expired or was revoked. Reconnect in Settings.'; await this.save(g); }
      throw new CalendarError('Google rejected the calendar authorization. Reconnect in Settings.');
    }
    const data = await this.json(response);
    const scopes = typeof data.scope === 'string' ? data.scope.split(' ') : [];
    if ((initial && !calendarScopes.every(s => scopes.includes(s))) || scopes.some((s: string) => !calendarScopes.includes(s)) || data.token_type?.toLowerCase() !== 'bearer' || typeof data.access_token !== 'string' || !data.access_token || data.access_token.length > 10000 || (initial && (typeof data.refresh_token !== 'string' || !data.refresh_token || data.refresh_token.length > 10000))) throw new CalendarError('Google did not grant the required read-only permissions.');
    if (g !== this.generation) throw new CalendarError('Calendar connection changed.');
    this.saved = { ...this.saved, access: data.access_token, refresh: typeof data.refresh_token === 'string' ? data.refresh_token : this.saved.refresh, expires: Date.now() + Math.min(Number(data.expires_in) || 3600, 3600) * 1000 };
    await this.save(g);
  }
  private async json(response: Response) {
    const reader = response.body?.getReader(); if (!reader) throw new CalendarError('Google returned an empty response.');
    let bytes = 0; const chunks: Uint8Array[] = [];
    try { for (;;) { const { done, value } = await reader.read(); if (done) break; bytes += value.length; if (bytes > 2000000) throw new CalendarError('Google response exceeded the size limit.'); chunks.push(value); } return JSON.parse(Buffer.concat(chunks).toString()); }
    catch { await reader.cancel().catch(() => undefined); throw new CalendarError('Google returned an invalid calendar response.'); }
  }
  async read(kind: 'calendars' | 'events', args: Record<string, unknown>, signal: AbortSignal) {
    await this.load(); const g = this.generation; if (!this.saved.refresh) throw new CalendarError('Connect Google Calendar in Settings first.');
    const count = args.count ?? 50; if (!Number.isInteger(count) || Number(count) < 1 || Number(count) > 100) throw new CalendarError('Count must be between 1 and 100.');
    const url = new URL('https://www.googleapis.com/calendar/v3/users/me/calendarList'); url.searchParams.set('maxResults', String(count));
    if (kind === 'events') {
      if (typeof args.calendarId !== 'string' || !args.calendarId || args.calendarId.length > 1000 || typeof args.timeMin !== 'string' || typeof args.timeMax !== 'string' || !Number.isFinite(Date.parse(args.timeMin)) || !Number.isFinite(Date.parse(args.timeMax)) || Date.parse(args.timeMax) <= Date.parse(args.timeMin) || Date.parse(args.timeMax) - Date.parse(args.timeMin) > 366 * 86400000) throw new CalendarError('Choose a calendar and a valid time range of at most 366 days.');
      url.pathname = '/calendar/v3/calendars/' + encodeURIComponent(args.calendarId) + '/events'; url.searchParams.set('timeMin', args.timeMin); url.searchParams.set('timeMax', args.timeMax); url.searchParams.set('singleEvents', 'true'); url.searchParams.set('orderBy', 'startTime');
    }
    if (args.pageToken !== undefined) { if (typeof args.pageToken !== 'string' || args.pageToken.length > 2000) throw new CalendarError('Invalid page token.'); url.searchParams.set('pageToken', args.pageToken); }
    signal.throwIfAborted();
    if (!this.saved.access || (this.saved.expires ?? 0) < Date.now() + 60000) await this.exchange(new URLSearchParams({ client_id: this.saved.clientId, client_secret: this.saved.clientSecret, refresh_token: this.saved.refresh, grant_type: 'refresh_token' }), g);
    if (g !== this.generation) throw new CalendarError('Calendar disconnected.');
    const response = await this.fetcher(url, { method: 'GET', headers: { Authorization: `Bearer ${this.saved.access}` }, redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) });
    if (!response.ok) throw new CalendarError(response.status === 401 ? 'Google Calendar access expired. Reconnect in Settings.' : response.status === 429 ? 'Google Calendar rate limit reached. Try later.' : 'Google could not read the calendar. Check account permissions and the Calendar API configuration.');
    const data = await this.json(response); if (g !== this.generation) throw new CalendarError('Calendar disconnected.');
    const result = { provider: 'google', access: 'read-only', retrievedAt: new Date().toISOString(), items: Array.isArray(data.items) ? data.items.slice(0, Number(count)) : [], ...(typeof data.nextPageToken === 'string' ? { nextPageToken: data.nextPageToken } : {}) };
    const secrets = [this.saved.clientSecret, this.saved.access, this.saved.refresh].filter((value): value is string => Boolean(value));
    const redact = (value: unknown): unknown => {
      if (typeof value === 'string') { for (const secret of secrets) value = (value as string).replaceAll(secret, '[redacted]'); return value; }
      if (Array.isArray(value)) return value.map(redact);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [redact(key), redact(item)]));
      return value;
    };
    return redact(result) as typeof result;
  }
}
