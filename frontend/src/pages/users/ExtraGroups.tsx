// A person's additional user groups. Everyone has one main group, which says
// what kind of account it is; any others they hold only add permissions.
import { useTranslation } from 'react-i18next';

export interface PickableGroup { id: number; name: string; kind?: string | null; is_system?: boolean | number }
interface GroupedUser { group_id: number | null; role: string; extra_group_ids?: number[] | null }

// A login of one of these kinds is fenced to its own app, or reaches every
// organization: it is never combined with another group. The server refuses
// it too; this only keeps the choice off the form.
const SINGLE_ONLY = new Set(['super_admin', 'carrier', 'collector', 'reseller_admin']);
const isSingleOnly = (g: PickableGroup | undefined) => Boolean(g && g.is_system && SINGLE_ONLY.has(g.name));

type Translate = (key: string, options?: { defaultValue?: string }) => string;

// What a group is called on screen. The built-in groups keep their internal
// names (permission checks find them by name) and are shown by a friendly
// one: billing is "Office", noc_operator is "Network". A group an install
// made itself shows the name it was given.
export function groupName(g: { name: string; is_system?: boolean | number }, t: Translate): string {
  return g.is_system ? t(`userGroups.builtIn.${g.name}`, { defaultValue: g.name }) : g.name;
}

export function groupsById(groups: PickableGroup[], t?: Translate): Map<number, string> {
  return new Map(groups.map(g => [g.id, t ? groupName(g, t) : g.name]));
}

// The table's Group cell: the main group's name (the raw `role` text when the
// id is unknown: group deleted, or the list not loaded yet), then any
// additional groups.
export function groupLabel(user: GroupedUser, names: Map<number, string>): string {
  const main = user.group_id !== null && names.has(user.group_id) ? names.get(user.group_id) as string : user.role;
  const extras = (user.extra_group_ids ?? []).map(id => names.get(id)).filter(Boolean);
  return extras.length > 0 ? `${main} + ${extras.join(', ')}` : main;
}

export function sameIds(a: number[], b: number[]): boolean {
  return a.length === b.length && [...a].sort().join() === [...b].sort().join();
}

interface Props {
  groups: PickableGroup[];
  mainGroupId: number | null;
  selected: number[];
  onChange: (ids: number[]) => void;
}

export function ExtraGroupsPicker({ groups, mainGroupId, selected, onChange }: Props) {
  const { t } = useTranslation();
  const main = groups.find(g => g.id === mainGroupId);
  if (isSingleOnly(main)) return null;
  const choices = groups
    .filter(g => g.id !== mainGroupId && g.kind != null && !isSingleOnly(g))
    .map(g => ({ ...g, label: groupName(g, t as Translate) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  if (choices.length === 0) return null;
  const toggle = (id: number) => onChange(selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id]);
  return (
    <fieldset style={{ border: 0, padding: 0, margin: '0 0 12px' }}>
      <legend style={{ fontSize: '0.8rem', fontWeight: 600, marginBottom: 4, padding: 0 }}>{t('userList.extraGroups.label')}</legend>
      <div style={{ border: '1px solid var(--input-border)', borderRadius: 6, maxHeight: 140, overflowY: 'auto', padding: '6px 10px' }}>
        {choices.map(g => (
          <label key={g.id} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '3px 0', fontSize: '0.85rem' }}>
            <input type="checkbox" checked={selected.includes(g.id)} onChange={() => toggle(g.id)} />
            {g.label}
          </label>
        ))}
      </div>
      <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 4 }}>{t('userList.extraGroups.hint')}</div>
    </fieldset>
  );
}
