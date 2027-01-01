import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useToast } from '../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../services/apiClient';
import { formatCurrency, todayIso } from '../utils/format';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Modal } from './ui/Modal';
import { Select } from './ui/Select';

/** What the money is. `into` is for money that comes into the account. */
const KINDS = {
  transfer: { label: 'To another account of mine', into: false },
  owner_in: { label: 'The owner puts money in', into: true },
  owner_out: { label: 'The owner takes money out', into: false },
  loan_in: { label: 'A loan comes in', into: true },
  loan_out: { label: 'A loan is paid back', into: false },
  gst_paid: { label: 'GST paid to the government', into: false },
} as const;

/** Money that is no sale, no purchase and no expense, such as cash taken to the bank. */
export function MoveMoneyForm({
  open,
  onClose,
  accounts,
  fromId,
  currency,
}: {
  open: boolean;
  onClose: () => void;
  accounts: Array<{ id: string; accountName: string; currentBalance: string }>;
  fromId: string;
  currency: string;
}) {
  const { showToast } = useToast();
  const qc = useQueryClient();
  const [kind, setKind] = useState<keyof typeof KINDS>('transfer');
  const [accountId, setAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayIso());
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!open) return;
    setKind(accounts.length > 1 ? 'transfer' : 'owner_in');
    setAccountId(fromId);
    setToAccountId('');
    setAmount('');
    setDate(todayIso());
    setNote('');
    // Only when it opens: the balances are loaded again while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const mutation = useMutation({
    mutationFn: () =>
      apiClient.post('/books/move-money', {
        kind,
        accountId,
        toAccountId: kind === 'transfer' ? toAccountId : undefined,
        amount: Number(amount),
        date,
        note: note || undefined,
      }),
    onSuccess: () => {
      // Balances, ledgers and statements all change.
      void qc.invalidateQueries();
      showToast('success', 'Saved in the books');
      onClose();
    },
    onError: (e) => showToast('error', 'Nothing was moved', apiErrorMessage(e)),
  });

  const { into } = KINDS[kind];
  const account = accounts.find((a) => a.id === accountId);
  const left = Number(account?.currentBalance ?? 0) - Number(amount || 0);

  return (
    <Modal open={open} onClose={onClose} title="Move money">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
      >
        <Select
          label="What is it?"
          searchable={false}
          value={kind}
          onChange={(e) => setKind(e.target.value as keyof typeof KINDS)}
        >
          {Object.entries(KINDS)
            .filter(([id]) => id !== 'transfer' || accounts.length > 1)
            .map(([id, k]) => (
              <option key={id} value={id}>
                {k.label}
              </option>
            ))}
        </Select>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select
            label={into ? 'Into' : 'From'}
            required
            searchable={false}
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.accountName}
              </option>
            ))}
          </Select>
          {kind === 'transfer' && (
            <Select
              label="To"
              required
              searchable={false}
              value={toAccountId}
              onChange={(e) => setToAccountId(e.target.value)}
            >
              <option value="">Choose an account</option>
              {accounts
                .filter((a) => a.id !== accountId)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.accountName}
                  </option>
                ))}
            </Select>
          )}
          <Input
            label="Amount"
            type="number"
            required
            min="0.01"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <Input
            label="On"
            type="date"
            required
            max={todayIso()}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        {!into && account && left < 0 && (
          <p className="text-sm text-status-warningText">
            {account.accountName} has {formatCurrency(account.currentBalance, currency)}, so it would go below zero.
          </p>
        )}
        <Input label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!Number(amount) || (kind === 'transfer' && !toAccountId)}
            isLoading={mutation.isPending}
          >
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
