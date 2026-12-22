import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ExtraGroupsPicker, groupLabel, groupName, groupsById, sameIds } from './ExtraGroups';

// Built-in groups are shown by a friendly name where one is translated.
const NAMES: Record<string, string> = { 'userGroups.builtIn.technician_lead': 'Technician lead' };
const t = (k: string, o?: { defaultValue?: string }) => NAMES[k] ?? o?.defaultValue ?? k;
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t }) }));

const GROUPS = [
  { id: 3, name: 'support', kind: 'support', is_system: 1 },
  { id: 19, name: 'technician_lead', kind: 'technician', is_system: 1 },
  { id: 6, name: 'super_admin', kind: 'admin', is_system: 1 },
  { id: 10, name: 'carrier', kind: 'readonly', is_system: 1 },
  { id: 20, name: 'carrier', kind: 'support', is_system: 0 },
  { id: 21, name: 'no kind', kind: null, is_system: 0 },
];

describe('ExtraGroupsPicker', () => {
  it('offers every ordinary group except the main one', () => {
    render(<ExtraGroupsPicker groups={GROUPS} mainGroupId={3} selected={[]} onChange={() => {}} />);
    expect(screen.getByLabelText('Technician lead')).toBeInTheDocument();
    // The custom group that only shares a fenced name is an ordinary group.
    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    expect(screen.queryByLabelText('support')).toBeNull();
    expect(screen.queryByLabelText('super_admin')).toBeNull();
    expect(screen.queryByLabelText('no kind')).toBeNull();
  });

  it('ticks and unticks', () => {
    const onChange = vi.fn();
    const { rerender } = render(<ExtraGroupsPicker groups={GROUPS} mainGroupId={3} selected={[]} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText('Technician lead'));
    expect(onChange).toHaveBeenLastCalledWith([19]);
    rerender(<ExtraGroupsPicker groups={GROUPS} mainGroupId={3} selected={[19]} onChange={onChange} />);
    expect(screen.getByLabelText('Technician lead')).toBeChecked();
    fireEvent.click(screen.getByLabelText('Technician lead'));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it('shows nothing for a login that stays single', () => {
    const { container } = render(<ExtraGroupsPicker groups={GROUPS} mainGroupId={10} selected={[]} onChange={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('groupLabel', () => {
  const names = groupsById(GROUPS);
  it('lists additional groups after the main one', () => {
    expect(groupLabel({ group_id: 3, role: 'support', extra_group_ids: [19] }, names)).toBe('support + technician_lead');
    expect(groupLabel({ group_id: 3, role: 'support', extra_group_ids: [] }, names)).toBe('support');
    expect(groupLabel({ group_id: 99, role: 'billing' }, names)).toBe('billing');
  });
});

it('sameIds ignores order', () => {
  expect(sameIds([19, 3], [3, 19])).toBe(true);
  expect(sameIds([19], [3, 19])).toBe(false);
});

describe('groupName', () => {
  it('shows a built-in group by its friendly name and a custom group by its own', () => {
    expect(groupName({ name: 'technician_lead', is_system: 1 }, t)).toBe('Technician lead');
    // No translation yet: the internal name.
    expect(groupName({ name: 'support', is_system: 1 }, t)).toBe('support');
    expect(groupName({ name: 'technician_lead', is_system: 0 }, t)).toBe('technician_lead');
    expect(groupsById([{ id: 19, name: 'technician_lead', is_system: 1 }], t).get(19)).toBe('Technician lead');
  });
});
