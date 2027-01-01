import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import {
  AccountChoice,
  MethodOptions,
  newPaymentDetails,
  PaymentFields,
  paymentPayload,
  type PaymentMethod,
} from '../../components/PaymentFields';
import { StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { PageHeader, Totals } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { Select } from '../../components/ui/Select';
import { useCreateParam } from '../../hooks/useCreateParam';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Expense, ExpenseCategory, PaginatedData } from '../../types/api';
import { canChargeGst } from '../../utils/billing';
import { formatCurrency, formatDate, todayIso } from '../../utils/format';

interface ExpenseSummaryResponse {
  totalAmount: string;
  totalPaid: string;
  byCategory: Array<{
    categoryId: string;
    categoryName: string;
    totalAmount: string;
    paidAmount: string;
    count: number;
  }>;
}

const DONE_MESSAGE = {
  approve: 'Expense approved',
  pay: 'Expense marked as paid',
  cancel: 'Expense cancelled',
};

const emptyForm = () => ({
  categoryId: '',
  expenseDate: todayIso(),
  vendorName: '',
  vendorGstin: '',
  title: '',
  amount: '',
  gstAmount: '',
  paymentMethod: 'bank_transfer' as PaymentMethod,
  bankAccountId: '',
  referenceNumber: '',
  status: 'paid' as 'draft' | 'approved' | 'paid',
  submitForApproval: false,
});

