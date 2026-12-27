import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Eye, FileCheck, FileSpreadsheet, Plus, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { DiscountInput, discountProblem, type DiscountType } from '../../components/DiscountInput';
import { QuickAddCustomerModal, QuickAddProductModal } from '../../components/quick-add';
import { SignatureSection, useDocumentSignature } from '../../components/SignatureSection';
import { StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, PageHeader } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { GstSelect } from '../../components/ui/GstSelect';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import { WhatsAppShareButton } from '../../components/WhatsAppShareButton';
import { useCreateParam } from '../../hooks/useCreateParam';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Customer, PaginatedData, Product } from '../../types/api';
import { canChargeGst } from '../../utils/billing';
import {
  formatCurrency,
  formatDate,
  formatNumber,
  formatSellingPrice,
  hasSellingPrice,
  todayIso,
} from '../../utils/format';
import { toGstChoice, type GstChoice } from '../../utils/gstOptions';
import { mergeCreated } from '../../utils/queryInvalidation';
import { assertLineQuantities, quantityInputProps, quantityProblem } from '../../utils/unitPrecision';

interface QuotationRow {
  id: string;
  quotationNumber: string;
  quotationDate: string;
  validUntil: string | null;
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
    quantity: string;
    unitPrice: string;
    discountPercent: string;
    taxRate: string;
    lineTotal: string;
  }>;
}

interface QuotationLine {
  productId: string;
  quantity: string;
  unitPrice: string;
  discountType: DiscountType;
  discount: string;
  gst: GstChoice;
}

