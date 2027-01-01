import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BillPaper, type BillDesign, type PaperSize } from '../../components/BillPaper';
import {
  AccountChoice,
  MethodOptions,
  newPaymentDetails,
  newSaveKey,
  PaymentFields,
  paymentPayload,
  type PaymentMethod,
} from '../../components/PaymentFields';
import { Button, LinkButton } from '../../components/ui/Button';
import { PageHeader, Sheet } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { LoadError } from '../../components/ui/LoadError';
import { Modal } from '../../components/ui/Modal';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { Select } from '../../components/ui/Select';
import { Choice } from '../../components/ui/Tabs';
import { UndoPayment } from '../../components/UndoPayment';
import { WhatsAppShareButton } from '../../components/WhatsAppShareButton';
import { salesDocPermission } from '../../lib/salesDocAccess';
import { salesDocHeading, salesDocList, salesDocName } from '../../lib/salesDocs';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { DocumentSignatory, SalesInvoice, SalesInvoiceItem } from '../../types/api';
import { codeLabel, formatCurrency, formatDate } from '../../utils/format';

interface InvoiceDetailResponse {
  invoice: SalesInvoice;
  items: SalesInvoiceItem[];
  payments: Array<{
    id: string;
    paymentId: string;
    paymentNumber: string;
    paymentDate: string;
    paymentMethod: string;
    referenceNumber: string | null;
    allocatedAmount: string;
  }>;
  /** Credit notes and TDS that made the bill less. */
  otherSettlements: Array<{ kind: 'note' | 'tds'; id: string; number: string; day: string; amount: string }>;
  /** The quotation, order or other paper this bill was made from. */
  madeFrom: Array<{ kind: 'quotation' | 'order' | 'document'; id: string; number: string }>;
  /** Money the customer has paid ahead and that can still be used. */
  advance: string;
  organization: {
    name: string;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    state: string | null;
    pinCode: string | null;
    phone: string | null;
    email: string | null;
    gstRegistered: boolean;
    gstin: string | null;
    currency: string;
    logoUrl: string | null;
  };
  invoiceSettings: {
    showBusinessAddress: boolean;
    showBankDetails: boolean;
    bankDetails: string | null;
    footerText?: string | null;
    printTemplate?: BillDesign;
    paperSize?: PaperSize;
    counterPaperSize?: PaperSize | null;
    visibleFields?: Record<string, boolean>;
  } | null;
  signatory: DocumentSignatory | null;
}

/** Goods travel with these papers, so these can have an e-way bill. */
const TRAVELS = ['tax_invoice', 'pos_bill', 'export_tax', 'dispatch_challan'];
/** Goods can come back on these. */
const RETURNABLE = ['tax_invoice', 'pos_bill', 'export_tax'];
/** Nobody pays on these. */
const NOT_PAYABLE = ['proforma', 'export_proforma', 'dispatch_challan'];

const SOURCE: Record<InvoiceDetailResponse['madeFrom'][number]['kind'], { label: string; to: (id: string) => string }> = {
  quotation: { label: 'quotation', to: () => '/sales/quotations' },
  order: { label: 'sales order', to: () => '/sales/orders' },
  document: { label: 'paper', to: (id) => `/sales/invoices/${id}` },
};

/** The number the e-way bill portal returned for this invoice. */
function EwayBillNumberField({ invoice }: { invoice: SalesInvoice }) {
  const { showToast } = useToast();
  const qc = useQueryClient();
  const [value, setValue] = useState(invoice.ewayBillNumber ?? '');

  const saveMutation = useMutation({
    mutationFn: () =>
      apiClient.patch(`/sales/invoices/${invoice.id}/eway-bill-number`, { ewayBillNumber: value || null }),
    onSuccess: () => {
      syncEntity(qc, 'invoices');
      qc.invalidateQueries({ queryKey: ['eway-bills'] });
      showToast('success', value ? 'E-way bill no. saved' : 'E-way bill no. removed');
    },
    onError: (err) => showToast('error', 'The number was not saved', apiErrorMessage(err)),
  });

  return (
    <form
      className="p-4 flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        saveMutation.mutate();
      }}
    >
      <Input
        label="E-way bill no."
        inputMode="numeric"
        maxLength={12}
        placeholder="12 digits from ewaybillgst.gov.in"
        value={value}
        onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))}
      />
      <Button
        type="submit"
        variant="secondary"
        disabled={value === (invoice.ewayBillNumber ?? '') || (value !== '' && value.length !== 12)}
        isLoading={saveMutation.isPending}
      >
        Save
      </Button>
    </form>
  );
}

