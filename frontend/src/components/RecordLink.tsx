// A record shown by its name, linked to its own page.
//
// A list row names a client, contract, device or payment. This shows the name where it
// is known and the number where it is not, and links to the record's page only
// when the signed-in user may open that page: someone without the permission
// sees plain text, never a link that ends in "permission denied".

import { Link } from 'react-router-dom';
import { useAuth } from '@/auth/AuthContext';
import { can } from '@/auth/permissions';

const KINDS = {
  client: { path: '/clients', permission: 'clients.view' },
  contract: { path: '/contracts', permission: 'contracts.view' },
  device: { path: '/devices', permission: 'devices.view' },
  payment: { path: '/payments', permission: 'payments.view' },
} as const;

export type RecordKind = keyof typeof KINDS;

interface RecordLinkProps {
  kind: RecordKind;
  id: number | string | null | undefined;
  /** The record's name, when the page has it. */
  name?: string | null;
}

export function RecordLink({ kind, id, name }: RecordLinkProps) {
  const { user } = useAuth();
  if (id === null || id === undefined || id === '') return <>—</>;
  const text = name || `#${id}`;
  const { path, permission } = KINDS[kind];
  if (!can(user, permission)) return <>{text}</>;
  return (
    <Link to={`${path}/${id}`} style={{ color: 'var(--accent)', textDecoration: 'none' }}>
      {text}
    </Link>
  );
}
