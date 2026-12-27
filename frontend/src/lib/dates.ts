// =============================================================================
// Calendar dates from the API (FE-10)
// =============================================================================
// MySQL DATE columns (due_date, issue_date, payment_date, start_date, …)
// arrive as UTC-midnight ISO strings ('2026-11-01T00:00:00.000Z'), or as epoch
// milliseconds through GraphQL. `new Date(s).toLocaleDateString()` renders
// them in the browser's zone, so in Mexico (UTC-6) a due date of 1 November
// showed as 31 October, while the edit form (which slices the ISO string)
// showed the 1st. A date-only value, or one exactly at UTC midnight, is a
// calendar date and is formatted in UTC; anything else is a moment and is
// formatted locally.
// =============================================================================

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const UTC_MIDNIGHT = /^\d{4}-\d{2}-\d{2}T00:00:00(?:\.0+)?(?:Z|[+-]00:?00)$/;
const DAY_MS = 86_400_000;

const DEFAULT_OPTIONS: Intl.DateTimeFormatOptions = { year: 'numeric', month: 'short', day: 'numeric' };

function parse(value: string | number | Date): { date: Date; calendar: boolean } | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : { date: value, calendar: value.getTime() % DAY_MS === 0 };
  }
  if (typeof value === 'number' || /^\d{10,}$/.test(String(value).trim())) {
    const n = Number(value);
    const ms = n < 1e12 ? n * 1000 : n;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : { date, calendar: ms % DAY_MS === 0 };
  }
  const s = String(value).trim();
  if (DATE_ONLY.test(s)) return { date: new Date(`${s}T00:00:00Z`), calendar: true };
  const date = new Date(s);
  if (Number.isNaN(date.getTime())) return null;
  return { date, calendar: UTC_MIDNIGHT.test(s) };
}

/** Format an API date for display; calendar dates never shift a day. */
export function formatDate(
  value: string | number | Date | null | undefined,
  options: Intl.DateTimeFormatOptions = DEFAULT_OPTIONS,
  locale = 'es-MX',
): string {
  if (value === null || value === undefined || value === '') return '—';
  const parsed = parse(value);
  if (!parsed) return '—';
  return parsed.date.toLocaleDateString(locale, parsed.calendar ? { ...options, timeZone: 'UTC' } : options);
}

/** The YYYY-MM-DD of an API calendar date (for inputs and chart labels). */
export function calendarDay(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const parsed = parse(value);
  if (!parsed) return '';
  const d = parsed.date;
  if (parsed.calendar) return d.toISOString().slice(0, 10);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Today's calendar date in the browser's zone, YYYY-MM-DD (BIL-34). The
 * `new Date().toISOString().slice(0, 10)` default it replaces is the UTC day,
 * which in Mexico is tomorrow from 18:00, so an evening payment defaulted to
 * the next day.
 */
/**
 * A planned time that was typed in and stored as it stands on the clock, such
 * as a visit at 15:00. The API returns it as `2026-12-14T15:00:00.000Z`, but
 * the Z means nothing: it is 15:00 wherever it is read. Use this instead of
 * `new Date(value)`, which would move it by the reader's distance from UTC.
 */
export function wallClock(value: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(value ?? '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0)) : null;
}

export function localToday(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/**
 * A moment (created_at, logged at) with its time to the second, in the
 * browser's time zone, followed by that zone's short name: "15 dic 2026,
 * 11:25:31 GMT-6". The API stores and sends moments in UTC.
 */
export function formatDateTime(value: string | number | Date | null | undefined, locale = 'es-MX'): string {
  if (value === null || value === undefined || value === '') return '—';
  const parsed = parse(value);
  if (!parsed) return '—';
  return parsed.date.toLocaleString(locale, {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    timeZoneName: 'short',
  });
}

/**
 * A moment from the API as a datetime-local input shows it: the browser's
 * local time, 'YYYY-MM-DDTHH:MM'. localInputToUtc() goes the other way. Not
 * for a planned visit, which is stored as it stands on the clock (wallClock).
 */
export function utcToLocalInput(value: string | null | undefined): string {
  const date = new Date(value ?? '');
  if (Number.isNaN(date.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${localToday(date)}T${p(date.getHours())}:${p(date.getMinutes())}`;
}

/** What was typed in a datetime-local input, as UTC 'YYYY-MM-DD HH:MM:SS' for the API. */
export function localInputToUtc(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 19).replace('T', ' ');
}

/** The short name of the browser's time zone now, such as "GMT-6" or "CST". */
export function localZoneName(locale = 'es-MX', now: Date = new Date()): string {
  const part = new Intl.DateTimeFormat(locale, { timeZoneName: 'short' }).formatToParts(now).find((p) => p.type === 'timeZoneName');
  return part ? part.value : '';
}

/**
 * The UTC moments that bound a local calendar day, as 'YYYY-MM-DD HH:MM:SS':
 * what a "from"/"to" day filter sends for a column stored in UTC. The end is
 * the day's last second, so a "to" day includes that whole day.
 */
export function localDayBoundsUtc(day: string): { start: string; end: string } | null {
  if (!DATE_ONLY.test(day)) return null;
  const start = new Date(`${day}T00:00:00`);
  const end = new Date(`${day}T23:59:59`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  const sql = (d: Date) => d.toISOString().slice(0, 19).replace('T', ' ');
  return { start: sql(start), end: sql(end) };
}