/** The list of expenses and the form to add one. */
export function ExpensesPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const canCreate = hasPermission('expenses:create');
  const canApprove = hasPermission('approvals:edit');
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [categoryOpen, setCategoryOpen] = useState(false);

  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [paying, setPaying] = useState<Expense | null>(null);
  const [payDetails, setPayDetails] = useState(newPaymentDetails());
  const [cancelling, setCancelling] = useState<Expense | null>(null);
  const showsGst = canChargeGst(activeOrg);

  /** Opens the form, empty or with a saved expense in it. */
  const openForm = (e: Expense | null) => {
    setEditing(e);
    setForm(
      e
        ? {
            ...emptyForm(),
            categoryId: e.categoryId,
            expenseDate: e.expenseDate,
            vendorName: e.vendorName ?? '',
            vendorGstin: e.vendorGstin ?? '',
            title: e.title ?? '',
            amount: String(Number(e.amount)),
            gstAmount: Number(e.gstAmount ?? 0) ? String(Number(e.gstAmount)) : '',
            paymentMethod: e.paymentMethod as PaymentMethod,
            bankAccountId: e.bankAccountId ?? '',
            referenceNumber: e.referenceNumber ?? '',
          }
        : emptyForm(),
    );
    setCreateOpen(true);
  };

  const categoriesQ = useQuery({
    queryKey: ['expense-categories'],
    queryFn: () => apiClient.get<ExpenseCategory[]>('/expenses/categories'),
  });

  const summaryQ = useQuery({
    queryKey: ['expenses-summary'],
    queryFn: () => apiClient.get<ExpenseSummaryResponse>('/expenses/summary'),
  });

  const listQ = useQuery({
    queryKey: ['expenses', page, search, statusFilter, categoryFilter],
    queryFn: () => {
      const p = new URLSearchParams({ page: String(page), limit: '15' });
      if (search) p.set('search', search);
      if (statusFilter) p.set('status', statusFilter);
      if (categoryFilter) p.set('categoryId', categoryFilter);
      return apiClient.get<PaginatedData<Expense>>(`/expenses?${p.toString()}`);
    },
  });

  const createCategoryMutation = useMutation({
    mutationFn: () => apiClient.post('/expenses/categories', { name: newCategoryName }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['expense-categories'] });
      setNewCategoryName('');
      setCategoryOpen(false);
      showToast('success', 'Category added');
    },
    onError: (err) => {
      showToast('error', 'The category was not added', apiErrorMessage(err));
    },
  });

  const createExpenseMutation = useMutation({
    mutationFn: () => {
      const { status, submitForApproval, ...fields } = form;
      const payload = {
        ...fields,
        amount: Number(form.amount),
        gstAmount: Number(form.gstAmount || 0),
        vendorName: form.vendorName || undefined,
        vendorGstin: form.vendorGstin.trim() || undefined,
        bankAccountId: form.bankAccountId || undefined,
        referenceNumber: form.referenceNumber || undefined,
      };
      return editing
        ? apiClient.put(`/expenses/${editing.id}`, payload)
        : apiClient.post('/expenses', { ...payload, status, submitForApproval });
    },
    onSuccess: () => {
      syncEntity(qc, 'expenses', { businessId: activeOrg?.organizationId });
      setCreateOpen(false);
      showToast('success', 'Expense saved');
    },
    onError: (err) => {
      showToast('error', 'The expense was not saved', apiErrorMessage(err));
    },
  });

  const actionMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'approve' | 'pay' | 'cancel' }) =>
      apiClient.post(`/expenses/${id}/${action}`, action === 'pay' ? paymentPayload(payDetails) : {}),
    onSuccess: (_, vars) => {
      syncEntity(qc, 'expenses', { businessId: activeOrg?.organizationId });
      setPaying(null);
      setCancelling(null);
      showToast('success', DONE_MESSAGE[vars.action]);
    },
    onError: (err) => {
      showToast('error', 'The expense was not changed', apiErrorMessage(err));
    },
  });

  const columns: ColumnDef<Expense>[] = [
    {
      key: 'title',
      header: 'What for',
      render: (e) => (
        <>
          <span className="font-semibold">{e.title}</span>
          {e.vendorName && <span className="block text-ink-secondary">{e.vendorName}</span>}
        </>
      ),
    },
    { key: 'expenseNumber', header: 'No.', render: (e) => e.expenseNumber },
    { key: 'expenseDate', header: 'Date', render: (e) => formatDate(e.expenseDate) },
    { key: 'categoryName', header: 'Category', render: (e) => e.categoryName },
    { key: 'amount', header: 'Amount', align: 'right', render: (e) => <span className="font-semibold">{formatCurrency(e.amount, currency)}</span> },
    { key: 'status', header: 'Status', render: (e) => <StatusBadge status={e.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (e) => (
        <div className="flex justify-end gap-1">
          {canApprove && ['draft', 'pending_approval'].includes(e.status) && (
            <Button size="sm" variant="secondary" onClick={() => actionMutation.mutate({ id: e.id, action: 'approve' })}>
              Approve
            </Button>
          )}
          {hasPermission('expenses:edit') && ['draft', 'approved'].includes(e.status) && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                setPayDetails(newPaymentDetails(e.paymentMethod as PaymentMethod));
                setPaying(e);
              }}
            >
              Mark as paid
            </Button>
          )}
          {hasPermission('expenses:edit') && e.status !== 'cancelled' && (
            <Button size="sm" variant="ghost" onClick={() => openForm(e)}>
              Edit
            </Button>
          )}
          {hasPermission('expenses:delete') && ['draft', 'pending_approval', 'approved'].includes(e.status) && (
            <Button size="sm" variant="ghost" onClick={() => setCancelling(e)}>
              Cancel
            </Button>
          )}
        </div>
      ),
    },
  ];

  const categories = categoriesQ.data ?? [];

  useCreateParam(() => openForm(null));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Expenses"
        subtitle="Rent, salaries, transport and the other costs of running the business."
        actions={
          canCreate ? (
            <>
              <Button variant="secondary" onClick={() => setCategoryOpen(true)}>
                New category
              </Button>
              <Button onClick={() => openForm(null)}>
                <Plus className="h-4 w-4" />
                New expense
              </Button>
            </>
          ) : undefined
        }
      />

      {summaryQ.data && (
        <Totals
          items={[
            { label: 'All expenses', value: formatCurrency(summaryQ.data.totalAmount, currency) },
            { label: 'Paid so far', value: formatCurrency(summaryQ.data.totalPaid, currency) },
            {
              label: 'Biggest cost',
              value: summaryQ.data.byCategory[0]?.categoryName ?? '-',
              note:
                summaryQ.data.byCategory[0] &&
                formatCurrency(summaryQ.data.byCategory[0].totalAmount, currency),
            },
          ]}
        />
      )}

      <DataTable
        columns={columns}
        data={listQ.data?.items ?? []}
        rowKey={(e) => e.id}
        isLoading={listQ.isLoading}
        error={listQ.isError ? apiErrorMessage(listQ.error) : null}
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search number, reason or who was paid"
        emptyTitle="No expenses here"
        emptyMessage="Add one with New expense, or try another filter."
        pagination={listQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <>
            <div className="w-44">
              <Select
                aria-label="Category"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="w-40">
              <Select
                aria-label="Status"
                searchable={false}
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">Any status</option>
                <option value="draft">Draft</option>
                <option value="pending_approval">Waiting for approval</option>
                <option value="approved">Approved</option>
                <option value="paid">Paid</option>
                <option value="cancelled">Cancelled</option>
              </Select>
            </div>
          </>
        }
      />

      <Slip
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={editing ? `Edit expense ${editing.expenseNumber}` : 'New expense'}
        hint="Something the business paid for, other than stock."
        facts={[
          { label: 'What for', value: form.title },
          { label: 'Amount', value: form.amount && formatCurrency(form.amount, currency) },
          { label: 'Paid to', value: form.vendorName },
          { label: 'Date', value: formatDate(form.expenseDate) },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createExpenseMutation.mutate();
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Category"
              required
              value={form.categoryId}
              onChange={(e) => setForm((p) => ({ ...p, categoryId: e.target.value }))}
            >
              <option value="">Choose a category</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Input
              label="Date"
              type="date"
              required
              max={todayIso()}
              value={form.expenseDate}
              onChange={(e) => setForm((p) => ({ ...p, expenseDate: e.target.value }))}
            />
          </div>
          <Input
            label="What was it for?"
            required
            placeholder="Electricity bill for the shop"
            value={form.title}
            onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Amount"
              type="number"
              min="0.01"
              step="0.01"
              required
              value={form.amount}
              onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value }))}
            />
            <Input
              label="Paid to"
              value={form.vendorName}
              onChange={(e) => setForm((p) => ({ ...p, vendorName: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Paid by"
              searchable={false}
              value={form.paymentMethod}
              onChange={(e) =>
                setForm((p) => ({ ...p, paymentMethod: e.target.value as PaymentMethod, bankAccountId: '' }))
              }
            >
              {MethodOptions()}
            </Select>
            {!editing && (
              <Select
                label="Is it paid?"
                searchable={false}
                disabled={form.submitForApproval}
                value={form.status}
                onChange={(e) =>
                  setForm((p) => ({ ...p, status: e.target.value as typeof form.status }))
                }
              >
                <option value="paid">Yes, already paid</option>
                <option value="approved">No, to be paid</option>
                <option value="draft">Not sure, keep as draft</option>
              </Select>
            )}
            {(editing ? editing.status === 'paid' : form.status === 'paid' && !form.submitForApproval) && (
              <AccountChoice
                method={form.paymentMethod}
                moneyIn={false}
                value={form.bankAccountId}
                onChange={(bankAccountId) => setForm((p) => ({ ...p, bankAccountId }))}
              />
            )}
          </div>
          {showsGst && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="GST inside this amount (optional)"
                description="Only if you claim it back"
                type="number"
                min="0"
                step="0.01"
                value={form.gstAmount}
                onChange={(e) => setForm((p) => ({ ...p, gstAmount: e.target.value }))}
              />
              <Input
                label="GSTIN of who you paid"
                required={Number(form.gstAmount) > 0}
                maxLength={15}
                value={form.vendorGstin}
                onChange={(e) => setForm((p) => ({ ...p, vendorGstin: e.target.value.toUpperCase() }))}
              />
            </div>
          )}
          <Input
            label="Reference or voucher no."
            value={form.referenceNumber}
            onChange={(e) => setForm((p) => ({ ...p, referenceNumber: e.target.value }))}
          />
          {!editing && (
            <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={form.submitForApproval}
                onChange={(e) => setForm((p) => ({ ...p, submitForApproval: e.target.checked }))}
              />
              Ask for approval before it is paid
            </label>
          )}
          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createExpenseMutation.isPending}>
              Save expense
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <Modal open={Boolean(paying)} onClose={() => setPaying(null)} title={`Pay ${paying?.title ?? 'expense'}`}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (paying) actionMutation.mutate({ id: paying.id, action: 'pay' });
          }}
        >
          <p className="text-sm text-ink">{formatCurrency(paying?.amount, currency)} is paid in full.</p>
          <PaymentFields value={payDetails} onChange={setPayDetails} moneyIn={false} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setPaying(null)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={actionMutation.isPending}>
              Mark as paid
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(cancelling)}
        onClose={() => setCancelling(null)}
        onConfirm={() => cancelling && actionMutation.mutate({ id: cancelling.id, action: 'cancel' })}
        title={`Cancel expense ${cancelling?.expenseNumber ?? ''}?`}
        message="It stays in the list as cancelled and cannot be paid or changed any more."
        confirmLabel="Cancel expense"
        isLoading={actionMutation.isPending}
      />

      <Modal open={categoryOpen} onClose={() => setCategoryOpen(false)} title="New expense category">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createCategoryMutation.mutate();
          }}
        >
          <Input
            label="Name"
            required
            placeholder="Packing material"
            value={newCategoryName}
            onChange={(e) => setNewCategoryName(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCategoryOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createCategoryMutation.isPending}>
              Add category
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
