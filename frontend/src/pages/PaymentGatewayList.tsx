// =============================================================================
// VigaBSS 5.0 — Payment Gateways
// =============================================================================
// The page at /payment-gateways: the payment providers configured for the
// organization, and where they are added, edited, tested and removed. Secret
// keys are write-only: the list only says whether one is stored.
// =============================================================================

import { useTranslation } from 'react-i18next';
import { styles } from './crudStyles';
import { PaymentGatewaysTab } from './settings/PaymentGatewaysTab';

export function PaymentGatewayList() {
  const { t } = useTranslation();
  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={styles.pageTitle}>{t('ui.paymentGatewayList.paymentGateways')}</h1>
      </div>
      <div style={{ ...styles.tableCard, padding: '1.5rem' }}>
        <PaymentGatewaysTab />
      </div>
      <p style={{ ...styles.msg, textAlign: 'left', fontSize: '0.78rem', color: 'var(--text-muted)' }}>
        {t('ui.paymentGatewayList.gatewaySecretKeysAreEncrypted')}
      </p>
    </div>
  );
}
