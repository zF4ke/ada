import { randomUUID } from 'node:crypto';
import { join, dirname } from 'node:path';
import { chromium, type Browser } from 'playwright-core';
import { WindowsProcess } from './process.ts';

export type OwnedBrowser = { browser: Browser; close(): Promise<void> };

/** The host and browser enter an OS-owned job before either can execute. */
export async function launchOwnedBrowser(host = join(__dirname, 'browser-host.cjs'), helper = join(__dirname, 'AdaJob.exe'), visible = false): Promise<OwnedBrowser> {
  const stop = new AbortController();
  let buffer = '', settled = false, resolveEndpoint!: (value: string) => void, rejectEndpoint!: (error: Error) => void;
  const endpoint = new Promise<string>((resolve, reject) => { resolveEndpoint = resolve; rejectEndpoint = reject; });
  const timeout = setTimeout(() => { rejectEndpoint(new Error('The managed browser did not start in time.')); stop.abort(); }, 30_000);
  const done = new WindowsProcess(helper, 64_000).run({ attempt: randomUUID(), executable: process.execPath, arguments: [host, ...(visible ? ['--owner-visible'] : [])], cwd: dirname(host) }, stop.signal, async () => !stop.signal.aborted,
    (channel, text) => {
      if (channel !== 'stdout' || settled) return;
      buffer += text;
      if (buffer.length > 16_000) throw new Error('Invalid browser host response.');
      const end = buffer.indexOf('\n'); if (end < 0) return;
      const value = JSON.parse(buffer.slice(0, end)) as { endpoint?: unknown };
      if (typeof value.endpoint !== 'string') throw new Error('Invalid browser endpoint.');
      const url = new URL(value.endpoint);
      if (url.protocol !== 'ws:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password || url.pathname.length < 20) throw new Error('Unexpected browser endpoint.');
      settled = true; resolveEndpoint(value.endpoint);
    });
  void done.then(() => { if (!settled) rejectEndpoint(new Error('The browser host exited before connecting.')); }, error => rejectEndpoint(error));
  try {
    const address = await endpoint;
    const browser = await chromium.connect(address, { timeout: 10_000 });
    browser.on('disconnected', () => stop.abort());
    return { browser, async close() {
      stop.abort();
      const result = await done;
      await browser.close().catch(() => {});
      if (!result.released) throw new Error('The browser process tree has not confirmed shutdown.');
    } };
  } catch (error) {
    stop.abort(); await done; throw error;
  } finally { clearTimeout(timeout); }
}
