// FE-10: DATE columns arrive as UTC-midnight ISO strings (or GraphQL epoch
// millis). Formatted in the browser's zone, a due date of 1 November showed
// as 31 October in Mexico, and the portal usage chart labelled bars with
// '01T00:00:00.000Z'. Vitest runs in UTC, which hid it; this file runs in
// Mexico City time.
import { describe, expect, it } from 'vitest';
import { formatDate, calendarDay, localToday } from '../dates';
import { fmtDate } from '@/pages/crudStyles';

process.env.TZ = 'America/Mexico_City';

describe('formatDate in America/Mexico_City', () => {
  it('the zone is really Mexico City here', () => {
    expect(new Date('2026-11-01T00:00:00.000Z').getDate()).toBe(31); // the bug's mechanism
  });

  it.each([
    ['2026-11-01T00:00:00.000Z', 'REST DATE column'],
    ['2026-11-01', 'date-only string'],
    [String(Date.UTC(2026, 10, 1)), 'GraphQL epoch millis'],
    [Date.UTC(2026, 10, 1), 'epoch number'],
  ] as Array<[string | number, string]>)('%s (%s) is 1 November', (value) => {
    expect(formatDate(value)).toBe(new Date(Date.UTC(2026, 10, 1)).toLocaleDateString('es-MX', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }));
    expect(formatDate(value)).toMatch(/^1 nov/);
  });

  it('a real moment is still shown in local time', () => {
    // 03:00 UTC on 1 November is the evening of 31 October in Mexico City.
    expect(formatDate('2026-11-01T03:00:00.000Z')).toMatch(/^31 oct/);
  });

  it('empty and unparseable values render a dash', () => {
    expect(formatDate(null)).toBe('—');
    expect(formatDate('')).toBe('—');
    expect(formatDate('not a date')).toBe('—');
  });

  it('calendarDay gives the date part for labels and inputs', () => {
    expect(calendarDay('2026-11-01T00:00:00.000Z')).toBe('2026-11-01');
    expect(calendarDay('2026-11-01')).toBe('2026-11-01');
    expect(calendarDay('2026-11-01T03:00:00.000Z')).toBe('2026-10-31');
  });
});

describe('page formatters', () => {
  it('the shared fmtDate shows a due date on its own day', () => {
    expect(fmtDate('2026-11-01T00:00:00.000Z')).toMatch(/^1 nov/);
  });
});

describe('localToday (BIL-34)', () => {
  it('is the local calendar day, not the UTC one', () => {
    // 19:00 on 31 March in a UTC-6 browser is already 1 April in UTC.
    const evening = new Date(2026, 2, 31, 19, 0, 0);
    expect(localToday(evening)).toBe('2026-03-31');
    expect(evening.toISOString().slice(0, 10)).toBe('2026-04-01');
  });
});

describe('moments with their time', () => {
  it('shows a moment to the second in the local zone, with the zone named', async () => {
    const { formatDateTime } = await import('../dates');
    // 17:25:31 UTC is 11:25:31 in Mexico City.
    const text = formatDateTime('2026-12-15T17:25:31.000Z');
    expect(text).toMatch(/15 dic 2026/);
    expect(text).toMatch(/11:25:31/);
    expect(text).toMatch(/GMT-6|CST/);
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('nonsense')).toBe('—');
  });

  it('names the local zone', async () => {
    const { localZoneName } = await import('../dates');
    expect(localZoneName('es-MX', new Date('2026-12-15T17:00:00Z'))).toMatch(/GMT-6|CST/);
  });

  it('a local day filter covers that whole day, as UTC moments', async () => {
    const { localDayBoundsUtc } = await import('../dates');
    expect(localDayBoundsUtc('2026-12-15')).toEqual({ start: '2026-12-15 06:00:00', end: '2026-12-16 05:59:59' });
    expect(localDayBoundsUtc('')).toBeNull();
    expect(localDayBoundsUtc('15/12/2026')).toBeNull();
  });
});
