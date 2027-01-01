import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { MoveMoneyForm } from '../../components/MoveMoneyForm';
import { QuickAddBankAccountModal, type EditableAccount } from '../../components/quick-add';
import { Button } from '../../components/ui/Button';
import { Card, Facts, PageHeader, Sheet, Sums } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { DateRange } from '../../components/ui/DateRange';
import { Input } from '../../components/ui/Input';
import { Line, LineField, Lines } from '../../components/ui/Lines';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { Choice } from '../../components/ui/Tabs';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Customer, PaginationMeta, Supplier } from '../../types/api';
import { saveCsv } from '../../utils/csv';
import { codeLabel, formatCurrency, formatDate, isoDaysAfter, todayIso } from '../../utils/format';
import { OrgSettingsPage, useSaveSettings } from '../settings/OrgSettingsPage';

// ---------------------------------------------------------------------------
// 1. PARTY & CASH LEDGERS
// ---------------------------------------------------------------------------

interface LedgerRow {
  date: string;
  voucherNumber: string;
  type: string;
  particulars: string;
  debit: string;
  credit: string;
  balance: string;
  balanceType: 'Dr' | 'Cr';
}

const ENTRY_KINDS: Record<string, string> = {
  bill: 'Bill',
  note: 'Goods returned',
  payment: 'Payment',
  refund: 'Refund',
  tds: 'TDS',
  expense: 'Expense',
  journal: 'Journal entry',
};

/** What an entry is, and what was written with it. */
const describeEntry = ({ type, particulars }: LedgerRow) =>
  [ENTRY_KINDS[type] ?? codeLabel(type), particulars].filter(Boolean).join(', ');