export function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const [payModal, setPayModal] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payDetails, setPayDetails] = useState(newPaymentDetails());
  const [payKey, setPayKey] = useState('');

  const [cancelModal, setCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [givingBack, setGivingBack] = useState<'now' | 'later'>('later');
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('cash');
  const [refundAccount, setRefundAccount] = useState('');

  const openPayment = (due: string) => {
    setPayAmount(String(Number(due)));
    setPayDetails(newPaymentDetails());
    setPayKey(newSaveKey(`inv-pay-${id}`));
    setPayModal(true);
  };

  const detailQ = useQuery({
    queryKey: ['invoice-detail', id],
    queryFn: () => apiClient.get<InvoiceDetailResponse>(`/sales/invoices/${id}`),
    enabled: Boolean(id),
  });

  const finalizeMutation = useMutation({
    mutationFn: () => apiClient.post<{ invoice: SalesInvoice }>(`/sales/invoices/${id}/finalize`, {}),
    onSuccess: ({ invoice }) => {
      syncEntity(qc, 'invoices');
      showToast('success', 'Bill finished');
      // A draft cannot hold a payment, so this is the moment to ask for it.
      const open = Number(invoice.balanceDue) > 0 && !NOT_PAYABLE.includes(invoice.docType ?? '');
      if (open && hasPermission('payment_receipts:create')) openPayment(invoice.balanceDue);
    },
    onError: (err) => {
      showToast('error', 'The bill was not finished', apiErrorMessage(err));
    },
  });

  const payMutation = useMutation({
    mutationFn: () =>
      apiClient.post('/payments', {
        partyType: 'customer',
        salesInvoiceId: id,
        amount: Number(payAmount),
        ...paymentPayload(payDetails),
        idempotencyKey: payKey,
      }),
    onSuccess: () => {
      syncEntity(qc, 'payments');
      showToast('success', 'Payment saved');
      setPayModal(false);
    },
    onError: (err) => {
      showToast('error', 'The payment was not saved', apiErrorMessage(err));
    },
  });

  const advanceMutation = useMutation({
    mutationFn: () => apiClient.post('/payments/use-advance', { partyType: 'customer', billId: id }),
    onSuccess: () => {
      syncEntity(qc, 'payments');
      showToast('success', 'The money they paid ahead is used for this bill');
    },
    onError: (err) => showToast('error', 'The money was not used', apiErrorMessage(err)),
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/sales/invoices/${id}/cancel`, {
        reason: cancelReason,
        refund:
          paid > 0 && givingBack === 'now'
            ? { paymentMethod: refundMethod, bankAccountId: refundAccount || undefined }
            : undefined,
      }),
    onSuccess: () => {
      syncEntity(qc, 'invoices');
      syncEntity(qc, 'payments');
      showToast('success', 'Bill cancelled');
      setCancelModal(false);
    },
    onError: (err) => {
      showToast('error', 'The bill was not cancelled', apiErrorMessage(err));
    },
  });

  const d = detailQ.data;
  const inv = d?.invoice;
  const org = d?.organization;
  const design = d?.invoiceSettings;
  const currency = inv?.currencyCode || org?.currency || 'INR';
  // A bill made without GST carries no GSTIN; zero-rated export bills still do. A bill with GST keeps
  // the GSTIN it was made with, also after GST was switched off.
  const showsGstin = Boolean(
    org?.gstin && (inv?.gstApplicable || (org.gstRegistered && inv?.docType?.startsWith('export'))),
  );

  const ownTerms = inv?.termsAndConditions || inv?.paymentTerms;
  // "Due on receipt" would contradict a later due date, which is printed at the top.
  const terms =
    inv?.dueDate && inv.dueDate > inv.invoiceDate && /^due on receipt$/i.test(ownTerms ?? '') ? null : ownTerms;

  const isDraft = inv?.status === 'draft';
  const isCancelled = inv?.status === 'cancelled';
  const canCreate = hasPermission(salesDocPermission(inv?.docType, 'create'));
  const canEdit = hasPermission(salesDocPermission(inv?.docType, 'edit'));
  const canCancel =
    inv && !isCancelled && inv.status !== 'converted' && hasPermission(salesDocPermission(inv.docType, 'delete'));
  const canReturn =
    inv &&
    ['finalized', 'partially_paid', 'paid'].includes(inv.status) &&
    RETURNABLE.includes(inv.docType ?? '') &&
    hasPermission('credit_notes:create');
  const paid = (d?.payments ?? []).reduce((sum, p) => sum + Number(p.allocatedAmount), 0);
  const advance = Number(d?.advance ?? 0);
  const canUseAdvance =
    advance > 0 &&
    (inv?.status === 'finalized' || inv?.status === 'partially_paid') &&
    hasPermission('payment_receipts:create');

  return (
    <div className="space-y-5">
      <div className="no-print">
        <PageHeader
          back={salesDocList(inv?.docType)}
          title={inv ? `${inv.customerNameSnapshot}, ${inv.invoiceNumber}` : 'Invoice'}
          actions={
            inv && (
              <>
                {isDraft && (canCreate || canEdit) && (
                  <Button onClick={() => finalizeMutation.mutate()} isLoading={finalizeMutation.isPending}>
                    Finish this bill
                  </Button>
                )}
                {(inv.status === 'finalized' || inv.status === 'partially_paid') &&
                  Number(inv.balanceDue) > 0 &&
                  hasPermission('payment_receipts:create') && (
                    <Button
                      onClick={() => openPayment(inv.balanceDue)}
                    >
                      Take a payment
                    </Button>
                  )}
                {isDraft && canEdit && (
                  <LinkButton variant="secondary" to={`/sales/invoices/${inv.id}/edit`}>
                    Edit
                  </LinkButton>
                )}
                <Button variant="secondary" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" strokeWidth={1.75} />
                  Print or save as PDF
                </Button>
                <WhatsAppShareButton
                  size="md"
                  documentType="INVOICE"
                  documentId={inv.id}
                  documentNumber={inv.invoiceNumber}
                  documentLabel={salesDocName(inv.docType)}
                  customerName={inv.customerNameSnapshot}
                  customerPhone={inv.customerPhoneSnapshot}
                  totalAmount={inv.grandTotal}
                  balanceDue={inv.balanceDue}
                  businessName={org?.name}
                  currency={currency}
                />
              </>
            )
          }
        />
      </div>

      {detailQ.isError && <LoadError onRetry={() => void detailQ.refetch()} />}

      {inv && org && (
        <>
          <div className="max-w-4xl mx-auto">
            <BillPaper
              title={salesDocHeading(inv)}
              status={inv.status}
              business={{
                name: org.name,
                address:
                  design?.showBusinessAddress === false
                    ? null
                    : [org.addressLine1, org.addressLine2, org.city, org.state, org.pinCode].filter(Boolean).join(', '),
                phone: org.phone,
                email: org.email,
                logoUrl: org.logoUrl,
                gstin: showsGstin ? org.gstin : null,
              }}
              party={{
                name: inv.customerNameSnapshot,
                phone: inv.customerPhoneSnapshot,
                email: inv.customerEmailSnapshot,
                address: inv.billingAddressSnapshot,
                gstin: inv.customerGstinSnapshot,
                logoUrl: inv.customerLogoUrl,
              }}
              facts={[
                { label: 'No.', value: inv.invoiceNumber },
                { label: 'Date', value: formatDate(inv.invoiceDate) },
                { label: 'Due on', value: inv.dueDate && formatDate(inv.dueDate) },
                { label: 'Place of supply', value: inv.placeOfSupply || org.state },
                { label: 'Your order no.', value: inv.customerPoNumber },
                { label: 'LUT or bond no.', value: inv.lutBondNumber },
                { label: 'Port code', value: inv.portCode },
                { label: 'Shipping bill no.', value: inv.shippingBillNumber },
                { label: 'Shipping bill date', value: inv.shippingBillDate && formatDate(inv.shippingBillDate) },
                { label: 'E-way bill no.', value: inv.ewayBillNumber },
              ]}
              items={d.items.map((it) => ({
                name: it.productNameSnapshot,
                code: it.skuSnapshot,
                hsnSac: it.hsnSacSnapshot,
                unit: it.unitNameSnapshot,
                quantity: it.quantity,
                unitPrice: it.unitPrice,
                discountAmount: it.discountAmount,
                taxRate: it.taxRate,
                taxAmount: it.taxAmount,
                lineTotal: it.lineTotal,
                batches: it.batches,
              }))}
              withGst={inv.gstApplicable}
              sums={{
                ...inv,
                creditedAmount: d.otherSettlements.reduce((sum, s) => sum + Number(s.amount), 0).toFixed(2),
              }}
              currency={currency}
              remarks={[
                { label: 'Cancelled because', text: inv.cancellationReason },
                { label: 'Notes', text: inv.notes },
                { label: 'Bank details', text: design?.showBankDetails ? design.bankDetails : null },
                {
                  label: 'Payments received',
                  text: [
                    ...d.payments.map((p) =>
                      [
                        `${formatDate(p.paymentDate)}, ${formatCurrency(p.allocatedAmount, currency)}`,
                        codeLabel(p.paymentMethod),
                        p.referenceNumber,
                        p.paymentNumber,
                      ]
                        .filter(Boolean)
                        .join(', '),
                    ),
                    ...d.otherSettlements.map(
                      (s) =>
                        `${formatDate(s.day)}, ${formatCurrency(s.amount, currency)}, ${s.kind === 'note' ? 'Credit note' : 'TDS'} ${s.number}`,
                    ),
                  ].join('\n'),
                },
                { label: 'Terms', text: terms },
              ]}
              footerText={design?.footerText}
              signatory={d.signatory}
              paper={(inv.docType === 'pos_bill' && design?.counterPaperSize) || design?.paperSize}
              design={design?.printTemplate}
              show={design?.visibleFields}
            />
          </div>

          <div className="no-print max-w-4xl mx-auto grid gap-5 md:grid-cols-2 items-start">
            {(d.payments.length > 0 || d.otherSettlements.length > 0 || canUseAdvance) && (
              <Sheet title="Money for this bill">
                <ul className="divide-y divide-line">
                  {d.payments.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-x-3 px-4 py-2 text-sm">
                      <span className="min-w-0 flex-1">
                        <span className="font-semibold">{formatCurrency(p.allocatedAmount, currency)}</span>
                        <span className="block text-ink-secondary">
                          {[codeLabel(p.paymentMethod), formatDate(p.paymentDate), p.paymentNumber].join(', ')}
                        </span>
                      </span>
                      {!isCancelled && (
                        <UndoPayment
                          payment={{ id: p.paymentId, paymentNumber: p.paymentNumber, partyType: 'customer' }}
                        />
                      )}
                    </li>
                  ))}
                  {d.otherSettlements.map((s) => (
                    <li key={s.id} className="px-4 py-2 text-sm">
                      <span className="font-semibold">{formatCurrency(s.amount, currency)}</span>
                      <span className="block text-ink-secondary">
                        {s.kind === 'note' ? 'Credit note' : 'TDS'} {s.number}, {formatDate(s.day)}
                      </span>
                    </li>
                  ))}
                  {canUseAdvance && (
                    <li className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                      <span className="min-w-0 flex-1">
                        {inv.customerNameSnapshot} has paid {formatCurrency(advance, currency)} ahead.
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => advanceMutation.mutate()}
                        isLoading={advanceMutation.isPending}
                      >
                        Use it for this bill
                      </Button>
                    </li>
                  )}
                </ul>
              </Sheet>
            )}
            {d.madeFrom.length > 0 && (
              <Sheet title="Made from">
                <ul className="p-4 space-y-1 text-sm">
                  {d.madeFrom.map((s) => (
                    <li key={s.id}>
                      <Link to={SOURCE[s.kind].to(s.id)} className="font-semibold text-brand hover:underline">
                        {s.number}
                      </Link>{' '}
                      <span className="text-ink-secondary">({SOURCE[s.kind].label})</span>
                    </li>
                  ))}
                </ul>
              </Sheet>
            )}
            {!isCancelled && !isDraft && TRAVELS.includes(inv.docType ?? '') && (canCreate || canEdit) && (
              <Sheet title="Sending goods by road?">
                <EwayBillNumberField key={inv.id} invoice={inv} />
              </Sheet>
            )}
            {(canReturn || canCancel) && (
              <Sheet title="Something to put right?">
                <div className="p-4 space-y-3">
                  <p className="text-sm text-ink-secondary">
                    {isDraft
                      ? 'A cancelled draft stays in the list, marked cancelled. Your stock does not change.'
                      : 'Take back only some of the goods, or cancel the whole bill. A cancelled bill stays in the list, and goods that had left your stock go back in.'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {canReturn && (
                      <LinkButton size="sm" variant="secondary" to={`/sales/returns?invoiceId=${inv.id}`}>
                        Take goods back
                      </LinkButton>
                    )}
                    {canCancel && (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => {
                          // Without a saved customer there is no account to keep the money in.
                          setGivingBack(inv.customerId ? 'later' : 'now');
                          setCancelModal(true);
                        }}
                      >
                        Cancel this bill
                      </Button>
                    )}
                  </div>
                </div>
              </Sheet>
            )}
          </div>
        </>
      )}

      <Slip
        open={payModal}
        onClose={() => setPayModal(false)}
        title="Take a payment"
        facts={[
          { label: 'Customer', value: inv?.customerNameSnapshot },
          { label: 'Bill no.', value: inv?.invoiceNumber },
          { label: 'Still to pay', value: formatCurrency(inv?.balanceDue, currency) },
          { label: 'Paying now', value: payAmount && formatCurrency(payAmount, currency) },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            payMutation.mutate();
          }}
        >
          <Input
            label="Amount"
            type="number"
            min="0.01"
            max={Number(inv?.balanceDue ?? 0) || undefined}
            step="0.01"
            value={payAmount}
            onChange={(e) => setPayAmount(e.target.value)}
            required
          />
          <PaymentFields value={payDetails} onChange={setPayDetails} moneyIn />
          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setPayModal(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={payMutation.isPending}>
              Save payment
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <Modal open={cancelModal} onClose={() => setCancelModal(false)} title="Cancel this bill?">
        <div className="space-y-4">
          <p className="text-sm text-ink-secondary">This cannot be undone. The reason is kept with the bill.</p>
          {inv?.irn && (
            <p className="text-sm font-semibold text-status-warningText">
              This bill has an IRN. Cancel the IRN on the e-invoice portal too.
            </p>
          )}
          {inv?.ewayBillNumber && (
            <p className="text-sm font-semibold text-status-warningText">
              This bill has an e-way bill. Cancel that on the e-way bill portal too.
            </p>
          )}
          {paid > 0 && (
            <div className="space-y-3 rounded-md border border-line p-3">
              <p className="text-sm text-ink">
                {inv?.customerNameSnapshot} has paid {formatCurrency(paid, currency)} on this bill. What happens with it?
              </p>
              {inv?.customerId ? (
                <Choice
                  label="What happens with the money?"
                  options={[
                    { id: 'later', label: 'Keep it as paid ahead' },
                    { id: 'now', label: 'Give it back now' },
                  ]}
                  value={givingBack}
                  onChange={setGivingBack}
                />
              ) : (
                <p className="text-sm text-ink-secondary">The customer is not saved, so the money is given back now.</p>
              )}
              {givingBack === 'now' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Select
                    label="Given back by"
                    searchable={false}
                    value={refundMethod}
                    onChange={(e) => {
                      setRefundMethod(e.target.value as PaymentMethod);
                      setRefundAccount('');
                    }}
                  >
                    {MethodOptions()}
                  </Select>
                  <AccountChoice
                    method={refundMethod}
                    moneyIn={false}
                    value={refundAccount}
                    onChange={setRefundAccount}
                  />
                </div>
              )}
            </div>
          )}
          <Input
            label="Why?"
            required
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Wrong customer"
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCancelModal(false)}>
              Keep the bill
            </Button>
            <Button
              variant="danger"
              disabled={cancelReason.trim().length < 2}
              onClick={() => cancelMutation.mutate()}
              isLoading={cancelMutation.isPending}
            >
              Cancel the bill
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
