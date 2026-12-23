import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Select } from '../ui/Select';
import { DrawerFooter, SlideOverDrawer } from '../ui/SlideOverDrawer';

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

export function QuickAddBankAccountDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { showToast } = useToast();
  const qc = useQueryClient();
  const [form, setForm] = useState(EMPTY);
  const set = (patch: Partial<typeof EMPTY>) => setForm((p) => ({ ...p, ...patch }));

  useEffect(() => {
    if (open) setForm(EMPTY);
  }, [open]);

  const mutation = useMutation({
    mutationFn: () =>
      apiClient.post('/books/bank-accounts', {
        ...form,
        openingBalance: Number(form.openingBalance || 0),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['bank-accounts'] });
      showToast('success', 'Account added');
      onClose();
    },
    onError: (e) => showToast('error', 'Could not save', apiErrorMessage(e)),
  });

  return (
    <SlideOverDrawer open={open} onClose={onClose} title="Add Bank Details">
      <div className="space-y-4">
        <Input
          label="Account Name"
          required
          placeholder="HDFC Current A/c"
          value={form.accountName}
          onChange={(e) => set({ accountName: e.target.value })}
        />
        <Select label="Account Type" value={form.accountType} onChange={(e) => set({ accountType: e.target.value })}>
          <option value="bank">Bank Account</option>
          <option value="cash">Cash Account</option>
          <option value="upi">UPI</option>
        </Select>
        {form.accountType === 'bank' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Bank Name" value={form.bankName} onChange={(e) => set({ bankName: e.target.value })} />
            <Input
              label="Account Number"
              inputMode="numeric"
              value={form.accountNumber}
              onChange={(e) => set({ accountNumber: e.target.value })}
            />
            <Input
              label="IFSC Code"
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
          label="Opening Balance"
          type="number"
          step="0.01"
          value={form.openingBalance}
          onChange={(e) => set({ openingBalance: e.target.value })}
        />
        <DrawerFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={form.accountName.trim().length < 2}
            isLoading={mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            Save Account
          </Button>
        </DrawerFooter>
      </div>
    </SlideOverDrawer>
  );
}
