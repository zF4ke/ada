import type { CSSProperties } from 'react';
import './bar-slider.css';

export function BarSlider({ label, value, change, disabled = false }: { label: string; value: number; change(value: number): void; disabled?: boolean }) {
  const level = Math.max(0, Math.min(100, value));
  return <div className="bar-slider" data-disabled={disabled || undefined}>
    <div className="bar-slider-bars" aria-hidden="true">{Array.from({ length: 20 }, (_, index) => {
      const fill = Math.max(0, Math.min(1, level / 5 - index));
      return <span key={index} data-current={fill > 0 && level / 5 <= index + 1 || undefined} style={{ '--bar-fill': `${fill * 100}%` } as CSSProperties} />;
    })}</div>
    <input className="bar-slider-input" type="range" aria-label={label} aria-valuetext={`${level}%`} min={0} max={100} step={1} value={level} disabled={disabled} onChange={event => change(Number(event.target.value))} />
  </div>;
}
