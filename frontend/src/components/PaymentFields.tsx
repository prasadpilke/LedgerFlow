/** How, when and into which account money was paid. Every form that takes a payment uses these fields. */

import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../providers/AuthProvider';
import { apiClient } from '../services/apiClient';
import type { PaymentRecord } from '../types/api';
import { todayIso } from '../utils/format';
import { Input } from './ui/Input';
import { Select } from './ui/Select';

export type PaymentMethod = PaymentRecord['paymentMethod'];

export interface PaymentDetails {
  date: string;
  method: PaymentMethod;
  /** Blank is the main account for that way of paying. */
  accountId: string;
  reference: string;
}

export const newPaymentDetails = (method: PaymentMethod = 'upi'): PaymentDetails => ({
  date: todayIso(),
  method,
  accountId: '',
  reference: '',
});

export const paymentPayload = (d: PaymentDetails) => ({
  paymentDate: d.date || undefined,
  paymentMethod: d.method,
  bankAccountId: d.accountId || undefined,
  referenceNumber: d.reference || undefined,
});

/** One key for one filled-in form, so a second press or a lost answer never saves the money twice. */
export const newSaveKey = (what: string) => `${what}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

interface AccountName {
  id: string;
  accountName: string;
  accountType: 'cash' | 'bank' | 'upi';
  isDefault: boolean;
}

/** Asks which account the money goes into or comes out of, when there is more than one to choose from. */
export function AccountChoice({
  method,
  value,
  onChange,
  moneyIn,
}: {
  method: string;
  value: string;
  onChange: (accountId: string) => void;
  moneyIn: boolean;
}) {
  const { activeOrg } = useAuth();
  const accountsQ = useQuery({
    queryKey: ['payment-accounts', activeOrg?.organizationId],
    queryFn: () => apiClient.get<{ items: AccountName[] }>('/payments/accounts'),
  });
  // The same order as the server uses when no account is sent.
  const kinds = method === 'cash' ? ['cash'] : method === 'upi' ? ['upi', 'bank'] : ['bank'];
  const fitting = kinds.flatMap((kind) => (accountsQ.data?.items ?? []).filter((a) => a.accountType === kind));
  if (fitting.length < 2) return null;

  return (
    <Select
      label={moneyIn ? 'Into which account?' : 'From which account?'}
      searchable={false}
      value={fitting.some((a) => a.id === value) ? value : fitting[0].id}
      onChange={(e) => onChange(e.target.value)}
    >
      {fitting.map((a) => (
        <option key={a.id} value={a.id}>
          {a.accountName}
        </option>
      ))}
    </Select>
  );
}

export function MethodOptions() {
  return (
    <>
      <option value="upi">UPI</option>
      <option value="cash">Cash</option>
      <option value="bank_transfer">Bank transfer</option>
      <option value="cheque">Cheque</option>
      <option value="card">Card</option>
    </>
  );
}

/** When and how money was paid, and the account it belongs to. */
export function PaymentFields({
  value,
  onChange,
  moneyIn,
}: {
  value: PaymentDetails;
  onChange: (value: PaymentDetails) => void;
  moneyIn: boolean;
}) {
  const set = (change: Partial<PaymentDetails>) => onChange({ ...value, ...change });
  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      <Input
        label="Date"
        type="date"
        required
        max={todayIso()}
        value={value.date}
        onChange={(e) => set({ date: e.target.value })}
      />
      <Select
        label="Paid by"
        searchable={false}
        value={value.method}
        onChange={(e) => set({ method: e.target.value as PaymentMethod, accountId: '' })}
      >
        {MethodOptions()}
        {/* Not offered any more, but some older payments have it. */}
        {value.method === 'other' && <option value="other">Other</option>}
      </Select>
      <AccountChoice
        method={value.method}
        moneyIn={moneyIn}
        value={value.accountId}
        onChange={(accountId) => set({ accountId })}
      />
      {value.method !== 'cash' && (
        <Input
          label={value.method === 'cheque' ? 'Cheque no. (optional)' : 'Reference no. (optional)'}
          maxLength={120}
          value={value.reference}
          onChange={(e) => set({ reference: e.target.value })}
        />
      )}
    </div>
  );
}
