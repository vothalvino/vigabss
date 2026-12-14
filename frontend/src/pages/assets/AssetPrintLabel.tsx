// =============================================================================
// An asset's label: a QR code of its code, with the name and tag, to print
// and stick on the equipment. Scan to find reads it back.
// =============================================================================
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '@/api/apiFetch';
import { styles } from '../crudStyles';
import { sty, Modal } from '../settings/shared';
import type { Asset } from './shared';

interface LabelData { barcode_payload: string; svg: string | null }

// Printing shows the label alone, at the top-left of the sheet or sticker.
const PRINT_CSS = `
@media print {
  body * { visibility: hidden !important; }
  .asset-label, .asset-label * { visibility: visible !important; }
  .asset-label { position: fixed; left: 0; top: 0; border: none !important; }
}`;

export function AssetLabel({ asset, onClose }: { asset: Asset; onClose: () => void }) {
  const { t } = useTranslation();
  const tk = (key: string) => t(`inventoryManagement.label.${key}`);
  const labelQ = useQuery({
    queryKey: ['inventory', 'asset-label', asset.id],
    queryFn: () => apiFetch<{ data: LabelData }>(`/assets/${asset.id}/barcode`),
  });
  const label = labelQ.data?.data;
  return (
    <Modal title={tk('title')} onClose={onClose}>
      <style>{PRINT_CSS}</style>
      {labelQ.isLoading && <p style={sty.muted}>{t('inventoryManagement.loading')}</p>}
      {labelQ.isError && <p role="alert" style={sty.errorText}>{t('inventoryManagement.loadError')}</p>}
      {label && (
        <>
          <div className="asset-label" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 10, border: '1px dashed var(--border)', borderRadius: 6, background: '#fff', color: '#000', width: 'fit-content' }}>
            {label.svg && <img alt={label.barcode_payload} width={110} height={110} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(label.svg)}`} />}
            <div style={{ fontFamily: 'sans-serif', lineHeight: 1.35 }}>
              <div style={{ fontWeight: 700, fontSize: 14, maxWidth: 220 }}>{asset.name}</div>
              {asset.asset_tag && <div style={{ fontSize: 12 }}>{asset.asset_tag}</div>}
              {asset.serial_number && <div style={{ fontSize: 11 }}>S/N {asset.serial_number}</div>}
              <div style={{ fontFamily: 'monospace', fontSize: 11 }}>{label.barcode_payload}</div>
            </div>
          </div>
          <p style={{ ...sty.hint, margin: '0.75rem 0 0' }}>{tk('hint')}</p>
        </>
      )}
      <div style={sty.modalFooter}>
        <button type="button" style={styles.btnSecondary} onClick={onClose}>{t('common.close')}</button>
        <button type="button" style={styles.btnPrimary} disabled={!label} onClick={() => window.print()}>{tk('print')}</button>
      </div>
    </Modal>
  );
}
