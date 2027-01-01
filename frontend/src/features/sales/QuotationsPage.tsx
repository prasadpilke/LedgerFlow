import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DiscountInput, discountProblem, type DiscountType } from '../../components/DiscountInput';
import { QuickAddCustomerModal } from '../../components/quick-add';
import { ItemPicker } from '../../components/ItemPicker';
import { SignatureSection, useDocumentSignature } from '../../components/SignatureSection';
import { StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { PageHeader, Sums } from '../../components/ui/Card';
import { DataTable, OpenRow, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { GstSelect } from '../../components/ui/GstSelect';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { Textarea } from '../../components/ui/Textarea';
import { UnitChoice } from '../../components/UnitChoice';
import { useRateCheck } from '../../components/useRateCheck';
import { WhatsAppShareButton } from '../../components/WhatsAppShareButton';
import { useCustomerRates } from '../../hooks/useCustomerRates';
import { useCreateParam } from '../../hooks/useCreateParam';
import { unitAndRate, useCatalogItems, type SellableItem } from '../../hooks/useSellableItems';
import { syncEntity } from '../../lib/syncCache';
import { useSearchText } from '../../hooks/useSearchText';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, FormError } from '../../services/apiClient';
import type { Customer, PaginatedData } from '../../types/api';
import { calcLine, canChargeGst } from '../../utils/billing';
import { formatCurrency, formatDate, formatNumber, todayIso } from '../../utils/format';
import { toGstChoice, type GstChoice } from '../../utils/gstOptions';
import { mergeCreated } from '../../utils/queryInvalidation';
import { assertQuantities, quantityInputProps, quantityProblem } from '../../utils/unitPrecision';

interface QuotationRow {
  id: string;
  quotationNumber: string;
  quotationDate: string;
  expiryDate: string | null;
  customerId: string | null;
  customerNameSnapshot: string;
  customerPhone?: string | null;
  status: string;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  grandTotal: string;
  notes: string | null;
  termsAndConditions: string | null;
}

interface QuotationDetail {
  quotation: QuotationRow;
  items: Array<{
    id: string;
    productId: string;
    productNameSnapshot: string;
    skuSnapshot: string;
    unitNameSnapshot: string;
    quantity: string;
    unitPrice: string;
    lineTotal: string;
  }>;
}

interface QuotationLine {
  item: SellableItem | null;
  /** Offered in single pieces out of a full unit. */
  loose: boolean;
  quantity: string;
  unitPrice: string;
  discountType: DiscountType;
  discount: string;
  gst: GstChoice;
}

const EMPTY_LINE: QuotationLine = {
  item: null,
  loose: false,
  quantity: '1',
  unitPrice: '',
  discountType: 'percent',
  discount: '0',
  gst: { gstType: 'NOT_APPLICABLE', taxRate: '0' },
};

const canStillBeUsed = (status: string) => ['draft', 'sent', 'accepted', 'expired'].includes(status);

const isExpired = (q: { status: string; expiryDate: string | null }) =>
  q.status === 'expired' ||
  (['draft', 'sent', 'accepted'].includes(q.status) && Boolean(q.expiryDate) && q.expiryDate! < todayIso());

export function QuotationsPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const canCreate = hasPermission('quotations:create');
  const canEdit = hasPermission('quotations:edit');
  const canConvertToInvoice = hasPermission('invoices:create');
  const canConvertToOrder = hasPermission('sales_orders:create');
  const currency = activeOrg?.currency || 'INR';

  const [page, setPage] = useState(1);
  const [search, setSearch] = useSearchText();
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  /** An expired quotation waiting for a yes before it becomes a bill or an order. */
  const [expired, setExpired] = useState<{ id: string; into: 'invoice' | 'order' } | null>(null);

  const [customerId, setCustomerId] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<QuotationLine[]>([EMPTY_LINE]);
  const signature = useDocumentSignature();
  const rateOf = useCustomerRates(
    customerId,
    useCallback(
      (newRate) =>
        setLines((prev) =>
          prev.map((l) => (l.item ? { ...l, unitPrice: newRate(l.item, l.loose, l.unitPrice) } : l)),
        ),
      [],
    ),
  );
  const { checkRates, freeItemsDialog } = useRateCheck();
  const gstEnabled = canChargeGst(activeOrg);
  const [custQuickOpen, setCustQuickOpen] = useState(false);
  const [custInitialName, setCustInitialName] = useState('');
  const [extraCustomers, setExtraCustomers] = useState<Customer[]>([]);

  const listQ = useQuery({
    queryKey: ['quotations', activeOrg?.organizationId, page, search, statusFilter],
    queryFn: () => {
      const p = new URLSearchParams({ page: String(page), limit: '15' });
      if (search) p.set('search', search);
      if (statusFilter) p.set('status', statusFilter);
      return apiClient.get<PaginatedData<QuotationRow>>(`/quotations?${p.toString()}`);
    },
  });

  const detailQ = useQuery({
    queryKey: ['quotation', detailId],
    enabled: Boolean(detailId),
    queryFn: () => apiClient.get<QuotationDetail>(`/quotations/${detailId}`),
  });

  const customersQ = useQuery({
    queryKey: ['customers-lookup-q', activeOrg?.organizationId],
    enabled: createOpen,
    queryFn: () => apiClient.getAll<Customer>('/customers?status=active'),
  });

  const catalog = useCatalogItems(createOpen);

  const customers = mergeCreated(customersQ.data?.items, extraCustomers);

  const updateLine = (idx: number, patch: Partial<QuotationLine>) =>
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  const unitOf = (line: QuotationLine) => (line.item ? unitAndRate(line.item, line.loose).unit : undefined);

  const createMutation = useMutation({
    mutationFn: async () => {
      const offered = lines.flatMap((l) => (l.item ? [{ ...l, item: l.item }] : []));
      if (offered.length === 0) throw new FormError('Add at least one product');
      assertQuantities(offered.map((l) => ({ name: l.item.name, quantity: l.quantity, unit: unitOf(l) })));
      return apiClient.post('/quotations', {
        customerId: customerId || null,
        validUntil: validUntil || undefined,
        notes: notes || undefined,
        items: offered.map((l) => ({
          productId: l.item.productId,
          variantId: l.item.variantId,
          loose: l.loose,
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice),
          discountType: l.discountType,
          discountPercent: l.discountType === 'percent' ? Number(l.discount || 0) : 0,
          discountAmount: l.discountType === 'amount' ? Number(l.discount || 0) : 0,
          gstType: l.gst.gstType,
          taxRate: Number(l.gst.taxRate),
        })),
        ...signature.payload,
      });
    },
    onSuccess: () => {
      syncEntity(qc, 'quotations', { businessId: activeOrg?.organizationId });
      setCreateOpen(false);
      setCustomerId('');
      setValidUntil('');
      setNotes('');
      setLines([EMPTY_LINE]);
      signature.setValue(null);
      showToast('success', 'Quotation saved');
    },
    onError: (err) => {
      showToast('error', 'The quotation was not saved', apiErrorMessage(err));
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiClient.post(`/quotations/${id}/status`, { status }),
    onSuccess: (_, vars) => {
      syncEntity(qc, 'quotations', { businessId: activeOrg?.organizationId });
      qc.invalidateQueries({ queryKey: ['quotation', vars.id] });
      showToast('success', `Quotation marked as ${vars.status}`);
    },
    onError: (err) => {
      showToast('error', 'The status was not changed', apiErrorMessage(err));
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/quotations/${id}/duplicate`),
    onSuccess: () => {
      syncEntity(qc, 'quotations', { businessId: activeOrg?.organizationId });
      setDetailId(null);
      showToast('success', 'A copy is saved as a new draft');
    },
    onError: (err) => {
      showToast('error', 'The copy was not made', apiErrorMessage(err));
    },
  });

  const convertToInvoiceMutation = useMutation({
    mutationFn: ({ id, evenIfExpired }: { id: string; evenIfExpired: boolean }) =>
      apiClient.post<{ invoice: { id: string; invoiceNumber: string } }>(`/quotations/${id}/convert-to-invoice`, {
        finalizeImmediately: false,
        evenIfExpired,
      }),
    onSuccess: ({ invoice }) => {
      syncEntity(qc, 'quotations', { businessId: activeOrg?.organizationId });
      syncEntity(qc, 'invoices', { businessId: activeOrg?.organizationId });
      showToast('success', `Draft invoice ${invoice.invoiceNumber} is ready`);
      navigate(`/sales/invoices/${invoice.id}`);
    },
    onError: (err) => {
      showToast('error', 'The invoice was not made', apiErrorMessage(err));
    },
  });

  const convertToOrderMutation = useMutation({
    mutationFn: ({ id, evenIfExpired }: { id: string; evenIfExpired: boolean }) =>
      apiClient.post(`/quotations/${id}/convert-to-order`, { evenIfExpired }),
    onSuccess: () => {
      syncEntity(qc, 'quotations', { businessId: activeOrg?.organizationId });
      syncEntity(qc, 'salesOrders', { businessId: activeOrg?.organizationId });
      showToast('success', 'The sales order is ready');
      navigate('/sales/orders');
    },
    onError: (err) => {
      showToast('error', 'The sales order was not made', apiErrorMessage(err));
    },
  });

  useCreateParam(() => setCreateOpen(true));

  const convert = (q: { id: string; status: string; expiryDate: string | null }, into: 'invoice' | 'order') => {
    if (isExpired(q)) setExpired({ id: q.id, into });
    else if (into === 'invoice') convertToInvoiceMutation.mutate({ id: q.id, evenIfExpired: false });
    else convertToOrderMutation.mutate({ id: q.id, evenIfExpired: false });
  };

  const calcQuoteLine = (l: QuotationLine) => calcLine({ ...l, taxRate: l.gst.taxRate, gstEnabled });
  const total = lines.reduce((sum, l) => sum + (l.item ? calcQuoteLine(l).total.toNumber() : 0), 0);
  const hasAllRates = lines.every((l) => !l.item || l.unitPrice !== '');

  const columns: ColumnDef<QuotationRow>[] = [
    {
      key: 'customerNameSnapshot',
      header: 'Customer',
      render: (q) => (
        <>
          <OpenRow onClick={() => setDetailId(q.id)}>{q.customerNameSnapshot}</OpenRow>
          <span className="block text-ink-secondary">{q.quotationNumber}</span>
        </>
      ),
    },
    { key: 'quotationDate', header: 'Date', render: (q) => formatDate(q.quotationDate) },
    { key: 'expiryDate', header: 'Valid until', render: (q) => formatDate(q.expiryDate) },
    { key: 'grandTotal', header: 'Total', align: 'right', render: (q) => formatCurrency(q.grandTotal, currency) },
    { key: 'status', header: 'Status', render: (q) => <StatusBadge status={isExpired(q) ? 'expired' : q.status} /> },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (q) => (
        <RowActions>
          {canConvertToInvoice && canStillBeUsed(q.status) && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => convert(q, 'invoice')}
              disabled={convertToInvoiceMutation.isPending}
            >
              Make the invoice
            </Button>
          )}
          <WhatsAppShareButton
            compact
            variant="ghost"
            documentType="QUOTATION"
            documentId={q.id}
            documentNumber={q.quotationNumber}
            customerName={q.customerNameSnapshot}
            customerPhone={q.customerPhone}
            totalAmount={q.grandTotal}
            currency={currency}
          />
        </RowActions>
      ),
    },
  ];

  const lineColumns: ColumnDef<{ line: QuotationLine; idx: number; itemLabel: string }>[] = [
    {
      key: 'product',
      header: 'Product',
      render: ({ line, idx }) => {
        const problem = line.item
          ? (quantityProblem(line.quantity, unitOf(line)) ??
            discountProblem(line.discountType, line.discount, calcQuoteLine(line).gross.toNumber()))
          : null;
        return (
          <div className="min-w-[13rem]">
            <ItemPicker
              ariaLabel={`Product ${idx + 1}`}
              items={catalog}
              value={line.item}
              onChange={(item) =>
                updateLine(idx, {
                  item,
                  loose: false,
                  unitPrice: item ? rateOf(item, false).unitPrice : '',
                  gst: item ? toGstChoice(item) : EMPTY_LINE.gst,
                })
              }
            />
            {problem && <p className="mt-1 text-xs text-status-errorText">{problem}</p>}
          </div>
        );
      },
    },
    {
      key: 'quantity',
      header: 'Quantity',
      render: ({ line, idx, itemLabel }) => (
        <div className="w-24">
          <Input
            {...quantityInputProps(unitOf(line))}
            aria-label={`Quantity for ${itemLabel}`}
            value={line.quantity}
            onChange={(e) => updateLine(idx, { quantity: e.target.value })}
          />
          <UnitChoice
            item={line.item ?? undefined}
            unit={unitOf(line) ?? ''}
            loose={line.loose}
            itemLabel={itemLabel}
            onChange={(loose) =>
              line.item && updateLine(idx, { loose, unitPrice: rateOf(line.item, loose).unitPrice })
            }
          />
        </div>
      ),
    },
    {
      key: 'unitPrice',
      header: 'Rate',
      render: ({ line, idx, itemLabel }) => (
        <div className="w-28">
          <Input
            type="number"
            min="0"
            step="0.01"
            aria-label={`Rate for ${itemLabel}`}
                        value={line.unitPrice}
            onChange={(e) => updateLine(idx, { unitPrice: e.target.value })}
          />
        </div>
      ),
    },
    {
      key: 'discount',
      header: 'Discount',
      render: ({ line, idx, itemLabel }) => (
        <div className="w-32">
          <DiscountInput
            type={line.discountType}
            value={line.discount}
            itemLabel={itemLabel}
            onChange={(patch) => updateLine(idx, patch)}
          />
        </div>
      ),
    },
    ...(gstEnabled
      ? [
          {
            key: 'gst',
            header: 'GST',
            render: ({ line, idx, itemLabel }: { line: QuotationLine; idx: number; itemLabel: string }) => (
              <div className="w-36 max-w-full">
                <GstSelect
                  aria-label={`GST for ${itemLabel}`}
                  value={line.gst}
                  onChange={(gst) => updateLine(idx, { gst })}
                />
              </div>
            ),
          },
        ]
      : []),
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: ({ idx, itemLabel }) =>
        lines.length > 1 && (
          <RowActions>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={`Remove ${itemLabel}`}
              onClick={() => setLines((p) => p.filter((_, i) => i !== idx))}
            >
              Remove
            </Button>
          </RowActions>
        ),
    },
  ];

  const itemColumns: ColumnDef<QuotationDetail['items'][number]>[] = [
    {
      key: 'productNameSnapshot',
      header: 'Product',
      render: (it) => (
        <>
          <span className="font-semibold">{it.productNameSnapshot}</span>
          <span className="block text-ink-secondary">{it.skuSnapshot}</span>
        </>
      ),
    },
    {
      key: 'quantity',
      header: 'Quantity',
      align: 'right',
      render: (it) => `${formatNumber(it.quantity, 3)} ${it.unitNameSnapshot}`,
    },
    { key: 'unitPrice', header: 'Rate', align: 'right', render: (it) => formatCurrency(it.unitPrice, currency) },
    {
      key: 'lineTotal',
      header: 'Total',
      align: 'right',
      render: (it) => <span className="font-semibold">{formatCurrency(it.lineTotal, currency)}</span>,
    },
  ];

  const quote = detailQ.data?.quotation;
  const isOpen = Boolean(quote && canStillBeUsed(quote.status));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Quotations"
        subtitle="Prices you have offered. Turn one into an order or an invoice when the customer agrees."
        actions={
          canCreate ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="h-4 w-4" />
              New quotation
            </Button>
          ) : undefined
        }
      />

      <DataTable
        columns={columns}
        data={listQ.data?.items ?? []}
        rowKey={(q) => q.id}
        isLoading={listQ.isLoading}
        error={listQ.isError ? apiErrorMessage(listQ.error) : null}
        search={search}
        onSearchChange={(v) => {
          setSearch(v);
          setPage(1);
        }}
        searchPlaceholder="Search customer or quotation no."
        emptyTitle={search || statusFilter ? 'No quotation found' : 'No quotations yet'}
        emptyMessage={
          search || statusFilter
            ? 'Try another name, number or status.'
            : 'Make one when a customer asks what something will cost.'
        }
        pagination={listQ.data?.pagination}
        onPageChange={setPage}
        filters={
          <div className="w-44">
            <Select
              size="sm"
              searchable={false}
              aria-label="Status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Any status</option>
              <option value="draft">Draft</option>
              <option value="sent">Sent</option>
              <option value="accepted">Accepted</option>
              <option value="converted">Converted</option>
              <option value="rejected">Rejected</option>
              <option value="expired">Expired</option>
            </Select>
          </div>
        }
      />

      <Slip
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New quotation"
        hint="A price for the customer to say yes to. Your stock does not change."
        width="full"
        facts={[
          { label: 'Customer', value: customers.find((c) => c.id === customerId)?.name ?? 'Walk-in customer' },
          { label: 'Valid until', value: validUntil && formatDate(validUntil) },
          { label: 'Products', value: lines.filter((l) => l.item).length },
          {
            label: gstEnabled ? 'Total with GST' : 'Total',
            value: hasAllRates ? formatCurrency(total, currency) : 'Enter every rate',
          },
        ]}
      >
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            checkRates(
              lines.flatMap((l) => (l.item ? [{ name: l.item.name, unitPrice: l.unitPrice }] : [])),
              () => createMutation.mutate(),
            );
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Customer"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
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
              <option value="">Walk-in customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Input
              label="Valid until (optional)"
              type="date"
              min={todayIso()}
              value={validUntil}
              onChange={(e) => setValidUntil(e.target.value)}
            />
          </div>

          <div>
            <DataTable
              columns={lineColumns}
              data={lines.map((line, idx) => ({ line, idx, itemLabel: line.item?.name ?? `item ${idx + 1}` }))}
              rowKey={({ idx }) => String(idx)}
            />
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="mt-1"
              onClick={() => setLines((p) => [...p, EMPTY_LINE])}
            >
              <Plus className="h-4 w-4" />
              Add another item
            </Button>
            <Sums
              rows={[
                {
                  label: gstEnabled ? 'Total with GST' : 'Total',
                  value: hasAllRates ? formatCurrency(total, currency) : 'Enter every rate',
                  total: true,
                },
              ]}
            />
          </div>

          <Textarea label="Note (optional)" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />

          <SignatureSection signature={signature} />

          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createMutation.isPending}>
              Save quotation
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <Slip
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        title={quote ? `Quotation ${quote.quotationNumber}` : 'Quotation'}
        reading
        width="full"
        facts={
          quote && [
            { label: 'Customer', value: quote.customerNameSnapshot },
            { label: 'Date', value: formatDate(quote.quotationDate) },
            ...(quote.expiryDate ? [{ label: 'Valid until', value: formatDate(quote.expiryDate) }] : []),
            { label: 'Total', value: formatCurrency(quote.grandTotal, currency) },
            { label: 'Status', value: <StatusBadge status={isExpired(quote) ? 'expired' : quote.status} /> },
          ]
        }
      >
        {detailQ.isError ? (
          <p className="text-sm text-status-errorText">{apiErrorMessage(detailQ.error)}</p>
        ) : !quote ? (
          <p className="py-8 text-center text-sm text-ink-secondary">Opening the quotation</p>
        ) : (
          <div className="space-y-5">
            <DataTable columns={itemColumns} data={detailQ.data?.items ?? []} rowKey={(it) => it.id} />
            {quote.notes && <p className="text-sm text-ink-secondary whitespace-pre-line">{quote.notes}</p>}

            <div className="flex flex-wrap gap-2">
              <WhatsAppShareButton
                documentType="QUOTATION"
                documentId={quote.id}
                documentNumber={quote.quotationNumber}
                customerName={quote.customerNameSnapshot}
                customerPhone={quote.customerPhone}
                totalAmount={quote.grandTotal}
                currency={currency}
              />
              {canEdit && quote.status === 'draft' && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => statusMutation.mutate({ id: quote.id, status: 'sent' })}
                >
                  Mark as sent
                </Button>
              )}
              {canEdit && isOpen && quote.status !== 'accepted' && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => statusMutation.mutate({ id: quote.id, status: 'accepted' })}
                >
                  Mark as accepted
                </Button>
              )}
              {canEdit && isOpen && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => statusMutation.mutate({ id: quote.id, status: 'rejected' })}
                >
                  Mark as rejected
                </Button>
              )}
              {canCreate && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => duplicateMutation.mutate(quote.id)}
                  isLoading={duplicateMutation.isPending}
                >
                  Make a copy
                </Button>
              )}
            </div>

            {isOpen && (canConvertToOrder || canConvertToInvoice) && (
              <SlipFooter>
                {canConvertToOrder && (
                  <Button
                    variant="secondary"
                    onClick={() => convert(quote, 'order')}
                    isLoading={convertToOrderMutation.isPending}
                  >
                    Make a sales order
                  </Button>
                )}
                {canConvertToInvoice && (
                  <Button
                    onClick={() => convert(quote, 'invoice')}
                    isLoading={convertToInvoiceMutation.isPending}
                  >
                    Make the invoice
                  </Button>
                )}
              </SlipFooter>
            )}
          </div>
        )}
      </Slip>

      {freeItemsDialog}
      <ConfirmDialog
        open={Boolean(expired)}
        onClose={() => setExpired(null)}
        onConfirm={() => {
          if (!expired) return;
          const yes = { id: expired.id, evenIfExpired: true };
          if (expired.into === 'invoice') convertToInvoiceMutation.mutate(yes);
          else convertToOrderMutation.mutate(yes);
          setExpired(null);
        }}
        title="This quotation has expired"
        message="The date it was valid until has passed. Do its rates still count?"
        confirmLabel="Yes, use these rates"
        variant="primary"
      />

      <QuickAddCustomerModal
        open={custQuickOpen}
        onClose={() => setCustQuickOpen(false)}
        initialName={custInitialName}
        onCreated={(cust) => {
          setExtraCustomers((p) => [...p, cust]);
          setCustomerId(cust.id);
        }}
      />
    </div>
  );
}
