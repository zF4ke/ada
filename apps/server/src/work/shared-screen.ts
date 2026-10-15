import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { screenHistoryFrameAllowance, screenHistoryPolicy, type ScreenShare, type FrameRequest, type SharedFrame } from '../../../../packages/protocol/src/screen-sharing.ts';

/** Ephemeral capture rendezvous. No stream frames or permissions survive a restart. */
export class SharedScreen {
  private share: ScreenShare | null = null;
  private lease = 0;
  private readonly changed = new EventEmitter();
  private readonly pending = new Map<string, { request: FrameRequest; resolve: (frame: SharedFrame) => void; reject: (error: Error) => void }>();
  constructor(private readonly timeout = 8000, private readonly now = Date.now) { this.changed.setMaxListeners(0); }
  state() {
    if (this.share && this.lease < this.now()) this.stop(this.share.id);
    return this.share;
  }
  start(value: ScreenShare) {
    if (!value || typeof value.id !== 'string' || !/^[a-f0-9-]{36}$/.test(value.id) || typeof value.name !== 'string' || !value.name || value.name.length > 1000 || !['screen', 'window'].includes(value.kind)) throw new Error('Invalid screen selection.');
    if (this.share) this.stop(this.share.id);
    this.share = { id: value.id, name: value.name, kind: value.kind, startedAt: new Date(this.now()).toISOString() };
    this.lease = this.now() + 30000;
    return this.share;
  }
  stop(id: string) {
    if (this.share?.id !== id) return;
    this.share = null;
    for (const entry of this.pending.values()) entry.reject(new Error('Screen sharing stopped.'));
    this.pending.clear(); this.changed.emit('change');
  }
  close() { if (this.share) this.stop(this.share.id); }
  async next(id: string, signal: AbortSignal): Promise<FrameRequest | null> {
    if (this.state()?.id !== id) throw new Error('Screen sharing ended.');
    this.lease = this.now() + 30000;
    if (!this.pending.size) await new Promise<void>((resolve, reject) => {
      const finish = () => { cleanup(); resolve(); };
      const abort = () => { cleanup(); reject(signal.reason); };
      const timer = setTimeout(finish, 15000);
      const cleanup = () => { clearTimeout(timer); this.changed.off('change', finish); signal.removeEventListener('abort', abort); };
      this.changed.once('change', finish); signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    });
    if (this.state()?.id !== id) throw new Error('Screen sharing ended.');
    return this.pending.values().next().value?.request ?? null;
  }
  async observe(signal: AbortSignal, includeHistory = false): Promise<{ share: ScreenShare; frame: SharedFrame }> {
    signal.throwIfAborted();
    const share = this.state();
    if (!share) throw new Error('No screen is shared. Ask the owner to choose a screen or window in Ada.');
    const request = { id: randomUUID(), shareId: share.id, requestedAt: new Date(this.now()).toISOString(), ...(includeHistory ? { includeHistory: true, historyFrames: screenHistoryFrameAllowance(this.now() - Date.parse(share.startedAt)) } : {}) };
    const frame = await new Promise<SharedFrame>((resolve, reject) => {
      const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); this.pending.delete(request.id); };
      const abort = () => { cleanup(); reject(signal.reason); };
      const timer = setTimeout(() => { cleanup(); reject(new Error('A fresh screen frame was unavailable.')); }, this.timeout);
      this.pending.set(request.id, { request, resolve: frame => { cleanup(); resolve(frame); }, reject: error => { cleanup(); reject(error); } });
      signal.addEventListener('abort', abort, { once: true }); this.changed.emit('change');
    });
    signal.throwIfAborted();
    if (this.state()?.id !== share.id) throw new Error('Screen sharing stopped before observation completed.');
    return { share, frame };
  }
  deliver(frame: SharedFrame) {
    const entry = frame && this.pending.get(frame.requestId);
    if (!entry || this.state()?.id !== frame.shareId || entry.request.shareId !== frame.shareId) throw new Error('That screen observation is no longer pending.');
    const presented = Date.parse(frame.presentedAt), encoded = Date.parse(frame.encodedAt), requested = Date.parse(entry.request.requestedAt);
    if (!Number.isFinite(presented) || !Number.isFinite(encoded) || presented < requested || encoded < presented || encoded > this.now() + 1000 || this.now() - presented > this.timeout ||
      !Number.isInteger(frame.width) || !Number.isInteger(frame.height) || frame.width < 1 || frame.height < 1 || frame.width > 8192 || frame.height > 8192 ||
      typeof frame.jpeg !== 'string' || frame.jpeg.length > 12_000_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(frame.jpeg)) throw new Error('Invalid or stale screen frame.');
    const history = frame.history ?? [];
    if (!Array.isArray(history) || history.length > (entry.request.historyFrames ?? screenHistoryPolicy.maximumSamples) || history.length && !entry.request.includeHistory) throw new Error('Invalid screen history.');
    let previous = Date.parse(this.share!.startedAt) - 1;
    for (const prior of history) {
      const at = Date.parse(prior.presentedAt), encodedAt = Date.parse(prior.encodedAt);
      if (!Number.isFinite(at) || at <= previous || at >= presented || !Number.isFinite(encodedAt) || encodedAt < at || encodedAt > this.now() + 1000 ||
        !Number.isInteger(prior.width) || !Number.isInteger(prior.height) || prior.width < 1 || prior.height < 1 || prior.width > 8192 || prior.height > 8192) throw new Error('Invalid or stale screen history.');
      previous = at;
    }
    if ([...history, frame].reduce((sum, image) => sum + (typeof image.jpeg === 'string' ? image.jpeg.length : 12_000_001), 0) > 12_000_000) throw new Error('Screen history exceeds the image limit.');
    for (const image of [...history, frame]) {
      if (typeof image.jpeg !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(image.jpeg)) throw new Error('Invalid screen image.');
      const bytes = Buffer.from(image.jpeg, 'base64');
      if (bytes[0] !== 255 || bytes[1] !== 216 || bytes.at(-2) !== 255 || bytes.at(-1) !== 217) throw new Error('Invalid screen image.');
    }
    entry.resolve(frame);
  }
  fail(id: string, requestId: string) {
    const entry = this.pending.get(requestId);
    if (entry?.request.shareId === id) entry.reject(new Error('The selected screen is currently unavailable.'));
  }
}
