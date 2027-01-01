import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BillPaper, type BillDesign, type PaperSize } from '../../components/BillPaper';
import { ExpiryMark, ExpiryPopup, NO_DATES, packPayload, type PackDates } from '../../components/ExpiryPopup';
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
import { Textarea } from '../../components/ui/Textarea';
import { UndoPayment } from '../../components/UndoPayment';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Purchase } from '../../types/api';
import { codeLabel, formatCurrency, formatDate, formatNumber } from '../../utils/format';

interface PurchaseItemRow {
  id: string;
  productNameSnapshot: string;
  skuSnapshot: string;
  unitNameSnapshot: string;
  hsnSacSnapshot: string | null;
  quantity: string;
  unitCost: string;
  discountAmount: string;
  taxRate: string;
  taxAmount: string;
  lineTotal: string;
  trackBatches: boolean;
  batchNumber: string | null;
  expiryDate: string | null;
  returnedQuantity: string;
}

interface PurchaseDetail {
  purchase: Purchase;
  items: PurchaseItemRow[];
  /** What made the amount to pay less. */
  settlements: Array<{
    kind: 'payment' | 'note' | 'tds';
    id: string;
    number: string;
    day: string;
    method: string | null;
    amount: string;
  }>;
  related: Array<{ kind: 'order' | 'delivery' | 'return'; id: string; number: string }>;
  /** Money you have paid this supplier ahead. */
  advance: string;
  /** Your own business, at the top of the paper. */
  organization: {
    name: string;
    logoUrl: string | null;
    phone: string | null;
    email: string | null;
    gstin: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    state: string | null;
    pinCode: string | null;
  };
  supplier: { phone: string | null; email: string | null; address: string | null } | null;
  design: { printTemplate: BillDesign; paperSize: PaperSize } | null;
}

const RELATED: Record<PurchaseDetail['related'][number]['kind'], { label: string; to: string }> = {
  order: { label: 'purchase order', to: '/purchases/orders' },
  delivery: { label: 'delivery', to: '/purchases/receipts' },
  return: { label: 'goods sent back', to: '/purchases/returns' },
};

