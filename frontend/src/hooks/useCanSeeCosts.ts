import { useAuth } from '../providers/AuthProvider';

/** Staff who neither buy nor read reports are not shown what the goods cost (backend: canViewProductCosts). */
export function useCanSeeCosts(): boolean {
  const { hasPermission } = useAuth();
  return hasPermission('purchase_bills:view', 'purchase_orders:view', 'reports:view');
}
