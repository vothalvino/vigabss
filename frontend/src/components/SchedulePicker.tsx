// =============================================================================
// "How often" in plain words, stored as a cron expression
// =============================================================================
// Schedules are stored as five-field cron expressions. Staff choose hourly,
// daily, weekly or monthly and a time; the expression is built for them. An
// expression that fits none of those shapes stays editable as text under
// "Custom", so nothing an engineer set up is lost.
// =============================================================================

import { useId, useState } from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';

export type Frequency = 'hourly' | 'daily' | 'weekly' | 'monthly' | 'custom';
export interface ParsedSchedule { frequency: Frequency; minute: number; hour: number; weekday: number; day: number }

const isInt = (s: string, min: number, max: number) => /^\d{1,2}$/.test(s) && Number(s) >= min && Number(s) <= max;

/** Reads a cron expression into one of the plain shapes, or 'custom' when it is none of them. */
export function parseSchedule(cron: string | null | undefined): ParsedSchedule {
  const base: ParsedSchedule = { frequency: 'custom', minute: 0, hour: 8, weekday: 1, day: 1 };
  const f = (cron ?? '').trim().split(/\s+/);
  if (f.length !== 5 || !isInt(f[0], 0, 59) || f[3] !== '*') return base;
  const minute = Number(f[0]);
  if (f[1] === '*' && f[2] === '*' && f[4] === '*') return { ...base, frequency: 'hourly', minute };
  if (!isInt(f[1], 0, 23)) return base;
  const hour = Number(f[1]);
  if (f[2] === '*' && f[4] === '*') return { ...base, frequency: 'daily', minute, hour };
  if (f[2] === '*' && isInt(f[4], 0, 7)) return { ...base, frequency: 'weekly', minute, hour, weekday: Number(f[4]) % 7 };
  if (isInt(f[2], 1, 31) && f[4] === '*') return { ...base, frequency: 'monthly', minute, hour, day: Number(f[2]) };
  return base;
}

/** The cron expression for a plain shape. */
export function buildSchedule(p: ParsedSchedule): string {
  switch (p.frequency) {
    case 'hourly': return `${p.minute} * * * *`;
    case 'daily': return `${p.minute} ${p.hour} * * *`;
    case 'weekly': return `${p.minute} ${p.hour} * * ${p.weekday}`;
    case 'monthly': return `${p.minute} ${p.hour} ${p.day} * *`;
    default: return '';
  }
}

const two = (n: number) => String(n).padStart(2, '0');

/** A schedule in words for a list; an expression of no plain shape is shown as it is. */
export function describeSchedule(cron: string | null | undefined, t: TFunction): string {
  if (!cron) return '—';
  const p = parseSchedule(cron);
  const time = `${two(p.hour)}:${two(p.minute)}`;
  switch (p.frequency) {
    case 'hourly': return t('schedulePicker.describe.hourly', { minute: two(p.minute) });
    case 'daily': return t('schedulePicker.describe.daily', { time });
    case 'weekly': return t('schedulePicker.describe.weekly', { day: t(`schedulePicker.days.${p.weekday}`), time });
    case 'monthly': return t('schedulePicker.describe.monthly', { day: p.day, time });
    default: return cron;
  }
}

interface Props {
  value: string;
  onChange: (cron: string) => void;
  /** The form's own input style, so the picker matches the form it sits in. */
  inputStyle?: CSSProperties;
  labelStyle?: CSSProperties;
}

export function SchedulePicker({ value, onChange, inputStyle, labelStyle }: Props) {
  const { t } = useTranslation();
  const id = useId();
  const parsed = parseSchedule(value);
  // "Custom" is remembered while the text happens to read as a plain shape mid-edit.
  const [custom, setCustom] = useState(parsed.frequency === 'custom' && value.trim() !== '');
  const frequency: Frequency = custom ? 'custom' : parsed.frequency === 'custom' ? 'daily' : parsed.frequency;
  const shape: ParsedSchedule = { ...parsed, frequency };
  const set = (patch: Partial<ParsedSchedule>) => onChange(buildSchedule({ ...shape, ...patch }));
  const row: CSSProperties = { display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' };
  const cell: CSSProperties = { flex: '1 1 130px', minWidth: 120 };
  const lab: CSSProperties = { display: 'block', fontSize: '0.8rem', marginBottom: 3, ...labelStyle };
  const inp: CSSProperties = { width: '100%', boxSizing: 'border-box', ...inputStyle };

  return (
    <div>
      <div style={row}>
        <div style={cell}>
          <label htmlFor={`${id}-f`} style={lab}>{t('schedulePicker.howOften')}</label>
          <select id={`${id}-f`} style={inp} value={frequency}
            onChange={e => {
              const next = e.target.value as Frequency;
              setCustom(next === 'custom');
              if (next !== 'custom') onChange(buildSchedule({ ...shape, frequency: next }));
            }}>
            {(['hourly', 'daily', 'weekly', 'monthly', 'custom'] as const).map(f => <option key={f} value={f}>{t(`schedulePicker.frequency.${f}`)}</option>)}
          </select>
        </div>

        {frequency === 'hourly' && (
          <div style={cell}>
            <label htmlFor={`${id}-m`} style={lab}>{t('schedulePicker.minute')}</label>
            <input id={`${id}-m`} style={inp} type="number" min={0} max={59} value={shape.minute}
              onChange={e => set({ minute: Math.min(59, Math.max(0, Number(e.target.value) || 0)) })} />
          </div>
        )}

        {frequency === 'weekly' && (
          <div style={cell}>
            <label htmlFor={`${id}-d`} style={lab}>{t('schedulePicker.weekday')}</label>
            <select id={`${id}-d`} style={inp} value={shape.weekday} onChange={e => set({ weekday: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6, 0].map(d => <option key={d} value={d}>{t(`schedulePicker.days.${d}`)}</option>)}
            </select>
          </div>
        )}

        {frequency === 'monthly' && (
          <div style={cell}>
            <label htmlFor={`${id}-dom`} style={lab}>{t('schedulePicker.dayOfMonth')}</label>
            <input id={`${id}-dom`} style={inp} type="number" min={1} max={31} value={shape.day}
              onChange={e => set({ day: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })} />
          </div>
        )}

        {(frequency === 'daily' || frequency === 'weekly' || frequency === 'monthly') && (
          <div style={cell}>
            <label htmlFor={`${id}-t`} style={lab}>{t('schedulePicker.time')}</label>
            <input id={`${id}-t`} style={inp} type="time" value={`${two(shape.hour)}:${two(shape.minute)}`}
              onChange={e => { const [h, m] = e.target.value.split(':').map(Number); if (!Number.isNaN(h) && !Number.isNaN(m)) set({ hour: h, minute: m }); }} />
          </div>
        )}
      </div>

      {frequency === 'monthly' && shape.day > 28 && (
        <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{t('schedulePicker.shortMonths', { day: shape.day })}</p>
      )}

      {frequency === 'custom' && (
        <div style={{ marginTop: 8 }}>
          <label htmlFor={`${id}-c`} style={lab}>{t('schedulePicker.customLabel')}</label>
          <input id={`${id}-c`} style={{ ...inp, fontFamily: 'monospace' }} type="text" maxLength={100} value={value}
            onChange={e => onChange(e.target.value)} placeholder="0 2 * * *" />
          <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{t('schedulePicker.customHint')}</p>
        </div>
      )}
    </div>
  );
}