export function PurchaseDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const currency = activeOrg?.currency || 'INR';

  const [payModal, setPayModal] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payDetails, setPayDetails] = useState(newPaymentDetails());
  const [payKey, setPayKey] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cameBack, setCameBack] = useState<'yes' | 'no'>('no');
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('bank_transfer');
  const [refundAccount, setRefundAccount] = useState('');
  /** Dates that were not known when the bill was written, by line. */
  const [arrived, setArrived] = useState<Record<string, PackDates>>({});
  const [arriveOpen, setArriveOpen] = useState(false);
  /** The line whose expiry date is being asked for. */
  const [datesFor, setDatesFor] = useState<PurchaseItemRow | null>(null);

  const detailQ = useQuery({
    queryKey: ['purchase-detail', id],
    queryFn: () =>
      apiClient.get<PurchaseDetail>(`/purchases/${id}`),
    enabled: Boolean(id),
  });

  const undated = (detailQ.data?.items ?? []).filter((i) => i.trackBatches && !i.expiryDate);

  const nextUndated = (known: Record<string, PackDates>) =>
    undated.find((i) => !known[i.id]?.expiryDate) ?? null;

  const receiveMutation = useMutation({
    mutationFn: () => apiClient.post(`/purchases/${id}/receive`, {
        batches: undated.map((i) => ({
          itemId: i.id,
          ...packPayload(arrived[i.id] ?? NO_DATES),
        })),
      }),
    onSuccess: () => {
      setArriveOpen(false);
      syncEntity(qc, 'purchases');
      showToast('success', 'Goods added to stock');
    },
    onError: (err) => {
      showToast('error', 'The goods were not added to stock', apiErrorMessage(err));
    },
  });

  const payMutation = useMutation({
    mutationFn: () =>
      apiClient.post('/payments', {
        partyType: 'supplier',
        purchaseId: id,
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
    mutationFn: () => apiClient.post('/payments/use-advance', { partyType: 'supplier', billId: id }),
    onSuccess: () => {
      syncEntity(qc, 'payments');
      showToast('success', 'The money you paid ahead is used for this bill');
    },
    onError: (err) => showToast('error', 'The money was not used', apiErrorMessage(err)),
  });

  const cancelMutation = useMutation({
    mutationFn: () =>
      apiClient.post(`/purchases/${id}/cancel`, {
        reason: cancelReason,
        refund:
          paid > 0 && cameBack === 'yes'
            ? { paymentMethod: refundMethod, bankAccountId: refundAccount || undefined }
            : undefined,
      }),
    onSuccess: () => {
      syncEntity(qc, 'purchases');
      syncEntity(qc, 'payments');
      showToast('success', 'Purchase bill cancelled');
      setCancelOpen(false);
    },
    onError: (err) => showToast('error', 'The bill was not cancelled', apiErrorMessage(err)),
  });

  const pur = detailQ.data?.purchase;
  const settlements = detailQ.data?.settlements ?? [];
  const related = detailQ.data?.related ?? [];
  const paid = settlements.filter((s) => s.kind === 'payment').reduce((sum, s) => sum + Number(s.amount), 0);
  const advance = Number(detailQ.data?.advance ?? 0);
  const isOpen = (pur?.status === 'received' || pur?.status === 'partially_paid') && Number(pur.balanceDue) > 0;
  const canPay = isOpen && hasPermission('payments_made:create');
  const canEdit = hasPermission('purchase_bills:edit');
  const org = detailQ.data?.organization;
  const sentBack = (detailQ.data?.items ?? []).filter((i) => Number(i.returnedQuantity) > 0);
  const takenOff = settlements.filter((s) => s.kind !== 'payment').reduce((sum, s) => sum + Number(s.amount), 0);
  // Nothing is owed on a draft or a cancelled bill.
  const isOwed = pur?.status !== 'draft' && pur?.status !== 'cancelled';

  return (
    <div className="space-y-5">
      <div className="no-print">
        <PageHeader
          back={{ to: '/purchases', label: 'All purchase bills' }}
          title={pur ? `${pur.supplierNameSnapshot}, ${pur.purchaseNumber}` : 'Purchase bill'}
          actions={
            pur && (
              <>
                {pur.status === 'draft' && canEdit && (
                  <LinkButton variant="secondary" to={`/purchases/${id}/edit`}>
                    Edit
                  </LinkButton>
                )}
                {pur.status === 'draft' && canEdit && (
                  <Button onClick={() => {
                      if (undated.length === 0) return receiveMutation.mutate();
                      setArriveOpen(true);
                      setDatesFor(nextUndated(arrived));
                    }} isLoading={receiveMutation.isPending}>
                    Goods have arrived
                  </Button>
                )}
                {canPay && (
                  <Button
                    onClick={() => {
                      setPayAmount(String(Number(pur.balanceDue)));
                      setPayDetails(newPaymentDetails('bank_transfer'));
                      setPayKey(newSaveKey(`pur-pay-${id}`));
                      setPayModal(true);
                    }}
                  >
                    Pay this bill
                  </Button>
                )}
                {pur.status !== 'cancelled' && hasPermission('purchase_bills:delete') && (
                  <Button
                    variant="danger"
                    onClick={() => {
                      setCancelReason('');
                      setCameBack('no');
                      setCancelOpen(true);
                    }}
                  >
                    Cancel bill
                  </Button>
                )}
                <Button variant="secondary" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" strokeWidth={1.75} />
                  Print or save as PDF
                </Button>
              </>
            )
          }
        />
      </div>

      {detailQ.isError && <LoadError onRetry={() => detailQ.refetch()} />}

      {pur && org && (
        <>
          <div className="max-w-4xl mx-auto">
            <BillPaper
              title="Purchase bill"
              status={pur.status}
              business={{
                name: org.name,
                logoUrl: org.logoUrl,
                address: [org.addressLine1, org.addressLine2, org.city, org.state, org.pinCode].filter(Boolean).join(', '),
                phone: org.phone,
                email: org.email,
                gstin: org.gstin,
              }}
              partyLabel="Bought from"
              party={{
                name: pur.supplierNameSnapshot,
                gstin: pur.supplierGstinSnapshot,
                ...detailQ.data?.supplier,
              }}
              facts={[
                { label: 'No.', value: pur.purchaseNumber },
                { label: 'Their bill no.', value: pur.supplierInvoiceNumber },
                { label: 'Bill date', value: formatDate(pur.purchaseDate) },
                { label: 'Pay by', value: pur.dueDate && formatDate(pur.dueDate) },
                { label: pur.status === 'draft' ? 'Stock goes to' : 'Stock put in', value: pur.warehouseName },
              ]}
              items={(detailQ.data?.items ?? []).map((i) => ({
                name: i.productNameSnapshot,
                code: i.skuSnapshot,
                hsnSac: i.hsnSacSnapshot,
                unit: i.unitNameSnapshot,
                quantity: i.quantity,
                unitPrice: i.unitCost,
                discountAmount: i.discountAmount,
                taxRate: i.taxRate,
                taxAmount: i.taxAmount,
                lineTotal: i.lineTotal,
                batches: i.expiryDate ? [{ batchNumber: i.batchNumber, expiryDate: i.expiryDate }] : undefined,
              }))}
              withGst={Number(pur.taxAmount) > 0}
              sums={{
                ...pur,
                cgstAmount: '0',
                sgstAmount: '0',
                igstAmount: '0',
                paidAmount: isOwed ? (Number(pur.grandTotal) - Number(pur.balanceDue)).toFixed(2) : '0',
                creditedAmount: takenOff.toFixed(2),
                balanceDue: isOwed ? pur.balanceDue : '0',
              }}
              currency={currency}
              remarks={[
                {
                  label: 'Sent back',
                  text: sentBack
                    .map((i) => `${i.productNameSnapshot}, ${formatNumber(i.returnedQuantity, 3)} ${i.unitNameSnapshot}`)
                    .join('\n'),
                },
                { label: 'Notes', text: pur.notes },
              ]}
              paper={detailQ.data?.design?.paperSize}
              design={detailQ.data?.design?.printTemplate}
            />
          </div>

          <div className="no-print max-w-4xl mx-auto space-y-5">
            {(settlements.length > 0 || (canPay && advance > 0)) && (
              <Sheet title="Money for this bill">
                <ul className="divide-y divide-line">
                  {settlements.map((s) => (
                    <li key={`${s.kind}-${s.id}`} className="flex flex-wrap items-center gap-x-3 px-4 py-2 text-sm">
                      <span className="min-w-0 flex-1">
                        <span className="font-semibold">{formatCurrency(s.amount, currency)}</span>
                        <span className="block text-ink-secondary">
                          {[
                            s.kind === 'payment' ? codeLabel(s.method) : s.kind === 'note' ? 'Debit note' : 'TDS',
                            formatDate(s.day),
                            s.number,
                          ].join(', ')}
                        </span>
                      </span>
                      {s.kind === 'payment' && (
                        <UndoPayment payment={{ id: s.id, paymentNumber: s.number, partyType: 'supplier' }} />
                      )}
                    </li>
                  ))}
                  {canPay && advance > 0 && (
                    <li className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
                      <span className="min-w-0 flex-1">
                        You have paid {pur.supplierNameSnapshot} {formatCurrency(advance, currency)} ahead.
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

            {related.length > 0 && (
              <Sheet title="Belongs to it">
                <ul className="p-4 space-y-1 text-sm">
                  {related.map((r) => (
                    <li key={r.id}>
                      <Link to={RELATED[r.kind].to} className="font-semibold text-brand hover:underline">
                        {r.number}
                      </Link>{' '}
                      <span className="text-ink-secondary">({RELATED[r.kind].label})</span>
                    </li>
                  ))}
                </ul>
              </Sheet>
            )}
          </div>
        </>
      )}

      <Slip
        open={arriveOpen}
        onClose={() => setArriveOpen(false)}
        title="Goods have arrived"
        hint="Look at the packs and write down when the goods expire."
        facts={[
          { label: 'Supplier', value: pur?.supplierNameSnapshot },
          { label: 'Bill no.', value: pur?.purchaseNumber },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const missing = nextUndated(arrived);
            if (missing) setDatesFor(missing);
            else receiveMutation.mutate();
          }}
        >
          <ul className="divide-y divide-line border-y border-line">
            {undated.map((i) => (
              <li key={i.id} className="py-3 space-y-1.5">
                <p className="text-sm font-semibold text-ink">
                  {i.productNameSnapshot}, {formatNumber(i.quantity, 3)} {i.unitNameSnapshot}
                </p>
                <ExpiryMark
                  value={arrived[i.id] ?? NO_DATES}
                  product={i.productNameSnapshot}
                  onOpen={() => setDatesFor(i)}
                />
              </li>
            ))}
          </ul>
          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setArriveOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={receiveMutation.isPending}>
              Add to stock
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <ExpiryPopup
        open={arriveOpen && Boolean(datesFor)}
        onClose={() => setDatesFor(null)}
        product={datesFor?.productNameSnapshot ?? ''}
        about={datesFor ? `${formatNumber(datesFor.quantity, 3)} ${datesFor.unitNameSnapshot}` : undefined}
        value={(datesFor && arrived[datesFor.id]) || NO_DATES}
        onSave={(dates) => {
          if (!datesFor) return;
          const known = { ...arrived, [datesFor.id]: dates };
          setArrived(known);
          setDatesFor(nextUndated(known));
        }}
      />

      <Slip
        open={payModal}
        onClose={() => setPayModal(false)}
        title="Pay this bill"
        facts={[
          { label: 'Supplier', value: pur?.supplierNameSnapshot },
          { label: 'Bill no.', value: pur?.purchaseNumber },
          { label: 'Still to pay', value: formatCurrency(pur?.balanceDue, currency) },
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
            max={Number(pur?.balanceDue ?? 0) || undefined}
            step="0.01"
            value={payAmount}
            onChange={(e) => setPayAmount(e.target.value)}
            required
          />
          <PaymentFields value={payDetails} onChange={setPayDetails} moneyIn={false} />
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

      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title={`Cancel ${pur?.purchaseNumber ?? 'this bill'}?`}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            cancelMutation.mutate();
          }}
        >
          <p className="text-sm text-ink-secondary">
            {pur?.status === 'draft'
              ? 'No stock has come in with it yet, so nothing else changes.'
              : related.some((r) => r.kind === 'delivery')
                ? 'The goods came with a delivery, so they stay in stock. You can make a new bill from that delivery.'
                : 'The goods of this bill leave your stock again. This works only while they are still there.'}{' '}
            This cannot be undone.
          </p>
          {paid > 0 && (
            <div className="space-y-3 rounded-md border border-line p-3">
              <p className="text-sm text-ink">You have paid {formatCurrency(paid, currency)} on this bill.</p>
              <Choice
                label="What happens with the money?"
                options={[
                  { id: 'no', label: 'Keep it as paid ahead' },
                  { id: 'yes', label: 'They gave it back' },
                ]}
                value={cameBack}
                onChange={setCameBack}
              />
              {cameBack === 'yes' && (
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
                  <AccountChoice method={refundMethod} moneyIn value={refundAccount} onChange={setRefundAccount} />
                </div>
              )}
            </div>
          )}
          <Textarea
            label="Why?"
            required
            minLength={2}
            rows={2}
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCancelOpen(false)}>
              Keep the bill
            </Button>
            <Button type="submit" variant="danger" isLoading={cancelMutation.isPending}>
              Cancel bill
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
