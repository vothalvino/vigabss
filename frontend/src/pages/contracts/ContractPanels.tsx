// The panels the contract page shows under its header: the technology
// transition and the connection check. Kept together so the contract page
// mounts them with one line.
import { ContractNextBilling } from '@/components/ContractNextBilling';
import { ContractPromotionCard } from '@/components/promotions/InstallPromotion';
import { ContractAddressBlocks } from '@/components/ContractAddressBlocks';
import { can } from '@/auth/permissions';
import { useAuth } from '@/auth/AuthContext';
import { ContractTransition } from './ContractTransition';
import { ContractNetworkPath } from './ContractNetworkPath';

type TransitionProps = Parameters<typeof ContractTransition>[0];

export function ContractPanels(props: TransitionProps) {
  const { user } = useAuth();
  return (
    <>
      <ContractNextBilling contractId={props.contractId} />
      <ContractPromotionCard contractId={props.contractId} />
      <ContractAddressBlocks contractId={Number(props.contractId)} />
      <ContractTransition {...props} />
      {can(user, 'contracts.view') && <ContractNetworkPath contractId={props.contractId} canKeep={can(user, 'contracts.update')} />}
    </>
  );
}
