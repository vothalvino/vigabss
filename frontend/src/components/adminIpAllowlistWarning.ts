// Warning for the install operator while the opt-in admin IP allowlist is off.
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '@/auth/AuthContext';
import { api } from '@/api/client';
import type { Warning } from './warningTypes';

interface AdminIpStatus {
  enabled: boolean;
  source: 'environment' | 'database' | 'none';
}

async function fetchStatus(): Promise<AdminIpStatus> {
  const get = api.GET as unknown as (
    path: string,
  ) => Promise<{ data?: unknown; error?: unknown }>;
  const response = await get('/security-admin/admin-ip-allowlist/status');
  if (response.error || !response.data) throw new Error('Failed to load admin IP allowlist status');
  return (response.data as { data: AdminIpStatus }).data;
}

export function useAdminIpAllowlistWarnings(): Warning[] {
  const { user } = useAuth();
  const { t } = useTranslation();
  const isInstallOperator = user?.is_install_operator === true;

  const { data: status } = useQuery<AdminIpStatus>({
    queryKey: ['admin-ip-allowlist-status', user?.organization_id],
    queryFn: fetchStatus,
    enabled: isInstallOperator,
    staleTime: 60 * 1000,
    retry: false,
  });

  if (!isInstallOperator || !status || status.enabled) return [];
  return [{
    id: 'admin-ip-allowlist',
    level: 'warning',
    title: t('adminIpAllowlistBanner.title'),
    text: t('adminIpAllowlistBanner.detail'),
    action: { to: '/security-access-control#admin-ip-allowlist', label: t('adminIpAllowlistBanner.action') },
  }];
}
