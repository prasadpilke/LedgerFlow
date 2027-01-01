import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ItemPicker } from '../../components/ItemPicker';
import { QuickAddCustomerModal, QuickAddSupplierModal } from '../../components/quick-add';
import { Button } from '../../components/ui/Button';
import { PageHeader, StatusBadge } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { Line, LineField, Lines } from '../../components/ui/Lines';
import { ConfirmDialog } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { Choice } from '../../components/ui/Tabs';
import { UnitChoice } from '../../components/UnitChoice';
import { sellableKey, unitAndRate, useCatalogItems, type SellableItem } from '../../hooks/useSellableItems';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { Customer, SalesInvoice, Supplier } from '../../types/api';
import { formatCurrency, formatDate, formatNumber, todayIso } from '../../utils/format';
import { mergeCreated } from '../../utils/queryInvalidation';
import { assertQuantities, quantityInputProps } from '../../utils/unitPrecision';

export type SalesExtensionSection = 'auto-billing' | 'job-work' | 'e-invoice';

interface RecurringItem {
  schedule: {
    id: string;
    scheduleName: string;
    frequency: string;
    nextRunDate: string;
    status: string;
    runCount: number;
    customerId: string | null;
    endDate: string | null;
    templatePayload: {
      items: Array<{
        productId: string;
        variantId?: string | null;
        loose?: boolean;
        quantity: number;
        unitPrice?: number | null;
      }>;
    };
  };
  customerName: string | null;
}

interface JobWorkOrder {
  id: string;
  jobNumber: string;
  direction: string;
  partyNameSnapshot: string;
  challanRef: string | null;
  issueDate: string;
  expectedReturnDate: string | null;
  processType: string | null;
  status: string;
  totalValue: string;
  items: Array<{ itemName: string; quantity: number; unit?: string }>;
}

interface EInvoiceRow extends SalesInvoice {
  itemCount: number;
  validationErrors: string[];
  isEligibleValid: boolean;
}

interface RepeatLine {
  item: SellableItem | null;
  /** Billed in single pieces out of a full unit. */
  loose: boolean;
  quantity: string;
  /** Blank takes the price of the day. */
  unitPrice: string;
}

const EMPTY_LINE: RepeatLine = { item: null, loose: false, quantity: '1', unitPrice: '' };

const repeatUnit = (line: RepeatLine) => (line.item ? unitAndRate(line.item, line.loose).unit : undefined);

const EVERY: Record<string, string> = {
  weekly: 'Every week',
  monthly: 'Every month',
  quarterly: 'Every 3 months',
  yearly: 'Every year',
};

