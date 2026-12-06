// =============================================================================
// VigaBSS 5.0 — the address blocks reserved for a contract
// =============================================================================
// A dedicated line (company, government, wholesale) has an IPv6 block of its
// own, reserved when the contract is created. This row shows it on the
// contract, so anyone can see who holds which block.
// =============================================================================
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '@/api/client';

interface Block { id: number; ip_address: string; prefix_len: number | null; type: string | null }

async function fetchBlocks(contractId: number): Promise<Block[]> {
  const res = await api.GET('/ip-assignments', { params: { query: { contract_id: contractId, limit: 20 } } });
  if (res.error) return [];
  return (res.data as { data?: Block[] } | undefined)?.data ?? [];
}

export function ContractAddressBlocks({ contractId }: { contractId: number }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['contract-address-blocks', contractId], queryFn: () => fetchBlocks(contractId) });
  const blocks = q.data ?? [];
  if (blocks.length === 0) return null;
  return (
    <div style={{ display: 'flex', gap: 8, padding: '0.6rem 0.9rem', margin: '0 0 0.75rem', fontSize: '0.9rem', border: '1px solid var(--border-color)', borderRadius: 8, background: 'var(--bg-card)' }}>
      <span style={{ color: 'var(--text-secondary)', minWidth: 140 }}>{t('contractAddress.reserved')}</span>
      <span style={{ fontFamily: 'monospace' }}>
        {blocks.map(b => (b.prefix_len && !b.ip_address.includes('/') ? `${b.ip_address}/${b.prefix_len}` : b.ip_address)).join(', ')}
      </span>
    </div>
  );
}