const EMPTY_LINE: QuotationLine = {
  productId: '',
  quantity: '1',
  unitPrice: '',
  discountType: 'percent',
  discount: '0',
  gst: { gstType: 'NOT_APPLICABLE', taxRate: '0' },
};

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
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);

  const [customerId, setCustomerId] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<QuotationLine[]>([EMPTY_LINE]);
  const signature = useDocumentSignature();
  const gstEnabled = canChargeGst(activeOrg);
  const [custQuickOpen, setCustQuickOpen] = useState(false);
  const [custInitialName, setCustInitialName] = useState('');
  const [prodQuickOpen, setProdQuickOpen] = useState(false);
  const [prodInitialName, setProdInitialName] = useState('');
  const [pendingProdLineIdx, setPendingProdLineIdx] = useState<number | null>(null);
  const [extraCustomers, setExtraCustomers] = useState<Customer[]>([]);
  const [extraProducts, setExtraProducts] = useState<Product[]>([]);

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
    queryFn: () => apiClient.get<PaginatedData<Customer>>('/customers?limit=100'),
  });

  const productsQ = useQuery({
    queryKey: ['products-lookup-q', activeOrg?.organizationId],
    enabled: createOpen,
    queryFn: () => apiClient.get<PaginatedData<Product>>('/products?limit=100&status=active'),
  });

  const products = mergeCreated(productsQ.data?.items, extraProducts);

  const updateLine = (idx: number, patch: Partial<QuotationLine>) =>
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  const setLineProduct = (idx: number, productId: string, prod: Product | undefined) =>
    updateLine(idx, {
      productId,
      unitPrice: prod && hasSellingPrice(prod.sellingPrice) ? String(Number(prod.sellingPrice)) : '',
      gst: prod ? toGstChoice(prod) : EMPTY_LINE.gst,
    });

  const createMutation = useMutation({
    mutationFn: async () => {
      assertLineQuantities(lines, products);
      return apiClient.post('/quotations', {
        customerId: customerId || null,
        validUntil: validUntil || undefined,
        notes: notes || undefined,
        items: lines
          .filter((l) => l.productId && Number(l.quantity) > 0)
          .map((l) => ({
            productId: l.productId,
            quantity: Number(l.quantity),
            unitPrice: l.unitPrice ? Number(l.unitPrice) : undefined,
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
      showToast('success', 'Quotation created');
    },
    onError: (err) => {
      showToast('error', 'Failed to create quotation', apiErrorMessage(err));
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiClient.post(`/quotations/${id}/status`, { status }),
    onSuccess: (_, vars) => {
      syncEntity(qc, 'quotations', { businessId: activeOrg?.organizationId });
      qc.invalidateQueries({ queryKey: ['quotation', vars.id] });
      showToast('success', 'Quotation status updated');
    },
    onError: (err) => {
      showToast('error', 'Status update failed', apiErrorMessage(err));
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/quotations/${id}/duplicate`),
    onSuccess: () => {
      syncEntity(qc, 'quotations', { businessId: activeOrg?.organizationId });
      showToast('success', 'Quotation duplicated');
    },
  });

  const convertToInvoiceMutation = useMutation({
    mutationFn: (id: string) =>
      apiClient.post<{ invoice: { id: string; invoiceNumber: string } }>(`/quotations/${id}/convert-to-invoice`, {
        finalizeImmediately: false,
      }),
    onSuccess: ({ invoice }) => {
      syncEntity(qc, 'quotations', { businessId: activeOrg?.organizationId });
      syncEntity(qc, 'invoices', { businessId: activeOrg?.organizationId });
      showToast('success', `Draft invoice ${invoice.invoiceNumber} created`);
      navigate(`/sales/invoices/${invoice.id}`);
    },
    onError: (err) => {
      showToast('error', 'Conversion failed', apiErrorMessage(err));
    },
  });

  const convertToOrderMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/quotations/${id}/convert-to-order`),
    onSuccess: () => {
      syncEntity(qc, 'quotations', { businessId: activeOrg?.organizationId });
      syncEntity(qc, 'salesOrders', { businessId: activeOrg?.organizationId });
      showToast('success', 'Converted to Sales Order');
      navigate('/sales/orders');
    },
    onError: (err) => {
      showToast('error', 'Conversion failed', apiErrorMessage(err));
    },
  });

  useCreateParam(() => setCreateOpen(true));

  const columns: ColumnDef<QuotationRow>[] = [
    {
      key: 'quotationNumber',
      header: 'Quote #',
      render: (q) => <span className="font-mono font-medium text-ink">{q.quotationNumber}</span>,
    },
    { key: 'quotationDate', header: 'Date', render: (q) => formatDate(q.quotationDate) },
    { key: 'customerNameSnapshot', header: 'Customer', render: (q) => q.customerNameSnapshot },
    {
      key: 'validUntil',
      header: 'Valid Until',
      render: (q) => (q.validUntil ? formatDate(q.validUntil) : '-'),
    },
    {
      key: 'grandTotal',
      header: 'Total',
      align: 'right',
      render: (q) => <span className="font-semibold">{formatCurrency(q.grandTotal, currency)}</span>,
    },
    { key: 'status', header: 'Status', render: (q) => <StatusBadge status={q.status} /> },
    {
      key: 'actions',
      header: 'Actions',
      align: 'right',
      render: (q) => (
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" onClick={() => setDetailId(q.id)}>
            <Eye className="w-3.5 h-3.5" />
          </Button>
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
          {canEdit && q.status === 'draft' && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => statusMutation.mutate({ id: q.id, status: 'sent' })}
            >
              <Send className="w-3.5 h-3.5 mr-1" />
              Send
            </Button>
          )}
          {canConvertToInvoice && ['draft', 'sent', 'accepted'].includes(q.status) && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => convertToInvoiceMutation.mutate(q.id)}
              disabled={convertToInvoiceMutation.isPending}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 mr-1" />
              To Invoice
            </Button>
          )}
          {canCreate && (
            <Button size="sm" variant="ghost" title="Duplicate" onClick={() => duplicateMutation.mutate(q.id)}>
              <Copy className="w-3.5 h-3.5" />
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Quotations & Estimates"
        subtitle="Create customer price quotes and convert them cleanly into sales orders or invoices"
        actions={
          canCreate ? (
            <Button onClick={() => setCreateOpen(true)}>
              <Plus className="w-4 h-4 mr-1.5" />
              New Quotation
            </Button>
          ) : undefined
        }
      />

      <Card className="p-0 overflow-hidden">
        <DataTable
          columns={columns}
          data={listQ.data?.items ?? []}
          rowKey={(q) => q.id}
          isLoading={listQ.isLoading}
          search={search}
          onSearchChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          searchPlaceholder="Search quote # or customer..."
          pagination={listQ.data?.pagination}
          onPageChange={setPage}
          filters={
            <div className="w-44">
              <Select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Statuses</option>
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
      </Card>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Create Quotation" maxWidth="max-w-5xl">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label="Customer"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              addNewLabel="Add New Customer"
              onAddNew={
                hasPermission('customers:create')
                  ? (q) => {
                      setCustInitialName(q);
                      setCustQuickOpen(true);
                    }
                  : undefined
              }
            >
              <option value="">Walk-in Customer</option>
              {mergeCreated(customersQ.data?.items, extraCustomers).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Input
              label="Valid Until"
              type="date"
              min={todayIso()}
              value={validUntil}
              onChange={(e) => setValidUntil(e.target.value)}
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-ink">Line Items</label>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setLines((p) => [...p, EMPTY_LINE])}
              >
                + Add Line
              </Button>
            </div>
            <div className="hidden md:grid grid-cols-12 gap-2 text-xs font-semibold text-ink-secondary">
              <span className={gstEnabled ? 'col-span-4' : 'col-span-6'}>Item</span>
              <span className="col-span-1">Qty</span>
              <span className="col-span-2">Rate</span>
              <span className="col-span-2">Discount</span>
              {gstEnabled && <span className="col-span-2">GST %</span>}
            </div>
            {lines.map((line, idx) => {
              const prod = products.find((pr) => pr.id === line.productId);
              const itemLabel = prod?.name ?? `line ${idx + 1}`;
              const gross = Number(line.quantity || 0) * Number(line.unitPrice || 0);
              const problem = line.productId
                ? (quantityProblem(line.quantity, prod?.unitShortName) ??
                  discountProblem(line.discountType, line.discount, gross))
                : null;
              return (
                <div key={idx} className="grid grid-cols-2 md:grid-cols-12 gap-2 items-start">
                  <div className={`col-span-2 ${gstEnabled ? 'md:col-span-4' : 'md:col-span-6'}`}>
                    <Select
                      aria-label={`Product line ${idx + 1}`}
                      value={line.productId}
                      onChange={(e) =>
                        setLineProduct(
                          idx,
                          e.target.value,
                          products.find((pr) => pr.id === e.target.value),
                        )
                      }
                      addNewLabel="Add New Product"
                      onAddNew={
                        hasPermission('products:create')
                          ? (q) => {
                              setProdInitialName(q);
                              setPendingProdLineIdx(idx);
                              setProdQuickOpen(true);
                            }
                          : undefined
                      }
                    >
                      <option value="">Select product...</option>
                      {products.map((pr) => (
                        <option key={pr.id} value={pr.id}>
                          {pr.name} ({pr.sku}) | {formatSellingPrice(pr.sellingPrice, currency)}
                        </option>
                      ))}
                    </Select>
                    {problem && <p className="text-[11px] text-status-errorText mt-1">{problem}</p>}
                  </div>
                  <div className="md:col-span-1">
                    <Input
                      {...quantityInputProps(prod?.unitShortName)}
                      aria-label={`Quantity for ${itemLabel}`}
                      placeholder="Qty"
                      value={line.quantity}
                      onChange={(e) => updateLine(idx, { quantity: e.target.value })}
                    />
                  </div>
                  <div className="md:col-span-2">
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      aria-label={`Rate for ${itemLabel}`}
                      placeholder="Rate"
                      value={line.unitPrice}
                      onChange={(e) => updateLine(idx, { unitPrice: e.target.value })}
                    />
                  </div>
                  <div className="md:col-span-2">
                    <DiscountInput
                      type={line.discountType}
                      value={line.discount}
                      itemLabel={itemLabel}
                      onChange={(patch) => updateLine(idx, patch)}
                    />
                  </div>
                  {gstEnabled && (
                    <div className="md:col-span-2">
                      <GstSelect
                        aria-label={`GST for ${itemLabel}`}
                        value={line.gst}
                        onChange={(gst) => updateLine(idx, { gst })}
                      />
                    </div>
                  )}
                  <div className="md:col-span-1 flex justify-end">
                    {lines.length > 1 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        aria-label={`Remove ${itemLabel}`}
                        onClick={() => setLines((p) => p.filter((_, i) => i !== idx))}
                      >
                        <Trash2 className="w-4 h-4 text-status-danger" />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <Textarea label="Notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />

          <SignatureSection signature={signature} />

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={createMutation.isPending}>
              Save Quotation
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        title={detailQ.data ? `Quotation ${detailQ.data.quotation.quotationNumber}` : 'Quotation Details'}
        maxWidth="max-w-3xl"
      >
        {detailQ.isLoading || !detailQ.data ? (
          <p className="py-8 text-center text-sm text-ink-secondary">Loading quotation...</p>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-canvas border border-line rounded-md p-3 text-xs">
              <div>
                <p className="text-ink-muted">Customer</p>
                <p className="font-semibold text-ink">{detailQ.data.quotation.customerNameSnapshot}</p>
              </div>
              <div>
                <p className="text-ink-muted">Grand Total</p>
                <p className="font-semibold text-ink">{formatCurrency(detailQ.data.quotation.grandTotal, currency)}</p>
              </div>
              <StatusBadge status={detailQ.data.quotation.status} />
            </div>

            <div className="border border-line rounded-md overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-canvas text-xs text-ink-secondary uppercase">
                  <tr>
                    <th className="px-3 py-2 text-left">Item</th>
                    <th className="px-3 py-2 text-right">Qty</th>
                    <th className="px-3 py-2 text-right">Rate</th>
                    <th className="px-3 py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {detailQ.data.items.map((it) => (
                    <tr key={it.id}>
                      <td className="px-3 py-2">
                        {it.productNameSnapshot}
                        <span className="text-xs text-ink-muted font-mono ml-1.5">({it.skuSnapshot})</span>
                      </td>
                      <td className="px-3 py-2 text-right">{formatNumber(it.quantity, 3)}</td>
                      <td className="px-3 py-2 text-right">{formatCurrency(it.unitPrice, currency)}</td>
                      <td className="px-3 py-2 text-right font-medium">{formatCurrency(it.lineTotal, currency)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {['draft', 'sent', 'accepted'].includes(detailQ.data.quotation.status) && (
              <div className="flex flex-wrap justify-end gap-2">
                <WhatsAppShareButton
                  documentType="QUOTATION"
                  documentId={detailQ.data.quotation.id}
                  documentNumber={detailQ.data.quotation.quotationNumber}
                  customerName={detailQ.data.quotation.customerNameSnapshot}
                  customerPhone={detailQ.data.quotation.customerPhone}
                  totalAmount={detailQ.data.quotation.grandTotal}
                  currency={currency}
                />
                {canEdit && detailQ.data.quotation.status !== 'accepted' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => statusMutation.mutate({ id: detailQ.data!.quotation.id, status: 'accepted' })}
                  >
                    Mark Accepted
                  </Button>
                )}
                {canConvertToOrder && <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => convertToOrderMutation.mutate(detailQ.data!.quotation.id)}
                  isLoading={convertToOrderMutation.isPending}
                >
                  <FileCheck className="w-3.5 h-3.5 mr-1" />
                  Convert to Sales Order
                </Button>}
                {canConvertToInvoice && <Button
                  size="sm"
                  onClick={() => convertToInvoiceMutation.mutate(detailQ.data!.quotation.id)}
                  isLoading={convertToInvoiceMutation.isPending}
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 mr-1" />
                  Convert to Invoice
                </Button>}
              </div>
            )}
          </div>
        )}
      </Modal>

      <QuickAddCustomerModal
        open={custQuickOpen}
        onClose={() => setCustQuickOpen(false)}
        initialName={custInitialName}
        onCreated={(cust) => {
          setExtraCustomers((p) => [...p, cust]);
          setCustomerId(cust.id);
        }}
      />
      <QuickAddProductModal
        open={prodQuickOpen}
        onClose={() => {
          setProdQuickOpen(false);
          setPendingProdLineIdx(null);
        }}
        initialName={prodInitialName}
        onCreated={(prod) => {
          setExtraProducts((p) => [...p, prod]);
          if (pendingProdLineIdx !== null) setLineProduct(pendingProdLineIdx, prod.id, prod);
          setPendingProdLineIdx(null);
        }}
      />
    </div>
  );
}
