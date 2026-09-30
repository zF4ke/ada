import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { ScheduleSpec } from '../../../../packages/protocol/src/schedules.ts';

const formatters = new Map<string, Intl.DateTimeFormat>();
function wallTime(instant: number, zone: string) {
  let formatter = formatters.get(zone);
  if (!formatter) { formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }); formatters.set(zone, formatter); }
  const parts = Object.fromEntries(formatter.formatToParts(instant).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
  return `${parts.year!.padStart(4, '0')}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`;
}
/** Return the earlier instant in an overlap. A nonexistent local time has no instant. */
export function localInstant(localTime: string, zone: string): number | undefined {
  const nominal = Date.parse(`${localTime}Z`), offsets = new Set<number>();
  for (const hours of [-48, -24, -12, 0, 12, 24, 48]) {
    const instant = nominal + hours * 3600000;
    offsets.add(Date.parse(`${wallTime(instant, zone)}Z`) - instant);
  }
  const matches = [...offsets].map(offset => nominal - offset).filter(instant => wallTime(instant, zone) === localTime).sort((a, b) => a - b);
  return matches[0];
}
export function firstDue(spec: ScheduleSpec) {
  const instant = localInstant(spec.localTime, spec.timeZone);
  if (instant === undefined) throw new CommandError('invalid_input', 'That local time does not exist because the clocks change. Ask the owner to choose another time.');
  return new Date(instant).toISOString();
}

/** Recurrence stays anchored to the requested wall clock and zone, including after a missed occurrence. */
export function nextDue(spec: ScheduleSpec, after: number): string | null {
  if (!spec.recurrence) return null;
  const start = Date.parse(`${spec.localTime}Z`), currentLocal = Date.parse(`${wallTime(after, spec.timeZone)}Z`);
  const { frequency, interval } = spec.recurrence;
  const anchor = new Date(start);
  let index = frequency === 'monthly'
    ? Math.max(0, Math.floor(((new Date(currentLocal).getUTCFullYear() - anchor.getUTCFullYear()) * 12 + new Date(currentLocal).getUTCMonth() - anchor.getUTCMonth()) / interval))
    : Math.max(0, Math.floor((currentLocal - start) / (86400000 * interval * (frequency === 'weekly' ? 7 : 1))));
  // Missing month days and clock-change gaps skip that occurrence instead of moving the requested time.
  for (;;) {
    const date = new Date(start);
    if (frequency === 'monthly') {
      date.setUTCDate(1); date.setUTCMonth(anchor.getUTCMonth() + index * interval); date.setUTCDate(anchor.getUTCDate());
      if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() > 9999) return null;
      const expectedMonth = ((anchor.getUTCMonth() + index * interval) % 12 + 12) % 12;
      if (date.getUTCMonth() !== expectedMonth) { index++; continue; }
    } else date.setUTCDate(anchor.getUTCDate() + index * interval * (frequency === 'weekly' ? 7 : 1));
    if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() > 9999) return null;
    const instant = localInstant(date.toISOString().slice(0, 19), spec.timeZone);
    if (instant !== undefined && instant > after) return new Date(instant).toISOString();
    index++;
  }
}
