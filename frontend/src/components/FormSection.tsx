// A titled group of form fields. A plain section is always shown; a
// collapsible one starts closed so a long form opens short, and shows a hint
// next to its title (for example how much of it is filled in).
import { useEffect, useState, type ReactNode } from 'react';

const titleStyle: React.CSSProperties = {
  fontSize: '0.78rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em',
  color: 'var(--text-secondary)',
};
const boxStyle: React.CSSProperties = {
  borderTop: '1px solid var(--border-color, #e5e7eb)', marginTop: 16, paddingTop: 12,
};

export function FormSection({
  title, hint, collapsible = false, defaultOpen = false, children,
}: {
  title: string;
  hint?: string;
  collapsible?: boolean;
  /** Collapsible only. Turning this on later also opens the section. */
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  useEffect(() => { if (defaultOpen) setOpen(true); }, [defaultOpen]);

  if (!collapsible) {
    return (
      <section style={boxStyle}>
        <div style={titleStyle}>{title}</div>
        {children}
      </section>
    );
  }
  return (
    <details style={boxStyle} open={open} onToggle={e => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary style={{ ...titleStyle, cursor: 'pointer' }}>
        {title}
        {hint && <span style={{ fontWeight: 500, textTransform: 'none', letterSpacing: 0, marginLeft: 8 }}>· {hint}</span>}
      </summary>
      {children}
    </details>
  );
}
