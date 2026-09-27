import type { ScreenFrame } from '../../../../packages/protocol/src/screen-sharing.ts';

type Sample = { frame: ScreenFrame; signature: Uint8Array };
/** Local, unsent visual observations. No model calls or uploads happen here. */
export class FrameHistory {
  private samples: Sample[] = [];
  private lastSignature?: Uint8Array;
  private sentThrough = 0;
  constructor(private readonly now = Date.now) {}
  private prune() {
    this.samples = this.samples.filter(item => Date.parse(item.frame.presentedAt) >= this.now() - 60000 && Date.parse(item.frame.presentedAt) > this.sentThrough);
    while (this.samples.length > 24 || this.samples.reduce((sum, item) => sum + item.frame.jpeg.length, 0) > 4_000_000) this.samples.shift();
  }
  add(frame: ScreenFrame, signature: Uint8Array) {
    this.prune();
    if (this.lastSignature && distance(signature, this.lastSignature) < 4) return;
    this.lastSignature = signature.slice();
    this.samples.push({ frame, signature: signature.slice() }); this.prune();
  }
  select(latest: ScreenFrame, signature: Uint8Array): ScreenFrame[] {
    this.prune();
    const candidates = this.samples.filter(item => Date.parse(item.frame.presentedAt) < Date.parse(latest.presentedAt));
    const selected: Sample[] = [];
    const start = candidates[0] ? Date.parse(candidates[0].frame.presentedAt) : 0;
    const end = Date.parse(latest.presentedAt);
    // Cover three time intervals, preferring a different scene within each interval.
    for (let bin = 0; bin < 3; bin++) {
      const bucket = candidates.filter(item => Math.min(2, Math.floor((Date.parse(item.frame.presentedAt) - start) / Math.max(1, end - start) * 3)) === bin);
      const ranked = bucket.map(item => ({ item, novelty: Math.min(distance(item.signature, signature), ...selected.map(other => distance(item.signature, other.signature))) })).sort((a,b) => b.novelty - a.novelty);
      if (ranked[0] && ranked[0].novelty >= 4) selected.push(ranked[0].item);
    }
    return selected.map(item => item.frame).sort((a,b) => Date.parse(a.presentedAt) - Date.parse(b.presentedAt));
  }
  acknowledge(presentedAt: string) { this.sentThrough = Math.max(this.sentThrough, Date.parse(presentedAt)); this.prune(); }
}
function distance(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return 255;
  let squared = 0; for (let i = 0; i < a.length; i++) squared += (a[i]! - b[i]!) ** 2;
  return Math.sqrt(squared / Math.max(1, a.length));
}
