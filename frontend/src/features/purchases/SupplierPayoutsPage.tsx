import { MoneyPage } from '../payments/MoneyPage';

/** Money paid to suppliers and money they gave back. */
export function SupplierPayoutsPage({ initialMode = 'payouts' }: { initialMode?: 'payouts' | 'refunds' }) {
  return <MoneyPage side="supplier" startWithRefunds={initialMode === 'refunds'} />;
}
