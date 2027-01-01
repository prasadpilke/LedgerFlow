import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import { codeLabel, formatCurrency } from '../../utils/format';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { Slip, SlipFooter } from '../ui/Slip';

const EMPTY = {
  accountName: '',
  accountType: 'bank',
  bankName: '',
  accountNumber: '',
  ifscCode: '',
  branch: '',
  upiId: '',
  openingBalance: '0',
};

export interface EditableAccount {
  id: string;
  accountName: string;
  accountType: string;
  bankName: string | null;
  accountNumber: string | null;
  ifscCode: string | null;
  branch: string | null;
  upiId: string | null;
  currentBalance: string;
  isDefault: boolean;
}

/** Adds an account, or changes the one it is given. */
export function QuickAddBankAccountModal({
  open,
  onClose,
  account,
}: {
  open: boolean;
  onClose: () => void;
  account?: EditableAccount;
}) {
  const { showToast } = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState(EMPTY);
  const [isDefault, setIsDefault] = useState(false);
  const set = (patch: Partial<typeof EMPTY>) => setForm((p) => ({ ...p, ...patch }));

  useEffect(() => {
    if (!open) return;
    setForm(
      account
        ? {
            accountName: account.accountName,
            accountType: account.accountType,
            bankName: account.bankName ?? '',
            accountNumber: account.accountNumber ?? '',
            ifscCode: account.ifscCode ?? '',
            branch: account.branch ?? '',
            upiId: account.upiId ?? '',
            openingBalance: String(Number(account.currentBalance)),
          }
        : EMPTY,
    );
    setIsDefault(account?.isDefault ?? false);
    // Only when it opens, so a reload of the balances does not undo what is typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const mutation = useMutation({
    mutationFn: () => {
      const { openingBalance, ...details } = form;
      const balanceIsNew = !account || Number(openingBalance || 0) !== Number(account.currentBalance);
      const payload = {
        ...details,
        isDefault,
        ...(balanceIsNew && { openingBalance: Number(openingBalance || 0) }),
      };
      return account
        ? apiClient.put(`/books/bank-accounts/${account.id}`, payload)
        : apiClient.post('/books/bank-accounts', payload);
    },
    onSuccess: () => {
      // The name and the balance show on many pages.
      void qc.invalidateQueries();
      showToast('success', 'Account saved');
      onClose();
    },
    onError: (e) => showToast('error', 'The account was not saved', apiErrorMessage(e)),
  });

  return (
    <Slip
      open={open}
      onClose={onClose}
      title={account ? `Edit ${account.accountName}` : 'New account'}
      hint="A bank account, the cash box, or a UPI account."
      facts={[
        { label: 'Account', value: form.accountName },
        { label: 'Kind', value: codeLabel(form.accountType) },
        { label: 'Balance today', value: formatCurrency(form.openingBalance) },
      ]}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          mutation.mutate();
        }}
      >
        <Input
          label="What you call it"
          required
          placeholder="HDFC current account"
          value={form.accountName}
          onChange={(e) => set({ accountName: e.target.value })}
        />
        <Select label="Kind of account" searchable={false} value={form.accountType} onChange={(e) => set({ accountType: e.target.value })}>
          <option value="bank">Bank</option>
          <option value="cash">Cash</option>
          <option value="upi">UPI</option>
        </Select>
        {form.accountType === 'bank' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Bank name" value={form.bankName} onChange={(e) => set({ bankName: e.target.value })} />
            <Input
              label="Account number"
              inputMode="numeric"
              value={form.accountNumber}
              onChange={(e) => set({ accountNumber: e.target.value })}
            />
            <Input
              label="IFSC code"
              value={form.ifscCode}
              onChange={(e) => set({ ifscCode: e.target.value.toUpperCase() })}
            />
            <Input label="Branch" value={form.branch} onChange={(e) => set({ branch: e.target.value })} />
          </div>
        )}
        {form.accountType !== 'cash' && (
          <Input
            label="UPI ID"
            placeholder="business@upi"
            value={form.upiId}
            onChange={(e) => set({ upiId: e.target.value })}
          />
        )}
        <Input
          label="Balance today"
          description={account ? 'Change it only when the real balance is different.' : undefined}
          type="number"
          step="0.01"
          value={form.openingBalance}
          onChange={(e) => set({ openingBalance: e.target.value })}
        />
        {!account?.isDefault && (
          <label className="flex items-start gap-2.5 text-sm text-ink cursor-pointer">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
            />
            <span className="font-medium">Use it as the main account</span>
          </label>
        )}
        <SlipFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={form.accountName.trim().length < 2}
            isLoading={mutation.isPending}
          >
            Save account
          </Button>
        </SlipFooter>
      </form>
    </Slip>
  );
}
