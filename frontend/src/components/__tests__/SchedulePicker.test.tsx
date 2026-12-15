// A schedule is chosen in plain words and stored as the cron expression the
// server runs; an expression of no plain shape stays editable as text.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import i18n from '@/i18n';
import { SchedulePicker, parseSchedule, buildSchedule, describeSchedule } from '../SchedulePicker';

function Harness({ initial, onChange }: { initial: string; onChange: (v: string) => void }) {
  const [value, setValue] = useState(initial);
  return <SchedulePicker value={value} onChange={v => { setValue(v); onChange(v); }} />;
}

describe('reading and writing schedules', () => {
  it.each([
    ['15 * * * *', 'hourly'], ['0 2 * * *', 'daily'], ['30 8 * * 1', 'weekly'], ['0 6 15 * *', 'monthly'],
    ['*/5 * * * *', 'custom'], ['0 2 * * 1-5', 'custom'], ['0 2 1 1 *', 'custom'], ['', 'custom'],
  ])('%s is %s', (cron, frequency) => {
    expect(parseSchedule(cron).frequency).toBe(frequency);
  });

  it('writes back the expression it read', () => {
    for (const cron of ['15 * * * *', '0 2 * * *', '30 8 * * 1', '0 6 15 * *']) expect(buildSchedule(parseSchedule(cron))).toBe(cron);
  });

  it('treats weekday 7 as Sunday', () => {
    expect(parseSchedule('0 9 * * 7').weekday).toBe(0);
  });

  it('describes a schedule in words, and leaves an unusual one as it is', async () => {
    await i18n.changeLanguage('en');
    const t = i18n.t.bind(i18n);
    expect(describeSchedule('0 2 * * *', t)).toBe('Every day at 02:00');
    expect(describeSchedule('30 8 * * 1', t)).toBe('Every Monday at 08:30');
    expect(describeSchedule('0 6 15 * *', t)).toBe('Day 15 of every month at 06:00');
    expect(describeSchedule('15 * * * *', t)).toBe('Every hour, at minute 15');
    expect(describeSchedule('*/5 * * * *', t)).toBe('*/5 * * * *');
    expect(describeSchedule(null, t)).toBe('—');
  });
});

describe('the picker', () => {
  it('turns a weekly choice into its expression', () => {
    const onChange = vi.fn();
    render(<Harness initial="0 2 * * *" onChange={onChange} />);
    expect(screen.getByLabelText('How often')).toHaveValue('daily');
    fireEvent.change(screen.getByLabelText('How often'), { target: { value: 'weekly' } });
    expect(onChange).toHaveBeenLastCalledWith('0 2 * * 1');
    fireEvent.change(screen.getByLabelText('Day of the week'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '18:45' } });
    expect(onChange).toHaveBeenLastCalledWith('45 18 * * 5');
  });

  it('keeps an unusual expression under Custom, still editable', () => {
    const onChange = vi.fn();
    render(<Harness initial="*/5 * * * *" onChange={onChange} />);
    expect(screen.getByLabelText('How often')).toHaveValue('custom');
    expect(screen.getByLabelText('Schedule expression')).toHaveValue('*/5 * * * *');
    fireEvent.change(screen.getByLabelText('Schedule expression'), { target: { value: '*/10 * * * *' } });
    expect(onChange).toHaveBeenLastCalledWith('*/10 * * * *');
    fireEvent.change(screen.getByLabelText('How often'), { target: { value: 'monthly' } });
    expect(onChange).toHaveBeenLastCalledWith('0 8 1 * *');
    expect(screen.queryByLabelText('Schedule expression')).toBeNull();
  });
});
