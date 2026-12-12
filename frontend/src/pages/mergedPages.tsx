// =============================================================================
// Pages that hold what used to be two pages, as tabs
// =============================================================================
// Each took in a page that showed the same records from another side. The old
// address redirects to the tab, and a tab needs the permission its page did.
// =============================================================================
import { useTranslation } from 'react-i18next';
import { InPageTabs } from '@/components/InPageTabs';
import { InventoryList } from './InventoryList';
import { InventoryMovements } from './inventory/InventoryMovements';
import { PaymentList } from './PaymentList';
import { PaymentTransactionList } from './PaymentTransactionList';
import { NocDashboard } from './NocDashboard';
import { NetworkHealthList } from './NetworkHealthList';

/** Stock items, and the ledger of every movement of that stock. */
export function InventoryPage() {
  const { t } = useTranslation();
  return (
    <InPageTabs label={t('nav.inventory')} tabs={[
      { id: 'items', label: t('pageTabs.items'), permissions: ['inventory.view'], render: () => <InventoryList /> },
      { id: 'movements', label: t('pageTabs.movements'), permissions: ['inventory.view'], render: () => <InventoryMovements /> },
    ]} />
  );
}

/** Payments received, and the raw gateway transactions behind them. */
export function PaymentsPage() {
  const { t } = useTranslation();
  return (
    <InPageTabs label={t('nav.payments')} tabs={[
      { id: 'payments', label: t('pageTabs.payments'), permissions: ['payments.view'], render: () => <PaymentList /> },
      { id: 'transactions', label: t('pageTabs.gatewayTransactions'), permissions: ['payment_transactions.view'], render: () => <PaymentTransactionList /> },
    ]} />
  );
}

/** The network right now, and its health day by day. */
export function NocPage() {
  const { t } = useTranslation();
  return (
    <InPageTabs label={t('nav.nocDashboard')} tabs={[
      { id: 'live', label: t('pageTabs.nocLive'), permissions: ['noc.view'], render: () => <NocDashboard /> },
      { id: 'history', label: t('pageTabs.nocHistory'), permissions: ['network_health.view'], render: () => <NetworkHealthList /> },
    ]} />
  );
}
