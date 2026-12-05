// One row of five buttons to choose the kind of client. Used at the top of the
// lead form and the client form, so the type is the first thing decided and
// the rest of the form can show only the fields that kind needs.
import { useTranslation } from 'react-i18next';
import { CLIENT_TYPES, type ClientType } from '@/lib/clientTypes';

export function ClientTypePicker({ value, onChange }: { value: string; onChange: (next: ClientType) => void }) {
  const { t } = useTranslation();
  const chosen = CLIENT_TYPES.find(name => name === value);
  return (
    <div>
      <div role="radiogroup" aria-label={t('clientTypes.label')} style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {CLIENT_TYPES.map(name => {
          const on = name === value;
          return (
            <button
              key={name}
              type="button"
              role="radio"
              aria-checked={on}
              title={t(`clientTypes.${name}.help`)}
              onClick={() => onChange(name)}
              style={{
                padding: '6px 12px', borderRadius: 999, cursor: 'pointer', fontSize: '0.85rem', fontWeight: 600,
                border: `1px solid ${on ? 'var(--accent)' : 'var(--border-strong)'}`,
                background: on ? 'var(--accent)' : 'var(--bg-card)',
                color: on ? '#fff' : 'var(--text-secondary)',
              }}
            >
              {t(`clientTypes.${name}.name`)}
            </button>
          );
        })}
      </div>
      {chosen && (
        <p style={{ margin: '6px 0 0', fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
          {t(`clientTypes.${chosen}.help`)}
        </p>
      )}
    </div>
  );
}