/** Repeat invoices, job work and e-invoices. */
export function SalesExtensionsPage({ section }: { section: SalesExtensionSection }) {
  const { activeOrg, hasPermission } = useAuth();
  const canEdit = hasPermission('recurring_job_work:edit');
  const { showToast } = useToast();
  const qc = useQueryClient();
  const currency = activeOrg?.currency || 'INR';

  const [modalOpen, setModalOpen] = useState(false);
  const [custQuickOpen, setCustQuickOpen] = useState(false);
  const [custInitialName, setCustInitialName] = useState('');
  const [supQuickOpen, setSupQuickOpen] = useState(false);
  const [supInitialName, setSupInitialName] = useState('');
  const [extraCustomers, setExtraCustomers] = useState<Customer[]>([]);
  const [extraSuppliers, setExtraSuppliers] = useState<Supplier[]>([]);

  // Auto-billing state
  const [billing, setBilling] = useState<RecurringItem | null>(null);
  const [schedName, setSchedName] = useState('');
  const [schedCustId, setSchedCustId] = useState('');
  const [schedFreq, setSchedFreq] = useState<'weekly' | 'monthly' | 'quarterly' | 'yearly'>('monthly');
  const [schedStart, setSchedStart] = useState(todayIso());
  const [schedEnd, setSchedEnd] = useState('');
  const [editing, setEditing] = useState<RecurringItem | null>(null);
  const [stopping, setStopping] = useState<RecurringItem | null>(null);
  const [schedLines, setSchedLines] = useState([EMPTY_LINE]);
  const updateSchedLine = (idx: number, patch: Partial<RepeatLine>) =>
    setSchedLines((p) => p.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  // Job Work state
  const [jwDirection, setJwDirection] = useState<'outward' | 'inward'>('outward');
  const [jwPartyType, setJwPartyType] = useState<'supplier' | 'customer'>('supplier');
  const [jwPartyId, setJwPartyId] = useState('');
  const [jwChallan, setJwChallan] = useState('');
  const [jwProcess, setJwProcess] = useState('');
  const [jwReturnDate, setJwReturnDate] = useState('');
  const [jwItemName, setJwItemName] = useState('');
  const [jwQty, setJwQty] = useState('1');
  const [jwUnit, setJwUnit] = useState('');
  const [jwCost, setJwCost] = useState('0');
  const [jwIssueDate, setJwIssueDate] = useState(todayIso());
  const [jwClosing, setJwClosing] = useState<{ job: JobWorkOrder; status: 'completed' | 'cancelled' } | null>(null);

  // E-invoice state
  const [irnFor, setIrnFor] = useState<EInvoiceRow | null>(null);
  const [irn, setIrn] = useState('');
  const [ackNumber, setAckNumber] = useState('');

  const recurringQ = useQuery({
    queryKey: ['sales-recurring', activeOrg?.organizationId],
    queryFn: () => apiClient.get<{ items: RecurringItem[] }>('/sales-ext/recurring'),
    enabled: section === 'auto-billing',
  });

  const jobWorkQ = useQuery({
    queryKey: ['sales-job-work', activeOrg?.organizationId],
    queryFn: () => apiClient.get<{ items: JobWorkOrder[] }>('/sales-ext/job-work'),
    enabled: section === 'job-work',
  });

  const einvQ = useQuery({
    queryKey: ['sales-einvoice', activeOrg?.organizationId],
    queryFn: () => apiClient.get<{ items: EInvoiceRow[] }>('/sales-ext/e-invoice'),
    enabled: section === 'e-invoice',
  });

  const customersQ = useQuery({
    queryKey: ['customers-ext', activeOrg?.organizationId],
    queryFn: () => apiClient.getAll<Customer>('/customers?status=active'),
    enabled: modalOpen,
  });

  const suppliersQ = useQuery({
    queryKey: ['suppliers-ext', activeOrg?.organizationId],
    queryFn: () => apiClient.getAll<Supplier>('/suppliers?status=active'),
    enabled: modalOpen && section === 'job-work',
  });

  const catalog = useCatalogItems(modalOpen && section === 'auto-billing');
  const customers = mergeCreated(customersQ.data?.items, extraCustomers);
  const jwParties: Array<{ id: string; name: string }> =
    jwPartyType === 'supplier' ? mergeCreated(suppliersQ.data?.items, extraSuppliers) : customers;

  const createSchedMutation = useMutation({
    mutationFn: async () => {
      const billed = schedLines.flatMap((l) => (l.item ? [{ ...l, item: l.item }] : []));
      if (billed.length === 0) throw new FormError('Add at least one product');
      assertQuantities(billed.map((l) => ({ name: l.item.name, quantity: l.quantity, unit: repeatUnit(l) })));
      const payload = {
        scheduleName: schedName,
        customerId: schedCustId,
        frequency: schedFreq,
        startDate: schedStart,
        endDate: schedEnd || null,
        autoFinalize: true,
        templatePayload: {
          items: billed.map((l) => ({
            productId: l.item.productId,
            variantId: l.item.variantId,
            loose: l.loose,
            quantity: Number(l.quantity),
            unitPrice: l.unitPrice ? Number(l.unitPrice) : undefined,
          })),
        },
      };
      return editing
        ? apiClient.put(`/sales-ext/recurring/${editing.schedule.id}`, payload)
        : apiClient.post('/sales-ext/recurring', payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sales-recurring'] });
      showToast('success', 'Repeat invoice saved');
      setModalOpen(false);
    },
    onError: (e) => showToast('error', 'It was not saved', apiErrorMessage(e)),
  });

  /** Opens the form, empty or with a saved repeat invoice in it. */
  const openSchedule = (r: RecurringItem | null) => {
    setEditing(r);
    setSchedName(r?.schedule.scheduleName ?? '');
    setSchedCustId(r?.schedule.customerId ?? '');
    setSchedFreq((r?.schedule.frequency ?? 'monthly') as typeof schedFreq);
    setSchedStart(r?.schedule.nextRunDate ?? todayIso());
    setSchedEnd(r?.schedule.endDate ?? '');
    setSchedLines([EMPTY_LINE]);
    setModalOpen(true);
  };

  // The products of a saved one are filled in as soon as the product list is here.
  useEffect(() => {
    if (!modalOpen || !editing || catalog.length === 0) return;
    const saved = editing.schedule.templatePayload.items.map((i) => ({
      item: catalog.find((c) => c.key === sellableKey(i.productId, i.variantId)) ?? null,
      loose: Boolean(i.loose),
      quantity: String(i.quantity),
      unitPrice: i.unitPrice ? String(i.unitPrice) : '',
    }));
    setSchedLines(saved.length > 0 ? saved : [EMPTY_LINE]);
  }, [modalOpen, editing, catalog]);

  const runSchedMutation = useMutation({
    mutationFn: (id: string) =>
      apiClient.post<{ invoice: { invoiceNumber: string } }>(`/sales-ext/recurring/${id}/run`, {}),
    onSuccess: ({ invoice }) => {
      syncEntity(qc, 'invoices', { businessId: activeOrg?.organizationId });
      setBilling(null);
      showToast('success', `Invoice ${invoice.invoiceNumber} is ready`);
    },
    onError: (e) => showToast('error', 'The invoice was not made', apiErrorMessage(e)),
  });

  const toggleSchedMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'active' | 'paused' | 'completed' }) =>
      apiClient.patch(`/sales-ext/recurring/${id}`, { status }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sales-recurring'] });
      setStopping(null);
    },
    onError: (e) => showToast('error', 'It was not changed', apiErrorMessage(e)),
  });

  const createJwMutation = useMutation({
    mutationFn: () =>
      apiClient.post('/sales-ext/job-work', {
        direction: jwDirection,
        partyType: jwPartyType,
        supplierId: jwPartyType === 'supplier' ? jwPartyId : null,
        customerId: jwPartyType === 'customer' ? jwPartyId : null,
        challanRef: jwChallan,
        processType: jwProcess,
        expectedReturnDate: jwReturnDate || undefined,
        issueDate: jwIssueDate || undefined,
        items: [
          { itemName: jwItemName, quantity: Number(jwQty), unit: jwUnit || undefined, unitCost: Number(jwCost || 0) },
        ],
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sales-job-work'] });
      showToast('success', 'Job work saved');
      setModalOpen(false);
      setJwPartyId('');
      setJwChallan('');
      setJwProcess('');
      setJwReturnDate('');
      setJwItemName('');
      setJwQty('1');
      setJwUnit('');
      setJwCost('0');
      setJwIssueDate(todayIso());
    },
    onError: (e) => showToast('error', 'It was not saved', apiErrorMessage(e)),
  });

  const updateJwMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'in_process' | 'completed' | 'cancelled' }) =>
      apiClient.patch(`/sales-ext/job-work/${id}`, { status }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sales-job-work'] });
      setJwClosing(null);
    },
    onError: (e) => showToast('error', 'It was not changed', apiErrorMessage(e)),
  });

  const irnMutation = useMutation({
    mutationFn: () => apiClient.post(`/sales-ext/e-invoice/${irnFor!.id}/irn`, { irn, ackNumber }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sales-einvoice'] });
      setIrnFor(null);
      showToast('success', 'IRN saved');
    },
    onError: (e) => showToast('error', 'The IRN was not saved', apiErrorMessage(e)),
  });

  const downloadNicJson = async (inv: EInvoiceRow) => {
    try {
      const json = await apiClient.get<Record<string, unknown>>(`/sales-ext/e-invoice/${inv.id}/json`);
      const blob = new Blob([JSON.stringify(json, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `einvoice-${inv.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      showToast('error', 'The file was not made', apiErrorMessage(e));
    }
  };

  const recurringColumns: ColumnDef<RecurringItem>[] = [
    {
      key: 'scheduleName',
      header: 'Repeat invoice',
      render: ({ schedule, customerName }) => (
        <>
          <span className="font-semibold">{schedule.scheduleName}</span>
          <span className="block text-ink-secondary">{customerName || 'Walk-in customer'}</span>
        </>
      ),
    },
    { key: 'frequency', header: 'How often', render: ({ schedule }) => EVERY[schedule.frequency] },
    {
      key: 'nextRunDate',
      header: 'Next one due',
      render: ({ schedule }) =>
        schedule.status === 'completed' ? (
          '-'
        ) : (
          <>
            {formatDate(schedule.nextRunDate)}
            {schedule.status === 'active' && schedule.nextRunDate <= todayIso() && (
              <span className="block font-semibold text-status-warningText">Due now</span>
            )}
            {schedule.endDate && (
              <span className="block text-ink-secondary">Ends {formatDate(schedule.endDate)}</span>
            )}
          </>
        ),
    },
    { key: 'runCount', header: 'Made so far', align: 'right', render: ({ schedule }) => String(schedule.runCount) },
    { key: 'status', header: 'Status', render: ({ schedule }) => <StatusBadge status={schedule.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) =>
        canEdit &&
        r.schedule.status !== 'completed' && (
          <RowActions>
            {r.schedule.status === 'active' && hasPermission('invoices:create') && (
              <Button size="sm" variant="secondary" onClick={() => setBilling(r)}>
                Make the invoice
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                toggleSchedMutation.mutate({
                  id: r.schedule.id,
                  status: r.schedule.status === 'active' ? 'paused' : 'active',
                })
              }
            >
              {r.schedule.status === 'active' ? 'Pause' : 'Start again'}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => openSchedule(r)}>
              Edit
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setStopping(r)}>
              Stop for good
            </Button>
          </RowActions>
        ),
    },
  ];

  const jobWorkColumns: ColumnDef<JobWorkOrder>[] = [
    {
      key: 'partyNameSnapshot',
      header: 'With',
      render: (j) => (
        <>
          <span className="font-semibold">{j.partyNameSnapshot}</span>
          <span className="block text-ink-secondary">{j.jobNumber}</span>
        </>
      ),
    },
    {
      key: 'direction',
      header: 'Material',
      render: (j) => (
        <>
          {j.items.map((it) => `${it.itemName}, ${formatNumber(it.quantity, 3)}${it.unit ? ` ${it.unit}` : ''}`).join('; ')}
          <span className="block text-ink-secondary">
            {j.direction === 'inward' ? 'Taken in' : 'Sent out'} on {formatDate(j.issueDate)}
          </span>
        </>
      ),
    },
    {
      key: 'processType',
      header: 'Work',
      render: (j) => (
        <>
          {j.processType || '-'}
          {j.challanRef && <span className="block text-ink-secondary">Challan {j.challanRef}</span>}
        </>
      ),
    },
    {
      key: 'expectedReturnDate',
      header: 'Back by',
      render: (j) => (
        <>
          {formatDate(j.expectedReturnDate)}
          {['open', 'in_process'].includes(j.status) && j.expectedReturnDate && j.expectedReturnDate < todayIso() && (
            <span className="block font-semibold text-status-errorText">Late</span>
          )}
        </>
      ),
    },
    { key: 'totalValue', header: 'Value', align: 'right', render: (j) => formatCurrency(j.totalValue, currency) },
    { key: 'status', header: 'Status', render: (j) => <StatusBadge status={j.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (j) =>
        canEdit &&
        !['completed', 'cancelled'].includes(j.status) && (
          <RowActions>
            {j.status === 'open' && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => updateJwMutation.mutate({ id: j.id, status: 'in_process' })}
              >
                Work has started
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setJwClosing({ job: j, status: 'completed' })}
            >
              Mark as done
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setJwClosing({ job: j, status: 'cancelled' })}>
              Cancel
            </Button>
          </RowActions>
        ),
    },
  ];

  const eInvoiceColumns: ColumnDef<EInvoiceRow>[] = [
    {
      key: 'customerNameSnapshot',
      header: 'Customer',
      render: (inv) => (
        <>
          <Link to={`/sales/invoices/${inv.id}`} className="font-semibold text-brand hover:underline">
            {inv.customerNameSnapshot}
          </Link>
          <span className="block text-ink-secondary">{inv.customerGstinSnapshot || 'No GSTIN'}</span>
        </>
      ),
    },
    {
      key: 'invoiceNumber',
      header: 'Bill',
      render: (inv) => (
        <>
          {inv.invoiceNumber}
          <span className="block text-ink-secondary">{formatDate(inv.invoiceDate)}</span>
        </>
      ),
    },
    {
      key: 'grandTotal',
      header: 'Total',
      align: 'right',
      render: (inv) => formatCurrency(inv.grandTotal, inv.currencyCode || currency),
    },
    {
      key: 'check',
      header: 'Ready for the portal?',
      render: (inv) =>
        inv.isEligibleValid ? (
          <span className="font-semibold text-status-successText">Yes</span>
        ) : (
          <ul className="whitespace-normal text-status-warningText">
            {inv.validationErrors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        ),
    },
    {
      key: 'irn',
      header: 'IRN',
      render: (inv) =>
        inv.irn ? (
          <>
            <span title={inv.irn}>{inv.irn.slice(0, 12)}…</span>
            {inv.ackNumber && <span className="block text-ink-secondary">Ack no. {inv.ackNumber}</span>}
          </>
        ) : (
          <span className="text-ink-secondary">Not saved yet</span>
        ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (inv) => (
        <RowActions>
          <Button
            size="sm"
            variant="secondary"
            disabled={!inv.isEligibleValid}
            title={inv.isEligibleValid ? undefined : 'First put right what is missing'}
            aria-label={`Get the file for ${inv.invoiceNumber}`}
            onClick={() => downloadNicJson(inv)}
          >
            Get the file
          </Button>
          {hasPermission('invoices:edit') && (
            <Button
              size="sm"
              variant="ghost"
              aria-label={`${inv.irn ? 'Change' : 'Save'} the IRN of ${inv.invoiceNumber}`}
              onClick={() => {
                setIrnFor(inv);
                setIrn(inv.irn ?? '');
                setAckNumber(inv.ackNumber ?? '');
              }}
            >
              {inv.irn ? 'Change IRN' : 'Save IRN'}
            </Button>
          )}
        </RowActions>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      {section === 'auto-billing' && (
        <>
          <PageHeader
            title="Repeat invoices"
            subtitle="Bills you make again every week, month or quarter. When one is due, press Make the invoice."
            actions={
              hasPermission('recurring_job_work:create') && (
                <Button onClick={() => openSchedule(null)}>
                  <Plus className="h-4 w-4" />
                  New repeat invoice
                </Button>
              )
            }
          />
          <DataTable
            columns={recurringColumns}
            data={recurringQ.data?.items ?? []}
            rowKey={({ schedule }) => schedule.id}
            isLoading={recurringQ.isLoading}
            error={recurringQ.isError ? apiErrorMessage(recurringQ.error) : null}
            emptyTitle="No repeat invoices yet"
            emptyMessage="Make one for rent, a yearly contract, or anything you bill again and again."
          />

          <ConfirmDialog
            open={Boolean(billing)}
            onClose={() => setBilling(null)}
            onConfirm={() => billing && runSchedMutation.mutate(billing.schedule.id)}
            title={`Make the invoice for ${billing?.customerName || billing?.schedule.scheduleName || 'this one'}?`}
            message={`${
              billing && billing.schedule.nextRunDate > todayIso()
                ? `The next one is due only on ${formatDate(billing.schedule.nextRunDate)}. `
                : ''
            }The invoice gets today's date and is finished at once, so the goods leave your stock. The next due date then moves on.`}
            confirmLabel="Make the invoice"
            isLoading={runSchedMutation.isPending}
          />

          <ConfirmDialog
            open={Boolean(stopping)}
            onClose={() => setStopping(null)}
            onConfirm={() => stopping && toggleSchedMutation.mutate({ id: stopping.schedule.id, status: 'completed' })}
            title={`Stop ${stopping?.schedule.scheduleName ?? 'it'} for good?`}
            message="It cannot be started again. The invoices already made stay as they are. To stop only for a while, use Pause."
            confirmLabel="Stop for good"
            isLoading={toggleSchedMutation.isPending}
          />

          <Slip
            open={modalOpen}
            onClose={() => setModalOpen(false)}
            title={editing ? 'Edit repeat invoice' : 'New repeat invoice'}
            hint="Set it up once, then make each invoice with one press when it is due."
            facts={[
              { label: 'What for', value: schedName },
              { label: 'Customer', value: customers.find((c) => c.id === schedCustId)?.name },
              { label: 'Products', value: schedLines.filter((l) => l.item).length || undefined },
              { label: 'How often', value: EVERY[schedFreq] },
            ]}
          >
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                createSchedMutation.mutate();
              }}
            >
              <Input
                label="What is it for?"
                required
                minLength={2}
                placeholder="Shop rent"
                value={schedName}
                onChange={(e) => setSchedName(e.target.value)}
              />
              <Select
                label="Customer"
                required
                value={schedCustId}
                onChange={(e) => setSchedCustId(e.target.value)}
                addNewLabel="New customer"
                onAddNew={
                  hasPermission('customers:create')
                    ? (q) => {
                        setCustInitialName(q);
                        setCustQuickOpen(true);
                      }
                    : undefined
                }
              >
                <option value="">Choose a customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select
                  label="How often?"
                  searchable={false}
                  value={schedFreq}
                  onChange={(e) => setSchedFreq(e.target.value as 'weekly' | 'monthly' | 'quarterly' | 'yearly')}
                >
                  {Object.entries(EVERY).map(([code, label]) => (
                    <option key={code} value={code}>
                      {label}
                    </option>
                  ))}
                </Select>
                <Input
                  label={editing ? 'Next one due' : 'First one due'}
                  type="date"
                  required
                  value={schedStart}
                  onChange={(e) => setSchedStart(e.target.value)}
                />
                <Input
                  label="Last date (optional)"
                  description="No invoice is due after this day"
                  type="date"
                  min={schedStart}
                  value={schedEnd}
                  onChange={(e) => setSchedEnd(e.target.value)}
                />
              </div>
              <Lines title="What you bill" addLabel="Add another product" onAdd={() => setSchedLines((p) => [...p, EMPTY_LINE])}>
                {schedLines.map((line, idx) => (
                  <Line
                    key={idx}
                    number={idx + 1}
                    onRemove={
                      schedLines.length > 1 ? () => setSchedLines((p) => p.filter((_, i) => i !== idx)) : undefined
                    }
                  >
                    <LineField size="wide">
                      <ItemPicker
                        label="Product"
                        items={catalog}
                        value={line.item}
                        onChange={(item) => updateSchedLine(idx, { item, loose: false })}
                      />
                    </LineField>
                    <LineField size="number">
                      <Input
                        label="Quantity"
                        {...quantityInputProps(repeatUnit(line))}
                        value={line.quantity}
                        onChange={(e) => updateSchedLine(idx, { quantity: e.target.value })}
                      />
                      <UnitChoice
                        item={line.item ?? undefined}
                        unit={repeatUnit(line) ?? ''}
                        loose={line.loose}
                        itemLabel={line.item?.name ?? `item ${idx + 1}`}
                        onChange={(loose) => updateSchedLine(idx, { loose })}
                      />
                    </LineField>
                    <LineField size="money">
                      <Input
                        label="Rate"
                        type="number"
                        min="0.01"
                        step="0.01"
                        placeholder="Price of the day"
                        value={line.unitPrice}
                        onChange={(e) => updateSchedLine(idx, { unitPrice: e.target.value })}
                      />
                    </LineField>
                  </Line>
                ))}
              </Lines>
              <p className="text-sm text-ink-secondary">
                Leave the rate blank to use the selling price on that day, or the customer&apos;s special rate if they have
                a price list.
              </p>
              <SlipFooter>
                <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" isLoading={createSchedMutation.isPending}>
                  Save repeat invoice
                </Button>
              </SlipFooter>
            </form>
          </Slip>
        </>
      )}

      {section === 'job-work' && (
        <>
          <PageHeader
            title="Job work"
            subtitle="Material you send out, or take in, for someone to work on. Your stock numbers do not change here."
            actions={
              hasPermission('recurring_job_work:create') && (
                <Button onClick={() => setModalOpen(true)}>
                  <Plus className="h-4 w-4" />
                  New job work
                </Button>
              )
            }
          />
          <DataTable
            columns={jobWorkColumns}
            data={jobWorkQ.data?.items ?? []}
            rowKey={(j) => j.id}
            isLoading={jobWorkQ.isLoading}
            error={jobWorkQ.isError ? apiErrorMessage(jobWorkQ.error) : null}
            emptyTitle="No job work yet"
            emptyMessage="Write it down here when material leaves for work, or comes to you for work."
          />

          <ConfirmDialog
            open={Boolean(jwClosing)}
            onClose={() => setJwClosing(null)}
            onConfirm={() => jwClosing && updateJwMutation.mutate({ id: jwClosing.job.id, status: jwClosing.status })}
            title={
              jwClosing?.status === 'cancelled'
                ? `Cancel ${jwClosing.job.jobNumber}?`
                : `Is ${jwClosing?.job.jobNumber ?? 'it'} done?`
            }
            message={
              jwClosing?.status === 'cancelled'
                ? 'It stays in the list as cancelled and cannot be changed any more.'
                : 'Say yes when the work is finished and the material is back where it belongs. It cannot be changed any more.'
            }
            confirmLabel={jwClosing?.status === 'cancelled' ? 'Cancel job work' : 'Yes, it is done'}
            variant={jwClosing?.status === 'cancelled' ? 'danger' : 'primary'}
            isLoading={updateJwMutation.isPending}
          />

          <Slip
            open={modalOpen}
            onClose={() => setModalOpen(false)}
            title="New job work"
            hint="Material that goes out, or comes in, to be worked on and returned."
            facts={[
              { label: jwDirection === 'outward' ? 'Sent to' : 'Came from', value: jwParties.find((x) => x.id === jwPartyId)?.name },
              { label: 'Material', value: jwItemName },
              { label: 'Quantity', value: [jwQty, jwUnit].filter(Boolean).join(' ') },
              { label: 'Back by', value: jwReturnDate && formatDate(jwReturnDate) },
            ]}
          >
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                createJwMutation.mutate();
              }}
            >
              <Choice
                label="Which way does the material go?"
                options={[
                  { id: 'outward', label: 'We send it out' },
                  { id: 'inward', label: 'It comes to us' },
                ]}
                value={jwDirection}
                onChange={setJwDirection}
              />
              <Choice
                label="Who is it with?"
                options={[
                  { id: 'supplier', label: 'A supplier' },
                  { id: 'customer', label: 'A customer' },
                ]}
                value={jwPartyType}
                onChange={(id) => {
                  setJwPartyType(id);
                  setJwPartyId('');
                }}
              />
              <Select
                label={jwPartyType === 'supplier' ? 'Supplier' : 'Customer'}
                required
                value={jwPartyId}
                onChange={(e) => setJwPartyId(e.target.value)}
                addNewLabel={jwPartyType === 'supplier' ? 'New supplier' : 'New customer'}
                onAddNew={
                  jwPartyType === 'supplier'
                    ? hasPermission('vendors:create')
                      ? (q) => {
                          setSupInitialName(q);
                          setSupQuickOpen(true);
                        }
                      : undefined
                    : hasPermission('customers:create')
                      ? (q) => {
                          setCustInitialName(q);
                          setCustQuickOpen(true);
                        }
                      : undefined
                }
              >
                <option value="">{jwPartyType === 'supplier' ? 'Choose a supplier' : 'Choose a customer'}</option>
                {(jwPartyType === 'supplier'
                  ? mergeCreated(suppliersQ.data?.items, extraSuppliers)
                  : mergeCreated(customersQ.data?.items, extraCustomers)
                ).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
              <Input
                label="Material"
                required
                placeholder="Steel rods"
                value={jwItemName}
                onChange={(e) => setJwItemName(e.target.value)}
              />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Input
                  label="Quantity"
                  {...quantityInputProps(null)}
                  value={jwQty}
                  onChange={(e) => setJwQty(e.target.value)}
                />
                <Input
                  label="Unit (optional)"
                  placeholder="KG"
                  maxLength={20}
                  value={jwUnit}
                  onChange={(e) => setJwUnit(e.target.value)}
                />
                <Input
                  label="Value of one (₹)"
                  type="number"
                  min="0"
                  step="0.01"
                  value={jwCost}
                  onChange={(e) => setJwCost(e.target.value)}
                />
              </div>
              <Input
                label="Work to be done (optional)"
                placeholder="Polishing"
                value={jwProcess}
                onChange={(e) => setJwProcess(e.target.value)}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label={jwDirection === 'outward' ? 'Sent out on' : 'Came in on'}
                  type="date"
                  max={todayIso()}
                  required
                  value={jwIssueDate}
                  onChange={(e) => setJwIssueDate(e.target.value)}
                />
                <Input
                  label="Challan no. (optional)"
                  value={jwChallan}
                  onChange={(e) => setJwChallan(e.target.value)}
                />
                <Input
                  label="Back by (optional)"
                  type="date"
                  min={jwIssueDate}
                  value={jwReturnDate}
                  onChange={(e) => setJwReturnDate(e.target.value)}
                />
              </div>
              <SlipFooter>
                <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" isLoading={createJwMutation.isPending}>
                  Save job work
                </Button>
              </SlipFooter>
            </form>
          </Slip>
        </>
      )}

      {section === 'e-invoice' && (
        <>
          <PageHeader
            title="E-invoice"
            subtitle="Needed only if your yearly sales are above the government limit. Get the file of a bill, upload it on the portal, then save the IRN."
          />
          <DataTable
            columns={eInvoiceColumns}
            data={einvQ.data?.items ?? []}
            rowKey={(inv) => inv.id}
            isLoading={einvQ.isLoading}
            error={einvQ.isError ? apiErrorMessage(einvQ.error) : null}
            emptyTitle="No bills yet"
            emptyMessage="Finished invoices show up here, ready for the e-invoice portal."
          />

          <Slip
            open={Boolean(irnFor)}
            onClose={() => setIrnFor(null)}
            title="Save the IRN"
            hint="Copy both numbers from the portal, exactly as it shows them after you upload the file."
            facts={[
              { label: 'Bill no.', value: irnFor?.invoiceNumber },
              { label: 'Customer', value: irnFor?.customerNameSnapshot },
            ]}
          >
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                irnMutation.mutate();
              }}
            >
              <p className="lg:hidden text-sm font-semibold text-ink">For bill {irnFor?.invoiceNumber}</p>
              <Input
                label="IRN"
                required
                pattern="[0-9a-fA-F]{64}"
                title="The IRN has 64 letters and numbers"
                description="64 letters and numbers"
                value={irn}
                onChange={(e) => setIrn(e.target.value.trim())}
              />
              <Input
                label="Acknowledgement no."
                required
                inputMode="numeric"
                pattern="[0-9]+"
                title="Only numbers"
                value={ackNumber}
                onChange={(e) => setAckNumber(e.target.value.trim())}
              />
              <SlipFooter>
                <Button type="button" variant="secondary" onClick={() => setIrnFor(null)}>
                  Cancel
                </Button>
                <Button type="submit" isLoading={irnMutation.isPending}>
                  Save IRN
                </Button>
              </SlipFooter>
            </form>
          </Slip>
        </>
      )}

      <QuickAddCustomerModal
        open={custQuickOpen}
        onClose={() => setCustQuickOpen(false)}
        initialName={custInitialName}
        onCreated={(cust) => {
          setExtraCustomers((p) => [...p, cust]);
          if (section === 'auto-billing') setSchedCustId(cust.id);
          if (section === 'job-work' && jwPartyType === 'customer') setJwPartyId(cust.id);
        }}
      />
      <QuickAddSupplierModal
        open={supQuickOpen}
        onClose={() => setSupQuickOpen(false)}
        initialName={supInitialName}
        onCreated={(sup) => {
          setExtraSuppliers((p) => [...p, sup]);
          if (section === 'job-work' && jwPartyType === 'supplier') setJwPartyId(sup.id);
        }}
      />
    </div>
  );
}
