import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { BillPaper, type BillDesign, type PaperSize } from '../../components/BillPaper';
import { Button } from '../../components/ui/Button';
import { apiClient, ApiClientError } from '../../services/apiClient';
import type { DocumentSignatory } from '../../types/api';
import { codeLabel, formatDate } from '../../utils/format';
import { usePageSeo } from '../../utils/seo';

interface SharedDocumentPayload {
  documentType: string;
  documentLabel: string;
  documentNumber: string;
  documentDate: string;
  dueDate: string | null;
  status: string;
  currencyCode: string;
  gstApplicable: boolean;
  isInterState: boolean;
  business: {
    name: string;
    gstRegistered: boolean;
    gstin: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    bankDetails: string | null;
    termsAndConditions: string | null;
    footerText: string | null;
    logoUrl: string | null;
    printTemplate: BillDesign;
    paperSize: PaperSize;
    visibleFields: Record<string, boolean>;
  };
  customer: {
    name: string;
    phone: string | null;
    gstin: string | null;
    address: string | null;
    placeOfSupply: string | null;
    email?: string | null;
    logoUrl?: string | null;
  };
  signatory?: DocumentSignatory | null;
  ewayBillNumber?: string | null;
  items: Array<{
    name: string;
    sku: string;
    hsnSac: string | null;
    unit: string;
    quantity: string;
    unitPrice: string;
    discountAmount: string;
    taxRate: string;
    taxAmount: string;
    lineTotal: string;
    batches?: Array<{ batchNumber: string; expiryDate: string | null }>;
  }>;
  summary: {
    subtotal: string;
    discountAmount: string;
    taxableAmount: string;
    cgstAmount: string;
    sgstAmount: string;
    igstAmount: string;
    taxAmount: string;
    shippingCharges: string;
    packagingCharges: string;
    additionalCharges: string;
    grandTotal: string;
    paidAmount: string;
    creditedAmount?: string;
    balanceDue: string;
    paymentMethod: string | null;
    referenceNumber: string | null;
    notes: string | null;
  };
  expiresAt: string;
}

/** A document opened from a WhatsApp link, without a login. */
export function SharedDocumentPage() {
  const { token } = useParams<{ token: string }>();

  usePageSeo({
    title: 'Shared document | LedgerFlow',
    noindex: true,
  });

  const docQ = useQuery({
    queryKey: ['public-shared-doc', token],
    queryFn: () => apiClient.get<SharedDocumentPayload>(`/public/share/${token}`),
    enabled: Boolean(token),
    retry: false,
  });

  if (docQ.isLoading) {
    return (
      <div className="min-h-screen bg-surface-bg py-12 px-4">
        <div className="max-w-4xl mx-auto bg-surface border border-line rounded-md p-8 space-y-4">
          <div className="h-6 w-48 bg-surface-subtle border border-line rounded" />
          <div className="h-64 bg-surface-subtle border border-line rounded" />
        </div>
      </div>
    );
  }

  if (docQ.isError || !docQ.data) {
    const apiErr = docQ.error instanceof ApiClientError ? docQ.error : null;
    const isExpired = apiErr?.status === 410 || apiErr?.code === 'SHARE_LINK_EXPIRED';

    return (
      <div className="min-h-screen bg-surface-bg flex items-center justify-center px-4 py-12">
        <div className="max-w-md w-full bg-surface border border-line-strong p-7 sm:p-8">
          <h1 className="text-2xl font-bold">
            {isExpired ? 'This link has expired' : 'We cannot open this link'}
          </h1>
          <p className="mt-2 text-base text-ink-secondary">
            {isExpired
              ? 'A link works for 30 days. Ask the business to send you a new one.'
              : apiErr?.message || 'The link is not correct, or the document is no longer shared.'}
          </p>
          <Link to="/" className="mt-5 inline-block text-base font-semibold text-brand underline underline-offset-4">
            Go to LedgerFlow
          </Link>
        </div>
      </div>
    );
  }

  const d = docQ.data;
  const isReceipt = d.documentType === 'PAYMENT_RECEIPT';
  const partyLabel = isReceipt
    ? d.status === 'outgoing'
      ? 'Paid to'
      : 'Received from'
    : d.documentType === 'INVOICE'
      ? 'Bill to'
      : 'Customer';

  return (
    <div className="min-h-screen bg-surface-bg">
      {/* Hidden when printing */}
      <header className="no-print bg-bar text-bar-on">
        <div className="max-w-4xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-base font-bold text-bar-on">Sent by {d.business.name}</h1>
            <p className="text-sm text-bar-muted">This link works until {formatDate(d.expiresAt)}</p>
          </div>
          <Button type="button" variant="secondary" onClick={() => window.print()}>
            <Printer className="h-4 w-4" strokeWidth={1.75} />
            Print or save as PDF
          </Button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 py-6 sm:py-10 print:p-0">
        <BillPaper
          title={d.documentLabel}
          status={d.status}
          business={d.business}
          partyLabel={partyLabel}
          party={d.customer}
          facts={[
            { label: 'No.', value: d.documentNumber },
            { label: 'Date', value: formatDate(d.documentDate) },
            {
              label: d.documentType === 'QUOTATION' ? 'Valid until' : 'Due on',
              value: d.dueDate && formatDate(d.dueDate),
            },
            { label: 'Place of supply', value: isReceipt ? null : d.customer.placeOfSupply },
            { label: 'Paid by', value: d.summary.paymentMethod && codeLabel(d.summary.paymentMethod) },
            { label: 'Reference', value: d.summary.referenceNumber },
            { label: 'E-way bill no.', value: d.ewayBillNumber },
          ]}
          items={d.items.map((it) => ({ ...it, code: isReceipt ? `Dated ${formatDate(it.sku)}` : it.sku }))}
          isReceipt={isReceipt}
          withGst={d.gstApplicable}
          sums={d.summary}
          balanceWords={d.documentType === 'CREDIT_NOTE' ? { paid: 'Used on bills', left: 'Left to use' } : undefined}
          currency={d.currencyCode || 'INR'}
          remarks={[
            { label: 'Notes', text: d.summary.notes },
            { label: 'Bank details', text: d.business.bankDetails },
            { label: 'Terms', text: d.business.termsAndConditions },
          ]}
          footerText={d.business.footerText}
          signatory={d.signatory}
          paper={d.business.paperSize}
          design={d.business.printTemplate}
          show={d.business.visibleFields}
        />
      </main>
    </div>
  );
}
