import { useState } from 'react';

export type TimelineFrame = { src: string; at: string; sent: boolean };
const time = (at: string) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export function ScreenHistoryTimeline({ frames }: { frames: TimelineFrame[] }) {
  const [selected, setSelected] = useState<string>(), [preview, setPreview] = useState(false);
  if (!frames.length) return <div className="screen-history-empty" role="status">Collecting screen history…</div>;
  const found = selected ? frames.findIndex(frame => frame.at === selected) : -1, index = found >= 0 ? found : frames.length - 1, frame = frames[index]!;
  return <div className="screen-history" onMouseLeave={event => { if (!event.currentTarget.contains(document.activeElement)) setPreview(false); }}>
    <div className="screen-history-track">
      <div className="screen-history-ticks" aria-hidden="true">{frames.map((frame, index) => <i key={frame.at} data-sent={frame.sent} style={{ left: `${index / Math.max(1, frames.length - 1) * 100}%` }} />)}</div>
      <input type="range" aria-label="Screen history" aria-valuetext={`${time(frame.at)}, ${frame.sent ? 'sent to Ada' : 'captured locally'}`} min={0} max={Math.max(0, frames.length - 1)} value={index}
        onChange={event => { setSelected(frames[Number(event.target.value)]!.at); setPreview(true); }}
        onPointerMove={event => { const bounds = event.currentTarget.getBoundingClientRect(), fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)); setSelected(frames[Math.round(fraction * (frames.length - 1))]!.at); setPreview(true); }}
        onFocus={() => setPreview(true)} onBlur={() => setPreview(false)} />
      {preview && <div className="screen-history-preview"><img src={frame.src} alt={`Screen captured at ${time(frame.at)}`} draggable={false} /><span>{time(frame.at)}<small>{frame.sent ? 'Sent to Ada' : 'Captured locally'}</small></span></div>}
    </div>
    <div className="screen-history-times"><time dateTime={frames[0]!.at}>{time(frames[0]!.at)}</time><span>{frames.length} frames</span><time dateTime={frames.at(-1)!.at}>{time(frames.at(-1)!.at)}</time></div>
  </div>;
}