export function PartyLedgersPage() {
  const { activeOrg } = useAuth();
  const currency = activeOrg?.currency || 'INR';

  const [partyType, setPartyType] = useState<'customer' | 'supplier' | 'cash' | 'bank'>('customer');
  const [partyId, setPartyId] = useState('');
  const [fromDate, setFromDate] = useState(`${todayIso().slice(0, 7)}-01`);
  const [toDate, setToDate] = useState(todayIso());

  const customersQ = useQuery({
    queryKey: ['ledger-customers', activeOrg?.organizationId],
    queryFn: () => apiClient.getAll<Customer>('/customers'),
    enabled: partyType === 'customer',
  });

  const suppliersQ = useQuery({
    queryKey: ['ledger-suppliers', activeOrg?.organizationId],
    queryFn: () => apiClient.getAll<Supplier>('/suppliers'),
    enabled: partyType === 'supplier',
  });

  const bankQ = useQuery({
    queryKey: ['ledger-banks', activeOrg?.organizationId],
    queryFn: () =>
      apiClient.get<{ items: Array<{ id: string; accountName: string; accountType: string }> }>('/books/bank-accounts'),
    enabled: partyType === 'cash' || partyType === 'bank',
  });

  const canFetch = partyType === 'cash' || partyType === 'bank' || Boolean(partyId);
  const ledgerQ = useQuery({
    queryKey: ['party-ledger', partyType, partyId, fromDate, toDate, activeOrg?.organizationId],
    queryFn: () => {
      const p = new URLSearchParams({ partyType, fromDate, toDate });
      if (partyId) p.set('partyId', partyId);
      return apiClient.get<{
        partyName: string;
        openingBalance: string;
        openingType: 'Dr' | 'Cr';
        closingBalance: string;
        closingType: 'Dr' | 'Cr';
        rows: LedgerRow[];
      }>(`/books/ledger?${p.toString()}`);
    },
    enabled: canFetch,
  });

  const downloadCsv = () => {
    if (!ledgerQ.data) return;
    const { partyName, rows, openingBalance, openingType, closingBalance, closingType } = ledgerQ.data;
    saveCsv(`ledger ${partyName} ${fromDate} to ${toDate}`, [
      ['Date', 'Entry no.', 'What it is', 'Debit', 'Credit', 'Balance', 'Dr or Cr'],
      [fromDate, '', 'At the start', '', '', openingBalance, openingType],
      ...rows.map((r) => [r.date, r.voucherNumber, describeEntry(r), r.debit, r.credit, r.balance, r.balanceType]),
      [toDate, '', 'At the end', '', '', closingBalance, closingType],
    ]);
  };

  const isParty = partyType === 'customer' || partyType === 'supplier';
  const inWords = (amount: string, side: 'Dr' | 'Cr') => {
    const money = formatCurrency(amount, currency);
    if (Number(amount) === 0) return money;
    if (isParty) return `${money}, ${side === 'Dr' ? 'they owe you' : 'you owe them'}`;
    return side === 'Dr' ? money : `${money} short`;
  };

  const columns: ColumnDef<LedgerRow>[] = [
    {
      key: 'voucherNumber',
      header: 'Entry',
      render: (r) => (
        <>
          <span className="font-semibold">{r.voucherNumber}</span>
          <span className="block text-ink-secondary whitespace-normal">{describeEntry(r)}</span>
        </>
      ),
    },
    { key: 'date', header: 'Date', render: (r) => formatDate(r.date) },
    {
      key: 'debit',
      header: 'Debit',
      align: 'right',
      render: (r) => (Number(r.debit) > 0 ? formatCurrency(r.debit, currency) : '-'),
    },
    {
      key: 'credit',
      header: 'Credit',
      align: 'right',
      render: (r) => (Number(r.credit) > 0 ? formatCurrency(r.credit, currency) : '-'),
    },
    {
      key: 'balance',
      header: 'Balance',
      align: 'right',
      render: (r) => (
        <span className="font-semibold">
          {formatCurrency(r.balance, currency)} {r.balanceType}
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ledgers"
        subtitle="Every entry in one account, with the balance after each. Pick a customer, a supplier, cash or bank."
        actions={
          <div className="flex gap-2 no-print">
            <Button variant="secondary" disabled={!ledgerQ.data} onClick={downloadCsv}>
              Download CSV
            </Button>
            <Button variant="secondary" disabled={!ledgerQ.data} onClick={() => window.print()}>
              Print
            </Button>
          </div>
        }
      />

      <Card className="p-4 flex flex-wrap items-end gap-3 no-print">
        <Choice
          label="Whose account?"
          className="w-full sm:w-auto"
          options={[
            { id: 'customer', label: 'Customer' },
            { id: 'supplier', label: 'Supplier' },
            { id: 'cash', label: 'Cash' },
            { id: 'bank', label: 'Bank' },
          ]}
          value={partyType}
          onChange={(type) => {
            setPartyType(type);
            setPartyId('');
          }}
        />
        <div className="flex-1 min-w-[14rem]">
          <Select aria-label="Account" value={partyId} onChange={(e) => setPartyId(e.target.value)}>
            <option value="">
              {partyType === 'customer'
                ? 'Choose a customer'
                : partyType === 'supplier'
                  ? 'Choose a supplier'
                  : 'Main account'}
            </option>
            {partyType === 'customer' &&
              (customersQ.data?.items ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            {partyType === 'supplier' &&
              (suppliersQ.data?.items ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            {!isParty &&
              (bankQ.data?.items ?? [])
                .filter((b) => (partyType === 'cash' ? b.accountType === 'cash' : b.accountType !== 'cash'))
                .map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.accountName}
                  </option>
                ))}
          </Select>
        </div>
        <DateRange
          from={fromDate}
          to={toDate}
          onChange={(from, to) => {
            setFromDate(from);
            setToDate(to);
          }}
        />
      </Card>

      {ledgerQ.data ? (
        <Sheet title={ledgerQ.data.partyName}>
          <div className="p-4">
            <p className="hidden print:block mb-2 text-lg font-semibold">{activeOrg?.organizationName}</p>
            <Facts
              items={[
                { label: 'Dates', value: `${formatDate(fromDate)} to ${formatDate(toDate)}` },
                {
                  label: 'At the start',
                  value: inWords(ledgerQ.data.openingBalance, ledgerQ.data.openingType),
                },
                {
                  label: 'At the end',
                  value: inWords(ledgerQ.data.closingBalance, ledgerQ.data.closingType),
                },
              ]}
            />
          </div>
          <DataTable
            bare
            columns={columns}
            data={ledgerQ.data.rows}
            rowKey={(r) => `${r.type}-${r.voucherNumber}-${r.date}-${r.balance}`}
            emptyTitle="No entries between these dates"
            emptyMessage="Choose an earlier first date to see older ones."
          />
        </Sheet>
      ) : (
        <Card className="p-8 text-center text-sm text-ink-secondary">
          {ledgerQ.isError
            ? apiErrorMessage(ledgerQ.error)
            : canFetch
              ? 'Opening the account'
              : `Choose a ${partyType} above to see their account.`}
        </Card>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. BANK ACCOUNTS & RECONCILIATION
// ---------------------------------------------------------------------------

interface BankEntry {
  transaction_type: 'payment' | 'expense' | 'journal';
  transaction_id: string;
  reference_number: string;
  tx_date: string;
  debit_in: string;
  credit_out: string;
  mode: string;
  description: string;
  reconciled_at: string | null;
}

export function BankAccountsPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const currency = activeOrg?.currency || 'INR';

  const [selectedId, setSelectedId] = useState<string>('');
  const [form, setForm] = useState<'new' | 'edit' | 'move' | 'close' | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [onStatement, setOnStatement] = useState('');

  const accountsQ = useQuery({
    queryKey: ['bank-accounts', activeOrg?.organizationId],
    queryFn: () =>
      apiClient.get<{ items: EditableAccount[] }>('/books/bank-accounts'),
  });

  const activeId = selectedId || accountsQ.data?.items[0]?.id || '';

  const txQ = useQuery({
    queryKey: ['bank-tx', activeId, page, search, onlyOpen, fromDate, toDate],
    queryFn: () => {
      const p = new URLSearchParams({ page: String(page), limit: '25', onlyOpen: String(onlyOpen) });
      if (search) p.set('search', search);
      if (fromDate) p.set('fromDate', fromDate);
      if (toDate) p.set('toDate', toDate);
      return apiClient.get<{
        account: { tickedBalance: string };
        transactions: BankEntry[];
        pagination: PaginationMeta;
      }>(`/books/bank-accounts/${activeId}/transactions?${p.toString()}`);
    },
    enabled: Boolean(activeId),
    placeholderData: keepPreviousData,
  });

  const closeMutation = useMutation({
    mutationFn: () => apiClient.delete(`/books/bank-accounts/${activeId}`),
    onSuccess: () => {
      void qc.invalidateQueries();
      showToast('success', 'Account closed');
      setSelectedId('');
      setForm(null);
    },
    onError: (e) => {
      setForm(null);
      showToast('error', 'The account was not closed', apiErrorMessage(e));
    },
  });

  const reconcileMutation = useMutation({
    mutationFn: (tx: { type: 'payment' | 'expense' | 'journal'; id: string; reconciled: boolean }) =>
      apiClient.post('/books/bank-reconciliations', {
        bankAccountId: activeId,
        transactionType: tx.type,
        transactionId: tx.id,
        reconciled: tx.reconciled,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bank-tx'] }),
    onError: (e) => showToast('error', 'The tick was not saved', apiErrorMessage(e)),
  });

  const accounts = accountsQ.data?.items ?? [];
  const active = accounts.find((b) => b.id === activeId);
  const canTick = hasPermission('bank_accounts:edit');
  const ticked = txQ.data?.account.tickedBalance ?? '0';
  const difference = Number(onStatement || 0) - Number(ticked);

  const columns: ColumnDef<BankEntry>[] = [
    {
      key: 'description',
      header: 'Entry',
      render: (t) => (
        <>
          <span className="font-semibold whitespace-normal">{t.description}</span>
          <span className="block text-ink-secondary">{t.reference_number}</span>
        </>
      ),
    },
    { key: 'tx_date', header: 'Date', render: (t) => formatDate(t.tx_date) },
    {
      key: 'debit_in',
      header: 'Money in',
      align: 'right',
      render: (t) => (Number(t.debit_in) > 0 ? formatCurrency(t.debit_in, currency) : '-'),
    },
    {
      key: 'credit_out',
      header: 'Money out',
      align: 'right',
      render: (t) => (Number(t.credit_out) > 0 ? formatCurrency(t.credit_out, currency) : '-'),
    },
    {
      key: 'reconciled_at',
      header: 'On the statement',
      align: 'center',
      render: (t) => (
        <input
          type="checkbox"
          className="h-5 w-5 align-middle"
          aria-label={`${t.reference_number} is on the bank statement`}
          checked={Boolean(t.reconciled_at)}
          disabled={!canTick || (reconcileMutation.isPending && reconcileMutation.variables?.id === t.transaction_id)}
          onChange={(e) =>
            reconcileMutation.mutate({
              type: t.transaction_type,
              id: t.transaction_id,
              reconciled: e.target.checked,
            })
          }
        />
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Bank accounts"
        subtitle="Your bank, cash and UPI accounts. Tick each entry you can also see on the bank statement."
        actions={
          <div className="flex flex-wrap gap-2">
            {canTick && accounts.length > 0 && (
              <Button variant="secondary" onClick={() => setForm('move')}>
                <ArrowRightLeft className="h-4 w-4" strokeWidth={1.75} />
                Move money
              </Button>
            )}
            {hasPermission('bank_accounts:create') && (
              <Button onClick={() => setForm('new')}>
                <Plus className="h-4 w-4" />
                New account
              </Button>
            )}
          </div>
        }
      />

      {accountsQ.isError && <p className="text-sm text-status-errorText">{apiErrorMessage(accountsQ.error)}</p>}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {accounts.map((b) => (
          <button
            key={b.id}
            type="button"
            aria-pressed={activeId === b.id}
            onClick={() => {
              setSelectedId(b.id);
              setPage(1);
              setOnStatement('');
            }}
            className={`text-left p-4 rounded-md border bg-surface transition-colors ${
              activeId === b.id ? 'border-brand ring-1 ring-brand' : 'border-line hover:border-line-strong'
            }`}
          >
            <span className="block text-sm font-semibold text-ink">{b.accountName}</span>
            <span className="block text-sm text-ink-secondary">
              {[b.bankName || codeLabel(b.accountType), b.accountNumber, b.isDefault && 'main account']
                .filter(Boolean)
                .join(', ')}
            </span>
            <span className="block mt-2 text-xl font-semibold text-ink">
              {formatCurrency(b.currentBalance, currency)}
            </span>
          </button>
        ))}
      </div>

      {active && (
        <Sheet
          title={`Entries in ${active.accountName}`}
          action={
            canTick && (
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setForm('edit')}>
                  Edit account
                </Button>
                {accounts.length > 1 && (
                  <Button size="sm" variant="ghost" onClick={() => setForm('close')}>
                    Close account
                  </Button>
                )}
              </div>
            )
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-b border-line p-4">
            <Input
              label="Balance on the bank statement"
              type="number"
              step="0.01"
              value={onStatement}
              onChange={(e) => setOnStatement(e.target.value)}
            />
            <div className="text-sm">
              <p className="text-ink-secondary">Balance of the ticked entries</p>
              <p className="mt-2 text-lg font-semibold">{formatCurrency(ticked, currency)}</p>
            </div>
            {onStatement !== '' && (
              <div className="text-sm">
                <p className="text-ink-secondary">Difference</p>
                <p
                  className={`mt-2 text-lg font-semibold ${
                    Math.abs(difference) < 0.005 ? 'text-status-successText' : 'text-status-errorText'
                  }`}
                >
                  {Math.abs(difference) < 0.005 ? 'None, it fits' : formatCurrency(Math.abs(difference), currency)}
                </p>
              </div>
            )}
          </div>
          <DataTable
            bare
            columns={columns}
            data={txQ.data?.transactions ?? []}
            rowKey={(t) => `${t.transaction_type}-${t.transaction_id}`}
            isLoading={txQ.isLoading}
            error={txQ.isError ? apiErrorMessage(txQ.error) : null}
            emptyTitle={onlyOpen ? 'Everything is ticked' : 'No entries here'}
            emptyMessage="Payments, expenses and money you move show up here."
            search={search}
            onSearchChange={(v) => {
              setSearch(v);
              setPage(1);
            }}
            searchPlaceholder="Search entry or name"
            pagination={txQ.data?.pagination}
            onPageChange={setPage}
            filters={
              <div className="flex flex-wrap items-center gap-3">
                <DateRange
                  canBeEmpty
                  from={fromDate}
                  to={toDate}
                  onChange={(from, to) => {
                    setFromDate(from);
                    setToDate(to);
                    setPage(1);
                  }}
                />
                <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyOpen}
                    onChange={(e) => {
                      setOnlyOpen(e.target.checked);
                      setPage(1);
                    }}
                  />
                  Only not ticked
                </label>
              </div>
            }
          />
        </Sheet>
      )}

      <MoveMoneyForm
        open={form === 'move'}
        onClose={() => setForm(null)}
        accounts={accounts}
        fromId={activeId}
        currency={currency}
      />
      <ConfirmDialog
        open={form === 'close'}
        onClose={() => setForm(null)}
        onConfirm={() => closeMutation.mutate()}
        title={`Close ${active?.accountName ?? 'this account'}?`}
        message="It can no longer be chosen for payments. Its old entries stay in the books. The balance must be 0, so move the money first."
        confirmLabel="Close account"
        isLoading={closeMutation.isPending}
      />
      <QuickAddBankAccountModal
        open={form === 'new' || form === 'edit'}
        onClose={() => setForm(null)}
        account={form === 'edit' ? active : undefined}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. ACCOUNT DIRECTORY (CHART OF ACCOUNTS)
// ---------------------------------------------------------------------------

const ACCOUNT_GROUPS = {
  assets: 'Assets',
  liabilities: 'Liabilities',
  income: 'Income',
  expenses: 'Expenses',
  equity: 'Capital',
};

interface AccountHead {
  id: string;
  code: string;
  name: string;
  accountGroup: keyof typeof ACCOUNT_GROUPS;
  subGroup: string | null;
  normalBalance: string;
  isSystem: boolean;
}

export function AccountDirectoryPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const canChange = hasPermission('books:create');
  const [modalOpen, setModalOpen] = useState(false);
  const [renaming, setRenaming] = useState<AccountHead | null>(null);
  const [newName, setNewName] = useState('');
  const [deleting, setDeleting] = useState<AccountHead | null>(null);
  const [opening, setOpening] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [accountGroup, setAccountGroup] = useState<AccountHead['accountGroup']>('expenses');
  const [subGroup, setSubGroup] = useState('');

  const accountsQ = useQuery({
    queryKey: ['coa-accounts', activeOrg?.organizationId],
    queryFn: () =>
      apiClient.get<{ items: AccountHead[] }>('/books/accounts'),
  });

  const createMutation = useMutation({
    mutationFn: () => apiClient.post('/books/accounts', { code, name, accountGroup, subGroup, openingBalance: Number(opening || 0) }),
    onSuccess: () => {
      void qc.invalidateQueries();
      showToast('success', 'Account head saved');
      setModalOpen(false);
      setCode('');
      setName('');
      setSubGroup('');
      setOpening('');
    },
    onError: (e) => showToast('error', 'The account head was not saved', apiErrorMessage(e)),
  });

  const renameMutation = useMutation({
    mutationFn: () => apiClient.put(`/books/accounts/${renaming?.id}`, { name: newName }),
    onSuccess: () => {
      void qc.invalidateQueries();
      showToast('success', 'Name changed');
      setRenaming(null);
    },
    onError: (e) => showToast('error', 'The name was not changed', apiErrorMessage(e)),
  });

  const deleteMutation = useMutation({
    mutationFn: () => apiClient.delete(`/books/accounts/${deleting?.id}`),
    onSuccess: () => {
      void qc.invalidateQueries();
      showToast('success', 'Account head deleted');
      setDeleting(null);
    },
    onError: (e) => {
      setDeleting(null);
      showToast('error', 'The account head was not deleted', apiErrorMessage(e));
    },
  });

  const columns: ColumnDef<AccountHead>[] = [
    {
      key: 'name',
      header: 'Account head',
      render: (a) => (
        <>
          <span className="font-semibold">{a.name}</span>
          <span className="block text-ink-secondary">{a.code}</span>
        </>
      ),
    },
    { key: 'accountGroup', header: 'Group', render: (a) => ACCOUNT_GROUPS[a.accountGroup] },
    { key: 'subGroup', header: 'Under', render: (a) => a.subGroup || '-' },
    { key: 'normalBalance', header: 'Usual side', render: (a) => codeLabel(a.normalBalance) },
    { key: 'isSystem', header: 'Added by', render: (a) => (a.isSystem ? 'LedgerFlow' : 'Your business') },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (a) =>
        canChange &&
        !a.isSystem && (
          <RowActions>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setNewName(a.name);
                setRenaming(a);
              }}
            >
              Rename
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setDeleting(a)}>
              Delete
            </Button>
          </RowActions>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Account heads"
        subtitle="The heads your books are kept under. The usual Indian ones are already here; add your own if you need to."
        actions={
          canChange && (
            <Button onClick={() => setModalOpen(true)}>
              <Plus className="h-4 w-4" />
              New account head
            </Button>
          )
        }
      />

      <DataTable
        columns={columns}
        data={accountsQ.data?.items ?? []}
        rowKey={(a) => a.id}
        isLoading={accountsQ.isLoading}
        error={accountsQ.isError ? apiErrorMessage(accountsQ.error) : null}
      />

      <Slip
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="New account head"
        hint="A name your books keep amounts under."
        facts={[
          { label: 'Name', value: name },
          { label: 'Code', value: code },
          { label: 'Group', value: ACCOUNT_GROUPS[accountGroup] },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <Input
            label="Name"
            required
            placeholder="Godown electricity"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Code"
              required
              placeholder="5210"
              description="Any number that is not used yet"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <Select
              label="Group"
              searchable={false}
              value={accountGroup}
              onChange={(e) => setAccountGroup(e.target.value as AccountHead['accountGroup'])}
            >
              {Object.entries(ACCOUNT_GROUPS).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Under (optional)"
              placeholder="Indirect expenses"
              value={subGroup}
              onChange={(e) => setSubGroup(e.target.value)}
            />
            {['assets', 'liabilities', 'equity'].includes(accountGroup) && (
              <Input
                label="Opening balance (optional)"
                type="number"
                step="0.01"
                value={opening}
                onChange={(e) => setOpening(e.target.value)}
              />
            )}
          </div>
          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createMutation.isPending}>
              Save account head
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <Modal open={Boolean(renaming)} onClose={() => setRenaming(null)} title={`Rename ${renaming?.name ?? ''}`}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            renameMutation.mutate();
          }}
        >
          <Input
            label="New name"
            required
            minLength={2}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setRenaming(null)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={renameMutation.isPending}>
              Save name
            </Button>
          </div>
        </form>
      </Modal>
      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleteMutation.mutate()}
        title={`Delete ${deleting?.name ?? 'this head'}?`}
        message="Only a head without entries can be deleted."
        confirmLabel="Delete"
        isLoading={deleteMutation.isPending}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4. JOURNAL VOUCHERS (DOUBLE-ENTRY)
// ---------------------------------------------------------------------------

interface JournalVoucher {
  id: string;
  voucherNumber: string;
  voucherDate: string;
  narration: string;
  totalDebit: string;
  totalCredit: string;
  lines: Array<{
    id: string;
    accountCode: string;
    accountName: string;
    partyName: string | null;
    debitAmount: string;
    creditAmount: string;
  }>;
}

const EMPTY_JOURNAL_LINE = { accountId: '', partyId: '', debitAmount: '', creditAmount: '' };

/** These heads need to know whose money it is, or which account. */
const OWNERS: Record<string, { label: string; field: 'customerId' | 'supplierId' | 'bankAccountId' }> = {
  '1100': { label: 'Customer', field: 'customerId' },
  '2000': { label: 'Supplier', field: 'supplierId' },
  '1001': { label: 'Cash account', field: 'bankAccountId' },
  '1010': { label: 'Bank or UPI account', field: 'bankAccountId' },
};

export function JournalVouchersPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const currency = activeOrg?.currency || 'INR';

  const [modalOpen, setModalOpen] = useState(false);
  const [voucherDate, setVoucherDate] = useState(todayIso());
  const [narration, setNarration] = useState('');
  const [lines, setLines] = useState([EMPTY_JOURNAL_LINE, EMPTY_JOURNAL_LINE]);

  const [deleting, setDeleting] = useState<JournalVoucher | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const jvQ = useQuery({
    queryKey: ['journal-vouchers', activeOrg?.organizationId, page, search, fromDate, toDate],
    queryFn: () => {
      const p = new URLSearchParams({ page: String(page), limit: '20' });
      if (search) p.set('search', search);
      if (fromDate) p.set('fromDate', fromDate);
      if (toDate) p.set('toDate', toDate);
      return apiClient.get<{ items: JournalVoucher[]; pagination: PaginationMeta }>(`/books/journals?${p.toString()}`);
    },
  });

  const coaQ = useQuery({
    queryKey: ['coa-jv', activeOrg?.organizationId],
    queryFn: () => apiClient.get<{ items: Array<{ id: string; code: string; name: string }> }>('/books/accounts'),
    enabled: modalOpen,
  });
  const ownerOf = (accountId: string) => OWNERS[(coaQ.data?.items ?? []).find((a) => a.id === accountId)?.code ?? ''];
  const needs = (field: string) => modalOpen && lines.some((l) => ownerOf(l.accountId)?.field === field);

  const customersQ = useQuery({
    queryKey: ['jv-customers', activeOrg?.organizationId],
    queryFn: () => apiClient.getAll<Customer>('/customers'),
    enabled: needs('customerId'),
  });
  const suppliersQ = useQuery({
    queryKey: ['jv-suppliers', activeOrg?.organizationId],
    queryFn: () => apiClient.getAll<Supplier>('/suppliers'),
    enabled: needs('supplierId'),
  });
  const banksQ = useQuery({
    queryKey: ['jv-banks', activeOrg?.organizationId],
    queryFn: () =>
      apiClient.get<{ items: Array<{ id: string; accountName: string; accountType: string }> }>('/books/bank-accounts'),
    enabled: needs('bankAccountId'),
  });
  const ownersFor = (accountId: string): Array<{ id: string; name: string }> => {
    const owner = ownerOf(accountId);
    if (owner?.field === 'customerId') return customersQ.data?.items ?? [];
    if (owner?.field === 'supplierId') return suppliersQ.data?.items ?? [];
    return (banksQ.data?.items ?? [])
      .filter((b) => (b.accountType === 'cash') === (owner?.label === 'Cash account'))
      .map((b) => ({ id: b.id, name: b.accountName }));
  };

  const deleteMutation = useMutation({
    mutationFn: () => apiClient.post('/trash/delete', { entityType: 'journal_voucher', entityId: deleting?.id }),
    onSuccess: () => {
      void qc.invalidateQueries();
      showToast('success', 'Journal voucher deleted');
      setDeleting(null);
    },
    onError: (e) => {
      setDeleting(null);
      showToast('error', 'The voucher was not deleted', apiErrorMessage(e));
    },
  });

  const totals = useMemo(() => {
    const dr = lines.reduce((s, l) => s + Number(l.debitAmount || 0), 0);
    const cr = lines.reduce((s, l) => s + Number(l.creditAmount || 0), 0);
    return { dr, cr, balanced: dr > 0 && Math.abs(dr - cr) < 0.005 };
  }, [lines]);

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.post('/books/journals', {
        voucherDate,
        narration,
        lines: lines.map((l) => ({
          accountId: l.accountId,
          debitAmount: Number(l.debitAmount || 0),
          creditAmount: Number(l.creditAmount || 0),
          ...(l.partyId && { [ownerOf(l.accountId).field]: l.partyId }),
        })),
      }),
    onSuccess: () => {
      // A voucher changes balances, ledgers and statements.
      void qc.invalidateQueries();
      showToast('success', 'Journal voucher saved');
      setModalOpen(false);
      setNarration('');
      setLines([EMPTY_JOURNAL_LINE, EMPTY_JOURNAL_LINE]);
    },
    onError: (e) => showToast('error', 'The voucher was not saved', apiErrorMessage(e)),
  });

  const updateLine = (idx: number, patch: Partial<typeof EMPTY_JOURNAL_LINE>) =>
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  const columns: ColumnDef<JournalVoucher>[] = [
    {
      key: 'narration',
      header: 'What for',
      render: (jv) => (
        <>
          <span className="font-semibold whitespace-normal">{jv.narration}</span>
          <span className="block text-ink-secondary">{jv.voucherNumber}</span>
        </>
      ),
    },
    { key: 'voucherDate', header: 'Date', render: (jv) => formatDate(jv.voucherDate) },
    {
      key: 'lines',
      header: 'Accounts',
      render: (jv) => (
        <ul className="space-y-0.5 whitespace-normal">
          {jv.lines.map((l) => (
            <li key={l.id}>
              {Number(l.debitAmount) > 0
                ? `Debit ${l.accountName}${l.partyName ? ` (${l.partyName})` : ''}, ${formatCurrency(l.debitAmount, currency)}`
                : `Credit ${l.accountName}${l.partyName ? ` (${l.partyName})` : ''}, ${formatCurrency(l.creditAmount, currency)}`}
            </li>
          ))}
        </ul>
      ),
    },
    {
      key: 'totalDebit',
      header: 'Total',
      align: 'right',
      render: (jv) => <span className="font-semibold">{formatCurrency(jv.totalDebit, currency)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (jv) =>
        hasPermission('books:create') && (
          <RowActions>
            <Button size="sm" variant="ghost" onClick={() => setDeleting(jv)}>
              Delete
            </Button>
          </RowActions>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Journal vouchers"
        subtitle="Entries made directly in the books. Debit and credit must come to the same total."
        actions={
          hasPermission('books:create') && (
            <Button onClick={() => setModalOpen(true)}>
              <Plus className="h-4 w-4" />
              New journal voucher
            </Button>
          )
        }
      />

      <DataTable
        columns={columns}
        data={jvQ.data?.items ?? []}
        rowKey={(jv) => jv.id}
        isLoading={jvQ.isLoading}
        error={jvQ.isError ? apiErrorMessage(jvQ.error) : null}
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search voucher or what for"
        pagination={jvQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <DateRange
            canBeEmpty
            from={fromDate}
            to={toDate}
            onChange={(from, to) => {
              setFromDate(from);
              setToDate(to);
              setPage(1);
            }}
          />
        }
        emptyTitle={search || fromDate || toDate ? 'No journal vouchers here' : 'No journal vouchers yet'}
        emptyMessage="Bills, payments and expenses are entered for you. Use a voucher only for the rest, such as depreciation."
      />

      <Slip
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="New journal voucher"
        hint="Debit and credit must come to the same amount."
        width="wide"
        facts={[
          { label: 'Date', value: formatDate(voucherDate) },
          { label: 'What it is for', value: narration },
          { label: 'Debit', value: formatCurrency(totals.dr, currency) },
          { label: 'Credit', value: formatCurrency(totals.cr, currency) },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Input
              label="Date"
              type="date"
              required
              max={todayIso()}
              value={voucherDate}
              onChange={(e) => setVoucherDate(e.target.value)}
            />
            <div className="sm:col-span-2">
              <Input
                label="What is it for?"
                required
                placeholder="Depreciation for March"
                value={narration}
                onChange={(e) => setNarration(e.target.value)}
              />
            </div>
          </div>

          <Lines
            title="Accounts"
            addLabel="Add another account"
            onAdd={() => setLines((p) => [...p, EMPTY_JOURNAL_LINE])}
          >
            {lines.map((l, idx) => (
              <Line
                key={idx}
                number={idx + 1}
                onRemove={lines.length > 2 ? () => setLines((p) => p.filter((_, i) => i !== idx)) : undefined}
              >
                <LineField size="wide">
                  <Select
                    label="Account"
                    value={l.accountId}
                    onChange={(e) => updateLine(idx, { accountId: e.target.value, partyId: '' })}
                  >
                    <option value="">Choose an account</option>
                    {(coaQ.data?.items ?? []).map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.code})
                      </option>
                    ))}
                  </Select>
                  {ownerOf(l.accountId) && (
                    <div className="mt-3">
                      <Select
                        label={ownerOf(l.accountId).label}
                        required={ownerOf(l.accountId).field !== 'bankAccountId'}
                        value={l.partyId}
                        onChange={(e) => updateLine(idx, { partyId: e.target.value })}
                      >
                        <option value="">
                          {ownerOf(l.accountId).field === 'bankAccountId' ? 'The main one' : 'Choose'}
                        </option>
                        {ownersFor(l.accountId).map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  )}
                </LineField>
                <LineField size="money">
                  <Input
                    label="Debit"
                    type="number"
                    min="0"
                    step="0.01"
                    value={l.debitAmount}
                    onChange={(e) =>
                      updateLine(idx, {
                        debitAmount: e.target.value,
                        ...(Number(e.target.value) > 0 && { creditAmount: '' }),
                      })
                    }
                  />
                </LineField>
                <LineField size="money">
                  <Input
                    label="Credit"
                    type="number"
                    min="0"
                    step="0.01"
                    value={l.creditAmount}
                    onChange={(e) =>
                      updateLine(idx, {
                        creditAmount: e.target.value,
                        ...(Number(e.target.value) > 0 && { debitAmount: '' }),
                      })
                    }
                  />
                </LineField>
              </Line>
            ))}
          </Lines>

          <Sums
            rows={[
              { label: 'Debit', value: formatCurrency(totals.dr, currency) },
              { label: 'Credit', value: formatCurrency(totals.cr, currency) },
              {
                label: 'Difference',
                value: formatCurrency(Math.abs(totals.dr - totals.cr), currency),
                tone: totals.balanced ? 'success' : 'error',
                total: true,
              },
            ]}
          />

          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                !totals.balanced ||
                !narration ||
                lines.some((l) => !l.accountId || (!l.partyId && /customer|supplier/.test(ownerOf(l.accountId)?.field ?? '')))
              }
              isLoading={createMutation.isPending}
            >
              Save voucher
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        onConfirm={() => deleteMutation.mutate()}
        title={`Delete ${deleting?.voucherNumber ?? 'this voucher'}?`}
        message={`${deleting?.narration ?? ''}. Its amounts leave the books. You can bring it back from Trash.`}
        confirmLabel="Delete voucher"
        isLoading={deleteMutation.isPending}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// 5. PERIOD LOCK
// ---------------------------------------------------------------------------

export function PeriodLockPage() {
  return (
    <OrgSettingsPage
      title="Period lock"
      subtitle="Close your books up to a date, for example once you have filed your GST returns."
    >
      {(org) => <PeriodLockForm lockedUpTo={org.settings.periodLockDate} />}
    </OrgSettingsPage>
  );
}

function PeriodLockForm({ lockedUpTo }: { lockedUpTo: string | null }) {
  const saveMutation = useSaveSettings();
  const [lockDate, setLockDate] = useState(lockedUpTo ?? '');
  const [asking, setAsking] = useState<'lock' | 'unlock' | null>(null);
  const yesterday = isoDaysAfter(-1);
  const done = () => setAsking(null);

  return (
    <Sheet title={lockedUpTo ? `Locked up to ${formatDate(lockedUpTo)}` : 'Nothing is locked'}>
      <form
        className="p-4 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          setAsking('lock');
        }}
      >
        <p className="text-sm text-ink">
          No bill, purchase, payment, expense or journal entry can be added, changed or deleted with a date on or before the
          lock date, and no bill from that time can be cancelled. Opening balances stay as they are too.
        </p>
        <div className="max-w-xs">
          <Input
            label="Lock everything up to"
            type="date"
            required
            max={yesterday}
            description="Yesterday at the latest"
            value={lockDate}
            onChange={(e) => setLockDate(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" isLoading={saveMutation.isPending}>
            Lock the books
          </Button>
          {lockedUpTo && (
            <Button
              type="button"
              variant="secondary"
              disabled={saveMutation.isPending}
              onClick={() => setAsking('unlock')}
            >
              Take the lock off
            </Button>
          )}
        </div>
      </form>
      <ConfirmDialog
        open={asking !== null}
        onClose={done}
        onConfirm={() =>
          asking === 'lock'
            ? saveMutation.mutate({ periodLockDate: lockDate }, { onSettled: done })
            : saveMutation.mutate({ periodLockDate: null }, { onSuccess: () => setLockDate(''), onSettled: done })
        }
        title={asking === 'unlock' ? 'Take the lock off?' : `Lock everything up to ${formatDate(lockDate)}?`}
        message={
          asking === 'unlock'
            ? 'Bills and payments of the closed time can be changed again. If you have filed GST for it, the figures may no longer fit.'
            : 'You can take the lock off again later. The change is kept in the record of changes.'
        }
        confirmLabel={asking === 'unlock' ? 'Take the lock off' : 'Lock the books'}
        variant={asking === 'unlock' ? 'danger' : 'primary'}
        isLoading={saveMutation.isPending}
      />
    </Sheet>
  );
}
