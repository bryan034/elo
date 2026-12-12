import { addDays } from '@/features/roadmap/roadmap-calendar';
import type { BusyTime } from '@/lib/api/calendars';

export type BusySpan = { start: number; end: number };

const MAX_DAYS = 370;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string) {
 let value = formatters.get(timeZone);
 if (!value) {
  value = new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  formatters.set(timeZone, value);
 }
 return value;
}

function localParts(instant: number, timeZone: string) {
 const parts = Object.fromEntries(formatter(timeZone).formatToParts(instant).map(part => [part.type, part.value]));
 return { date: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** Splits busy intervals into per-day minute spans in the given time zone, merging overlaps. */
export function busyByDay(busy: BusyTime[], timeZone: string) {
 const days = new Map<string, BusySpan[]>();
 for (const item of busy) {
  const from = Date.parse(item.start), to = Date.parse(item.end);
  if (!(to > from)) continue;
  const first = localParts(from, timeZone), last = localParts(to, timeZone);
  let date = first.date;
  for (let count = 0; count < MAX_DAYS && date <= last.date; count += 1, date = addDays(date, 1)) {
   const start = date === first.date ? first.minute : 0;
   const end = date === last.date ? last.minute : 1440;
   if (end > start) days.set(date, [...(days.get(date) ?? []), { start, end }]);
  }
 }
 for (const [date, spans] of days) days.set(date, mergeSpans(spans));
 return days;
}

function mergeSpans(spans: BusySpan[]) {
 const merged: BusySpan[] = [];
 for (const span of [...spans].sort((a, b) => a.start - b.start)) {
  const previous = merged.at(-1);
  if (previous && span.start <= previous.end) previous.end = Math.max(previous.end, span.end);
  else merged.push({ ...span });
 }
 return merged;
}

const clock = (minute: number) => `${String(Math.floor(minute / 60) % 24).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;

export function busyLabel(span: BusySpan) {
 return span.start === 0 && span.end === 1440 ? 'Busy all day' : `Busy ${clock(span.start)}–${span.end === 1440 ? '24:00' : clock(span.end)}`;
}
