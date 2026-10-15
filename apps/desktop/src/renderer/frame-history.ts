import { screenHistoryFrameAllowance, screenHistoryPolicy, type ScreenFrame } from '../../../../packages/protocol/src/screen-sharing.ts';

type Sample = { frame: ScreenFrame; signature: Uint8Array; sent: boolean };

/** Session-local visual history. Sampling does not upload frames or call a model. */
export class FrameHistory {
  private samples: Sample[] = [];
  private lastSignature?: Uint8Array;
  constructor(private readonly now = Date.now) {}
  changed(signature: Uint8Array) { return !this.lastSignature || distance(signature, this.lastSignature) >= 4; }
  private prune() {
    while (this.samples.length > screenHistoryPolicy.maximumSamples || this.samples.reduce((sum, item) => sum + item.frame.jpeg.length, 0) > screenHistoryPolicy.maximumBytes) {
      if (this.samples.length <= 2) { this.samples.shift(); continue; }
      let remove = 1, smallest = Infinity;
      for (let i = 1; i < this.samples.length - 1; i++) {
        const before = this.samples[i - 1]!, item = this.samples[i]!, after = this.samples[i + 1]!;
        const span = Date.parse(after.frame.presentedAt) - Date.parse(before.frame.presentedAt);
        const novelty = Math.min(distance(item.signature, before.signature), distance(item.signature, after.signature));
        const score = span * (1 + novelty / 64);
        if (score < smallest) { smallest = score; remove = i; }
      }
      this.samples.splice(remove, 1);
    }
  }
  add(frame: ScreenFrame, signature: Uint8Array, force = false) {
    if (!force && !this.changed(signature) || Date.parse(frame.presentedAt) > this.now() + 1000 || this.samples.some(item => item.frame.presentedAt === frame.presentedAt)) return false;
    if (!this.samples.length || Date.parse(frame.presentedAt) >= Date.parse(this.samples.at(-1)!.frame.presentedAt)) this.lastSignature = signature.slice();
    this.samples.push({ frame, signature: signature.slice(), sent: false });
    this.samples.sort((a, b) => Date.parse(a.frame.presentedAt) - Date.parse(b.frame.presentedAt));
    this.prune(); return true;
  }
  select(latest: ScreenFrame, signature: Uint8Array, allowance?: number, notBefore = -Infinity): ScreenFrame[] {
    const candidates = this.samples.filter(item => !item.sent && Date.parse(item.frame.presentedAt) >= notBefore && Date.parse(item.frame.presentedAt) < Date.parse(latest.presentedAt));
    if (!candidates.length) return [];
    const start = Date.parse(candidates[0]!.frame.presentedAt), end = Date.parse(latest.presentedAt);
    const selected: Sample[] = [], maximum = Math.min(screenHistoryPolicy.maximumSamples, allowance ?? screenHistoryFrameAllowance(end - start));
    let bytes = latest.jpeg.length + 2048;
    for (let bin = 0; bin < maximum; bin++) {
      const bucket = candidates.filter(item => Math.min(maximum - 1, Math.floor((Date.parse(item.frame.presentedAt) - start) / Math.max(1, end - start) * maximum)) === bin);
      const ranked = bucket.map(item => ({ item, novelty: distance(item.signature, signature) })).sort((a, b) => b.novelty - a.novelty);
      const choice = ranked.find(entry => entry.novelty >= 4 && bytes + entry.item.frame.jpeg.length + 256 <= screenHistoryPolicy.maximumUploadBytes);
      if (choice) { selected.push(choice.item); bytes += choice.item.frame.jpeg.length + 256; }
    }
    return selected.map(item => item.frame).sort((a, b) => Date.parse(a.presentedAt) - Date.parse(b.presentedAt));
  }
  acknowledge(presentedAt: string, frames?: ScreenFrame[]) {
    const exact = frames && new Set(frames.map(frame => frame.presentedAt));
    for (const item of this.samples) if (exact ? exact.has(item.frame.presentedAt) : Date.parse(item.frame.presentedAt) <= Date.parse(presentedAt)) item.sent = true;
  }
  timeline() { return this.samples.map(({ frame, sent }) => ({ src: `data:image/jpeg;base64,${frame.jpeg}`, at: frame.presentedAt, sent })); }
}
function distance(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return 255;
  let squared = 0; for (let i = 0; i < a.length; i++) squared += (a[i]! - b[i]!) ** 2;
  return Math.sqrt(squared / Math.max(1, a.length));
}
