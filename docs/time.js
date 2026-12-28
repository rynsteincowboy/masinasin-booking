// Bookings are stored as plain community-center clock time (date + hour), so
// "7 PM Tuesday" can never shift. The time zone is only used to know what time it is now.
export const TZ = globalThis.process?.env.TZ_NAME || 'America/Edmonton';
const HOUR = 3600e3;

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit',
});

/** The current local clock reading: { date, hour, ms } (ms is comparable with slotMs). */
export function localNow(at = new Date()) {
  const p = Object.fromEntries(fmt.formatToParts(at).map(x => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  return { date, hour: +p.hour, ms: slotMs(date, +p.hour) + +p.minute * 60e3 };
}

export const slotMs = (date, hour) => Date.parse(`${date}T00:00:00Z`) + hour * HOUR;
export const addDays = (date, n) => new Date(slotMs(date, n * 24)).toISOString().slice(0, 10);

export function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(s)) return false;
  const t = Date.parse(`${s}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

export const hourLabel = h => `${h % 12 || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`;
export const dateLabel = d => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-CA',
  { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });

/** Join back-to-back hours (across midnight too) into ranges. */
export function toRanges(rows) {
  const sorted = [...rows].sort((a, b) =>
    a.space.localeCompare(b.space) || slotMs(a.date, a.hour) - slotMs(b.date, b.hour));
  const out = [];
  for (const r of sorted) {
    const start = slotMs(r.date, r.hour), last = out.at(-1);
    if (last && last.space === r.space && last.series === (r.series_id ?? null) && last.endMs === start) {
      last.endMs += HOUR; last.ids.push(r.id);
    } else out.push({ space: r.space, series: r.series_id ?? null, date: r.date, hour: r.hour, startMs: start, endMs: start + HOUR, ids: [r.id] });
  }
  return out.sort((a, b) => a.startMs - b.startMs)
    .map(r => ({ ...r, hours: r.ids.length, endHour: (r.hour + r.ids.length) % 24 }));
}
export const weekday = d => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-CA', { timeZone: 'UTC', weekday: 'long' });
export const rangeLabel = r => `${dateLabel(r.date)}, ${hourLabel(r.hour)} to ${hourLabel(r.endHour)}`;
