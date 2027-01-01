import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type FormEvent } from 'react';
import { BillPaper, type BillDesign, type PaperSize } from '../../components/BillPaper';
import { Button, LinkButton } from '../../components/ui/Button';
import { PageHeader, Sheet } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { Choice, Tabs } from '../../components/ui/Tabs';
import { Textarea } from '../../components/ui/Textarea';
import { ToggleRow } from '../../components/ui/ToggleSwitch';
import { useBusinessImages } from '../../hooks/useBusinessImages';
import { salesDocName } from '../../lib/salesDocs';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import { daysUntil, financialYearStart, formatCurrency, formatDate, todayIso } from '../../utils/format';
import { buildWhatsAppShareUrl } from '../../utils/whatsapp';
import { OrgSettingsPage, SettingsForm, useSaveSettings, type OrgDetails } from './OrgSettingsPage';

// ---------------------------------------------------------------------------
// 1. DOCUMENT DESIGN
// ---------------------------------------------------------------------------

const DESIGNS: Array<{ id: BillDesign; label: string; about: string }> = [
  { id: 'classic', label: 'Bill book', about: 'Ruled like a page of a paper bill book' },
  { id: 'compact', label: 'Close lines', about: 'More items fit on one page' },
  { id: 'modern', label: 'Shaded heading', about: 'Your business name on a grey band' },
  { id: 'detailed', label: 'With a GST table', about: 'Adds the GST of each rate under the items' },
];

const sampleItem = (name: string, unit: string, quantity: number, rate: number, discount: number, gst: number) => {
  const taxable = quantity * rate - discount;
  const taxAmount = (taxable * gst) / 100;
  return {
    name,
    hsnSac: '7318',
    unit,
    quantity: String(quantity),
    unitPrice: String(rate),
    discountAmount: String(discount),
    taxRate: String(gst),
    taxAmount: String(taxAmount),
    lineTotal: String(taxable + taxAmount),
  };
};

export function DocumentDesignerPage() {
  return (
    <OrgSettingsPage
      title="Document design"
      subtitle="How your bills look on paper and in the links you send."
      className=""
    >
      {(org) => <DesignForm org={org} />}
    </OrgSettingsPage>
  );
}

function DesignForm({ org: { organization, invoiceSettings: saved } }: { org: OrgDetails }) {
  const saveMutation = useSaveSettings();
  const [design, setDesign] = useState<BillDesign>(saved.printTemplate);
  const [paper, setPaper] = useState<PaperSize>(saved.paperSize);
  const [counterPaper, setCounterPaper] = useState<PaperSize | 'same'>(saved.counterPaperSize ?? 'same');
  const [fields, setFields] = useState({ ...saved.visibleFields, bankDetails: saved.showBankDetails });
  const show = (patch: Record<string, boolean>) => setFields((p) => ({ ...p, ...patch }));
  const { hsn, discount, batch, bankDetails }: Record<string, boolean | undefined> = fields;

  const { addressLine1, addressLine2, city, state, pinCode } = organization;
  const address = [addressLine1, addressLine2, city, state, pinCode].filter(Boolean).join(', ');
  const withGst = Boolean(organization.gstRegistered && organization.gstin);
  const items = [
    {
      ...sampleItem('First item', 'PCS', 10, 120, 100, withGst ? 18 : 0),
      batches: [{ batchNumber: 'A12', expiryDate: '2028-03-31' }],
    },
    sampleItem('Second item', 'KGS', 2.5, 80, 0, withGst ? 5 : 0),
  ];
  const tax = withGst ? 208 : 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[21rem_minmax(0,1fr)] gap-5 items-start">
      <SettingsForm
        title="Your choices"
        saveLabel="Save design"
        isSaving={saveMutation.isPending}
        onSave={() =>
          saveMutation.mutate({
            printTemplate: design,
            paperSize: paper,
            counterPaperSize: counterPaper === 'same' ? null : counterPaper,
            visibleFields: fields,
            showBankDetails: Boolean(bankDetails),
          })
        }
      >
        <div>
          <p className="mb-1 text-sm font-medium text-ink">Paper</p>
          <Choice
            label="Paper"
            options={[
              { id: 'A4', label: 'A4' },
              { id: 'A5', label: 'A5' },
              { id: 'thermal_80mm', label: '80 mm roll' },
            ]}
            value={paper}
            onChange={setPaper}
          />
        </div>
        <Select
          label="Paper for counter bills"
          searchable={false}
          value={counterPaper}
          onChange={(e) => setCounterPaper(e.target.value as typeof counterPaper)}
        >
          <option value="same">The same paper</option>
          <option value="thermal_80mm">80 mm roll</option>
          <option value="A4">A4</option>
          <option value="A5">A5</option>
        </Select>
        <fieldset className="min-w-0">
          <legend className="mb-1 text-sm font-medium text-ink">Layout</legend>
          <div className="divide-y divide-line border border-line rounded-md">
            {DESIGNS.map((d) => (
              <label key={d.id} className="flex items-start gap-3 px-3 py-2.5 text-sm cursor-pointer">
                <input
                  type="radio"
                  name="bill-design"
                  className="mt-0.5 h-4 w-4"
                  checked={design === d.id}
                  onChange={() => setDesign(d.id)}
                />
                <span>
                  <span className="block font-medium text-ink">{d.label}</span>
                  <span className="block text-ink-secondary">{d.about}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="divide-y divide-line border-y border-line">
          <ToggleRow label="HSN/SAC column" checked={hsn !== false} onChange={(on) => show({ hsn: on })} />
          <ToggleRow
            label="Discount column"
            checked={discount !== false}
            onChange={(on) => show({ discount: on })}
          />
          <ToggleRow
            label="Batch and expiry date"
            about="For goods that have them"
            checked={batch !== false}
            onChange={(on) => show({ batch: on })}
          />
          <ToggleRow
            label="Bank details"
            about={saved.bankDetails ? undefined : 'Nothing to print yet. Type them in under Invoice settings.'}
            checked={Boolean(bankDetails)}
            onChange={(on) => show({ bankDetails: on })}
          />
        </div>
      </SettingsForm>

      <section aria-label="Sample bill" className="min-w-0">
        <p className="mb-2 text-sm text-ink-secondary">A sample bill with your choices</p>
        <BillPaper
          title={withGst ? 'Tax invoice' : 'Invoice'}
          status="finalized"
          business={{
            name: organization.name,
            address: saved.showBusinessAddress ? address : null,
            phone: organization.phone,
            email: organization.email,
            logoUrl: organization.logoUrl,
            gstin: withGst ? organization.gstin : null,
          }}
          party={{ name: 'Your customer', address: 'Their address' }}
          facts={[
            { label: 'No.', value: `${saved.seriesConfig.tax_invoice?.prefix || saved.invoicePrefix}/0001` },
            { label: 'Date', value: formatDate(todayIso()) },
          ]}
          items={items}
          withGst={withGst}
          sums={{
            subtotal: '1400',
            discountAmount: '100',
            cgstAmount: String(tax / 2),
            sgstAmount: String(tax / 2),
            igstAmount: '0',
            taxAmount: String(tax),
            grandTotal: String(1300 + tax),
            paidAmount: '0',
            balanceDue: String(1300 + tax),
          }}
          currency={organization.currency}
          remarks={[
            { label: 'Notes', text: saved.defaultNotes },
            { label: 'Bank details', text: bankDetails ? saved.bankDetails : null },
            { label: 'Terms', text: saved.defaultPaymentTerms },
          ]}
          footerText={saved.footerText}
          signatory={{ label: saved.signatureLabel || 'Authorized Signatory', signatureUrl: null, stampUrl: null }}
          paper={paper}
          design={design}
          show={{ hsn, discount, batch }}
        />
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. SIGNATORY (WORDS UNDER THE SIGNATURE, AND A PAD TO DRAW ONE)
// ---------------------------------------------------------------------------

export function AuthorizedSignatoryPage() {
  return (
    <OrgSettingsPage
      title="Signatory"
      subtitle="The words under the signature on your bills, and a pad to draw one."
      actions={
        <LinkButton to="/digital-signature" variant="secondary">
          Saved signatures and stamps
        </LinkButton>
      }
    >
      {(org) => (
        <>
          <SignatoryForm saved={org.invoiceSettings} />
          <SignaturePad />
        </>
      )}
    </OrgSettingsPage>
  );
}

function SignatoryForm({ saved }: { saved: OrgDetails['invoiceSettings'] }) {
  const saveMutation = useSaveSettings();
  const [signatureLabel, setSignatureLabel] = useState(saved.signatureLabel ?? '');
  const [showSignature, setShowSignature] = useState(saved.showSignature);

  return (
    <SettingsForm
      title="Under the signature"
      saveLabel="Save signatory"
      isSaving={saveMutation.isPending}
      onSave={() => saveMutation.mutate({ signatureLabel, showSignature })}
    >
      <Input
        label="Words under the signature"
        placeholder="Authorized Signatory"
        maxLength={120}
        value={signatureLabel}
        onChange={(e) => setSignatureLabel(e.target.value)}
      />
      <ToggleRow
        label="Put the signature on new bills"
        about="Every new bill starts with your default signature and stamp on it."
        checked={showSignature}
        onChange={setShowSignature}
      />
    </SettingsForm>
  );
}

function SignaturePad() {
  const { uploadMutation } = useBusinessImages();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const [hasDrawing, setHasDrawing] = useState(false);

  /** Pointer position in canvas pixels; the canvas is scaled down on narrow screens. */
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return [
      ((e.clientX - r.left) * e.currentTarget.width) / r.width,
      ((e.clientY - r.top) * e.currentTarget.height) / r.height,
    ] as const;
  };

  const clearDrawing = () => {
    const c = canvasRef.current;
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setHasDrawing(false);
  };

  const saveDrawing = () => {
    canvasRef.current?.toBlob((blob) => {
      if (!blob) return;
      uploadMutation.mutate(
        { kind: 'signature', file: blob, name: 'Drawn signature' },
        { onSuccess: clearDrawing },
      );
    }, 'image/png');
  };

  return (
    <Sheet title="Draw a signature">
      <div className="p-4 space-y-3">
        <p className="text-sm text-ink-secondary">Write in the box with your finger, a pen or the mouse.</p>
        <canvas
          ref={canvasRef}
          width={440}
          height={140}
          onPointerDown={(e) => {
            const ctx = e.currentTarget.getContext('2d');
            if (!ctx) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drawingRef.current = true;
            ctx.beginPath();
            ctx.moveTo(...point(e));
          }}
          onPointerMove={(e) => {
            const ctx = e.currentTarget.getContext('2d');
            if (!drawingRef.current || !ctx) return;
            ctx.lineWidth = 2;
            ctx.strokeStyle = '#111C26';
            ctx.lineTo(...point(e));
            ctx.stroke();
            setHasDrawing(true);
          }}
          onPointerUp={() => {
            drawingRef.current = false;
          }}
          className="border border-line-strong rounded-md bg-white cursor-crosshair max-w-full touch-none"
        />
        <div className="flex gap-2">
          <Button onClick={saveDrawing} disabled={!hasDrawing} isLoading={uploadMutation.isPending}>
            Save signature
          </Button>
          <Button variant="secondary" onClick={clearDrawing} disabled={!hasDrawing}>
            Clear
          </Button>
        </div>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------
// 3. NUMBERING
// ---------------------------------------------------------------------------

const DEFAULT_LETTERS: Record<string, string> = {
  tax_invoice: 'INV',
  pos_bill: 'POS',
  proforma: 'PF',
  dispatch_challan: 'DC',
  export_tax: 'EXP',
  export_proforma: 'EPF',
  sales_adjustment: 'ADJ',
};

interface Series {
  /** The kind of sales document, or "purchase". */
  key: string;
  prefix: string;
  fyReset: boolean;
}

export function NumberingSeriesPage() {
  return (
    <OrgSettingsPage
      title="Numbering"
      subtitle="The letters in front of each number. New letters start a new count from 1, and so does a change of the April box."
      className="max-w-4xl"
    >
      {(org) => <NumberingForm saved={org.invoiceSettings} />}
    </OrgSettingsPage>
  );
}

function NumberingForm({ saved }: { saved: OrgDetails['invoiceSettings'] }) {
  const saveMutation = useSaveSettings();
  const [series, setSeries] = useState<Series[]>([
    ...Object.entries(DEFAULT_LETTERS).map(([key, letters]) => ({
      key,
      prefix: saved.seriesConfig[key]?.prefix || (key === 'tax_invoice' ? saved.invoicePrefix : letters),
      fyReset: saved.seriesConfig[key]?.fyReset ?? true,
    })),
    { key: 'purchase', prefix: saved.purchasePrefix, fyReset: true },
  ]);
  const update = (key: string, patch: Partial<Series>) =>
    setSeries((prev) => prev.map((s) => (s.key === key ? { ...s, ...patch } : s)));

  const save = (e: FormEvent) => {
    e.preventDefault();
    const letters = Object.fromEntries(series.map((s) => [s.key, s.prefix]));
    saveMutation.mutate({
      invoicePrefix: letters.tax_invoice,
      purchasePrefix: letters.purchase,
      seriesConfig: Object.fromEntries(
        series.filter((s) => s.key !== 'purchase').map(({ key, prefix, fyReset }) => [key, { prefix, fyReset }]),
      ),
    });
  };

  const startYear = Number(financialYearStart().slice(0, 4));
  const thisYear = `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;
  const nameOf = (key: string) => (key === 'purchase' ? 'Purchase bill' : salesDocName(key));
  const example = (s: Series) => (s.fyReset ? `${s.prefix}/${thisYear}/0001` : `${s.prefix}-0001`);
  /** The sales papers share one list of numbers, and GST allows 16 characters in a bill number. */
  const lettersProblem = (s: Series): string | undefined => {
    if (!s.prefix || s.key === 'purchase') return undefined;
    const twin = series.find((o) => o.key !== s.key && o.key !== 'purchase' && o.prefix === s.prefix);
    if (twin) return `${nameOf(twin.key)} has these too`;
    return example(s).length > 16 ? 'Too long' : undefined;
  };

  const columns: ColumnDef<Series>[] = [
    { key: 'name', header: 'Document', render: (s) => <span className="font-semibold">{nameOf(s.key)}</span> },
    {
      key: 'prefix',
      header: 'Starts with',
      render: (s) => (
        <div className="w-28">
          <Input
            aria-label={`Letters for ${nameOf(s.key)}`}
            required
            maxLength={10}
            error={lettersProblem(s)}
            value={s.prefix}
            onChange={(e) => update(s.key, { prefix: e.target.value.toUpperCase().replace(/[^A-Z0-9/-]/g, '') })}
          />
        </div>
      ),
    },
    {
      key: 'fyReset',
      header: 'From 1 again every April',
      align: 'center',
      render: (s) => (
        <input
          type="checkbox"
          className="h-5 w-5 align-middle"
          aria-label={`${nameOf(s.key)} numbers start from 1 again every April`}
          checked={s.fyReset}
          disabled={s.key === 'purchase'}
          onChange={(e) => update(s.key, { fyReset: e.target.checked })}
        />
      ),
    },
    {
      key: 'example',
      header: 'Looks like',
      render: example,
    },
  ];

  return (
    <form onSubmit={save} className="space-y-4">
      <DataTable columns={columns} data={series} rowKey={(s) => s.key} />
      <div className="flex justify-end">
        <Button type="submit" disabled={series.some(lettersProblem)} isLoading={saveMutation.isPending}>
          Save numbering
        </Button>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------------------
// 4. BUSINESS RULES
// ---------------------------------------------------------------------------

export function ModulePreferencesPage() {
  return (
    <OrgSettingsPage title="Business rules" subtitle="When a sale is stopped, and when a discount needs approval.">
      {(org) => <RulesForm saved={org.settings} />}
    </OrgSettingsPage>
  );
}

function RulesForm({ saved }: { saved: OrgDetails['settings'] }) {
  const saveMutation = useSaveSettings();
  const [allowNegativeStock, setAllowNegativeStock] = useState(saved.allowNegativeStock);
  const [blockExpiredSales, setBlockExpiredSales] = useState(saved.blockExpiredSales);
  const [discountLimit, setDiscountLimit] = useState(String(Number(saved.discountApprovalThreshold)));

  return (
    <SettingsForm
      title="Selling"
      saveLabel="Save rules"
      isSaving={saveMutation.isPending}
      onSave={() =>
        saveMutation.mutate({ allowNegativeStock, blockExpiredSales, discountApprovalThreshold: discountLimit })
      }
    >
      <div className="divide-y divide-line border-b border-line">
        <ToggleRow
          label="Keep stock from going below zero"
          about="A sale is stopped when there is not enough in the warehouse."
          checked={!allowNegativeStock}
          onChange={(on) => setAllowNegativeStock(!on)}
        />
        <ToggleRow
          label="Do not sell expired goods"
          about="A batch cannot be billed after its expiry date."
          checked={blockExpiredSales}
          onChange={setBlockExpiredSales}
        />
      </div>
      <div className="max-w-xs">
        <Input
          label="Largest discount without approval (%)"
          type="number"
          required
          min="0"
          max="100"
          step="0.01"
          description="A bill with a larger one stays a draft until somebody approves it under Approvals. 0 means never ask."
          value={discountLimit}
          onChange={(e) => setDiscountLimit(e.target.value)}
        />
      </div>
    </SettingsForm>
  );
}

// ---------------------------------------------------------------------------
// 5. PAYMENT REMINDERS
// ---------------------------------------------------------------------------

interface ReminderRule {
  id: string;
  name: string;
  triggerType: 'before_due' | 'on_due' | 'after_due';
  daysOffset: number;
  channel: 'email' | 'whatsapp' | 'both';
  subjectTemplate: string;
  messageTemplate: string;
  isActive: boolean;
}

interface OpenBill {
  id: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string | null;
  customer_name: string;
  customer_phone: string | null;
  customer_email: string | null;
  balance_due: string;
}

const reminderTime = ({ triggerType, daysOffset }: ReminderRule) =>
  triggerType === 'on_due'
    ? 'On the due date'
    : `${daysOffset} days ${triggerType === 'before_due' ? 'before' : 'after'} the due date`;

const SAMPLE_BILL: OpenBill = {
  id: 'sample',
  invoice_number: 'INV/0001',
  invoice_date: todayIso(),
  due_date: null,
  customer_name: 'Meera Traders',
  customer_phone: null,
  customer_email: null,
  balance_due: '1180',
};

const SEND_LINK =
  'inline-flex items-center h-9 px-3 rounded-md text-sm font-semibold text-brand whitespace-nowrap hover:bg-brand-light transition-colors';

/** Days from today to the due date; less than 0 is late. Without a due date it was due on the bill date. */
const daysToDue = (b: OpenBill) => daysUntil(b.due_date ?? b.invoice_date);

/** The bills a message is meant for today. */
const fitsRule = (rule: ReminderRule, b: OpenBill) => {
  const days = daysToDue(b);
  if (rule.triggerType === 'on_due') return days === 0;
  return rule.triggerType === 'before_due' ? days > 0 && days <= rule.daysOffset : days < 0 && -days >= rule.daysOffset;
};

export function PaymentFollowupsPage() {
  const { activeOrg, hasPermission } = useAuth();
  const canEdit = hasPermission('settings:edit');
  const [showAll, setShowAll] = useState(false);
  const { showToast } = useToast();
  const qc = useQueryClient();
  const currency = activeOrg?.currency || 'INR';

  const q = useQuery({
    queryKey: ['payment-followups', activeOrg?.organizationId],
    queryFn: () => apiClient.get<{ rules: ReminderRule[]; invoices: OpenBill[] }>('/compliance/followups'),
  });

  const [ruleId, setRuleId] = useState('');
  const [edited, setEdited] = useState<Record<string, { subject: string; message: string }>>({});
  const rule = q.data?.rules.find((r) => r.id === ruleId) ?? q.data?.rules[0];
  const text = edited[rule?.id ?? ''] ?? {
    subject: rule?.subjectTemplate ?? '',
    message: rule?.messageTemplate ?? '',
  };
  const edit = (patch: Partial<typeof text>) => {
    if (rule) setEdited((p) => ({ ...p, [rule.id]: { ...text, ...patch } }));
  };

  const saveRuleMutation = useMutation({
    mutationFn: (saved: ReminderRule) =>
      apiClient.post('/compliance/followups', {
        id: saved.id,
        name: saved.name,
        triggerType: saved.triggerType,
        daysOffset: saved.daysOffset,
        channel: saved.channel,
        subjectTemplate: text.subject,
        messageTemplate: text.message,
        isActive: saved.isActive,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['payment-followups'] });
      showToast('success', 'Message saved');
    },
    onError: (e) => showToast('error', 'The message was not saved', apiErrorMessage(e)),
  });

  const fill = (template: string, bill: OpenBill) =>
    template
      .replace(/\{\{customerName\}\}/g, bill.customer_name)
      .replace(/\{\{invoiceNumber\}\}/g, bill.invoice_number)
      .replace(/\{\{amount\}\}/g, formatCurrency(bill.balance_due, currency))
      .replace(/\{\{dueDate\}\}/g, formatDate(bill.due_date ?? bill.invoice_date));

  const openBills = q.data?.invoices ?? [];
  const fitting = rule ? openBills.filter((b) => fitsRule(rule, b)) : openBills;

  const columns: ColumnDef<OpenBill>[] = [
    {
      key: 'customer_name',
      header: 'Customer',
      render: (b) => (
        <>
          <span className="font-semibold">{b.customer_name}</span>
          <span className="block text-ink-secondary">{b.invoice_number}</span>
        </>
      ),
    },
    {
      key: 'due_date',
      header: 'Due on',
      render: (b) => (
        <>
          {formatDate(b.due_date ?? b.invoice_date)}
          {daysToDue(b) < 0 && (
            <span className="block text-status-errorText">
              {-daysToDue(b) === 1 ? '1 day late' : `${-daysToDue(b)} days late`}
            </span>
          )}
        </>
      ),
    },
    {
      key: 'balance_due',
      header: 'Still to pay',
      align: 'right',
      render: (b) => <span className="font-semibold">{formatCurrency(b.balance_due, currency)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (b) => (
        <RowActions>
          {b.customer_phone && (
            <a
              href={buildWhatsAppShareUrl(b.customer_phone, fill(text.message, b))}
              target="_blank"
              rel="noreferrer"
              aria-label={`Remind ${b.customer_name} about ${b.invoice_number} on WhatsApp`}
              className={SEND_LINK}
            >
              WhatsApp
            </a>
          )}
          {b.customer_email && (
            <a
              href={`mailto:${b.customer_email}?subject=${encodeURIComponent(fill(text.subject, b))}&body=${encodeURIComponent(fill(text.message, b))}`}
              aria-label={`Remind ${b.customer_name} about ${b.invoice_number} by email`}
              className={SEND_LINK}
            >
              Email
            </a>
          )}
          {!b.customer_phone && !b.customer_email && (
            <span className="text-ink-secondary">No phone or email saved</span>
          )}
        </RowActions>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Payment reminders"
        subtitle="Pick a message, then send it to anyone who still has to pay. Nothing goes out by itself."
      />
      <div className="grid grid-cols-1 lg:grid-cols-[24rem_minmax(0,1fr)] gap-5 items-start">
        <Sheet title="1. The message">
          <form
            className="p-4 space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (rule) saveRuleMutation.mutate(rule);
            }}
          >
            <Select
              label="When do you send it?"
              searchable={false}
              value={rule?.id ?? ''}
              onChange={(e) => setRuleId(e.target.value)}
            >
              {(q.data?.rules ?? []).map((r) => (
                <option key={r.id} value={r.id}>
                  {reminderTime(r)}
                </option>
              ))}
            </Select>
            <Textarea
              label="Message"
              required
              rows={5}
              readOnly={!canEdit}
              value={text.message}
              onChange={(e) => edit({ message: e.target.value })}
            />
            <Input
              label="Subject of the email"
              required
              readOnly={!canEdit}
              value={text.subject}
              onChange={(e) => edit({ subject: e.target.value })}
            />
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
              {[
                ['{{customerName}}', 'the customer'],
                ['{{invoiceNumber}}', 'the bill number'],
                ['{{amount}}', 'what is still to pay'],
                ['{{dueDate}}', 'the due date'],
              ].map(([code, meaning]) => (
                <div key={code} className="contents">
                  <dt className="font-medium text-ink">{code}</dt>
                  <dd className="text-ink-secondary">{meaning}</dd>
                </div>
              ))}
            </dl>
            <div className="border-t border-line pt-3">
              <p className="mb-1 text-sm font-medium text-ink">Your customer reads</p>
              <p className="text-sm text-ink-secondary whitespace-pre-line break-words">
                {fill(text.message, fitting[0] ?? openBills[0] ?? SAMPLE_BILL)}
              </p>
            </div>
            {canEdit && (
              <Button type="submit" variant="secondary" disabled={!rule} isLoading={saveRuleMutation.isPending}>
                Save message
              </Button>
            )}
          </form>
        </Sheet>

        <Sheet title="2. Send it">
          <div className="p-4 border-b border-line">
            <Choice
              label="Which bills?"
              options={[
                { id: 'rule', label: `Due for this message (${fitting.length})` },
                { id: 'all', label: `All unpaid bills (${openBills.length})` },
              ]}
              value={showAll ? 'all' : 'rule'}
              onChange={(id) => setShowAll(id === 'all')}
            />
          </div>
          <DataTable
            bare
            columns={columns}
            data={showAll ? openBills : fitting}
            rowKey={(b) => b.id}
            isLoading={q.isLoading}
            error={q.isError ? apiErrorMessage(q.error) : null}
            emptyTitle={openBills.length > 0 ? 'No bill needs this message today' : 'Everybody has paid'}
            emptyMessage={
              openBills.length > 0
                ? 'Choose another message, or look at all unpaid bills.'
                : 'Bills that still have to be paid are listed here.'
            }
          />
        </Sheet>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 6. MERGE DUPLICATES
// ---------------------------------------------------------------------------

interface DuplicateRecord {
  id: string;
  name: string;
  sku?: string;
  phone?: string | null;
  gstin?: string | null;
}

/** Two records often have the same name, so the code or number tells them apart. */
const recordName = ({ name, sku, phone, gstin }: DuplicateRecord) => {
  const extra = sku || phone || gstin;
  return extra ? `${name} (${extra})` : name;
};

export function DataCleanupPage() {
  const { activeOrg } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const [tab, setTab] = useState<'products' | 'customers' | 'suppliers'>('products');
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [asking, setAsking] = useState(false);

  const dupQ = useQuery({
    queryKey: ['cleanup-duplicates', tab, activeOrg?.organizationId],
    queryFn: () =>
      apiClient.get<{ records: DuplicateRecord[]; suggestedGroups: DuplicateRecord[][] }>(
        `/cleanup/duplicates?type=${tab}`,
      ),
  });
  const records = dupQ.data?.records ?? [];
  const suggestions = dupQ.data?.suggestedGroups ?? [];
  const source = records.find((r) => r.id === sourceId);
  const target = records.find((r) => r.id === targetId);

  const choose = (goes: string, stays: string) => {
    setSourceId(goes);
    setTargetId(stays);
  };

  const mergeMutation = useMutation({
    mutationFn: () => apiClient.post('/cleanup/merge', { type: tab, sourceId, targetId }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['cleanup-duplicates'] });
      syncEntity(qc, tab, { businessId: activeOrg?.organizationId });
      showToast('success', 'The two are now one');
      choose('', '');
      setAsking(false);
    },
    onError: (e) => showToast('error', 'They were not merged', apiErrorMessage(e)),
  });

  const options = records.map((r) => (
    <option key={r.id} value={r.id}>
      {recordName(r)}
    </option>
  ));

  return (
    <div className="space-y-5 max-w-4xl">
      <PageHeader
        title="Merge duplicates"
        subtitle="The same product, customer or supplier saved twice? Make it one, with all its bills."
      />

      <Tabs
        label="What to merge"
        value={tab}
        onChange={(id) => {
          setTab(id);
          choose('', '');
        }}
        tabs={[
          { id: 'products', label: 'Products' },
          { id: 'customers', label: 'Customers' },
          { id: 'suppliers', label: 'Suppliers' },
        ]}
      />

      {dupQ.isError && (
        <p role="alert" className="text-sm text-status-errorText">
          {apiErrorMessage(dupQ.error)}
        </p>
      )}

      {suggestions.length > 0 && (
        <Sheet title="These look the same">
          <ul className="divide-y divide-line">
            {suggestions.map((group) => (
              <li key={group[0].id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <span className="text-sm text-ink">{group.map(recordName).join(' and ')}</span>
                <Button size="sm" variant="secondary" onClick={() => choose(group[1].id, group[0].id)}>
                  Choose these
                </Button>
              </li>
            ))}
          </ul>
        </Sheet>
      )}

      <Sheet title="Which two are the same?">
        <div className="p-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select label="This one goes" value={sourceId} onChange={(e) => setSourceId(e.target.value)}>
              <option value="">Choose the duplicate</option>
              {options}
            </Select>
            <Select label="This one stays" value={targetId} onChange={(e) => setTargetId(e.target.value)}>
              <option value="">Choose the right one</option>
              {options}
            </Select>
          </div>
          <Button disabled={!source || !target || source === target} onClick={() => setAsking(true)}>
            Merge
          </Button>
        </div>
      </Sheet>

      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        onConfirm={() => mergeMutation.mutate()}
        title="Merge these two?"
        message={`Everything saved for ${source ? recordName(source) : ''} moves to ${target ? recordName(target) : ''}, and the first one is removed.${
          tab === 'products'
            ? ' The stock is added together. If both have a barcode, only the barcode of the one that stays keeps working.'
            : ' What they owe or are owed is added together.'
        } This cannot be undone.`}
        confirmLabel="Merge"
        isLoading={mergeMutation.isPending}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// 7. TRASH
// ---------------------------------------------------------------------------

interface TrashItem {
  entityType: string;
  entityLabel: string;
  id: string;
  documentNumber: string;
  partyOrDescription: string | null;
  documentDate: string;
  amount: string;
  deletedAt: string;
}

export function TrashRecoveryPage() {
  const { activeOrg } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const currency = activeOrg?.currency || 'INR';

  const trashQ = useQuery({
    queryKey: ['trash-items', activeOrg?.organizationId],
    queryFn: () => apiClient.get<{ items: TrashItem[] }>('/trash'),
  });

  const restoreMutation = useMutation({
    mutationFn: ({ entityType, id }: TrashItem) => apiClient.post('/trash/restore', { entityType, entityId: id }),
    onSuccess: (_, item) => {
      // It is back in its own list, and in every report that counts it.
      void qc.invalidateQueries();
      showToast('success', `${item.documentNumber} is back`);
    },
    onError: (e) => showToast('error', 'It was not brought back', apiErrorMessage(e)),
  });

  const columns: ColumnDef<TrashItem>[] = [
    {
      key: 'documentNumber',
      header: 'Document',
      render: (t) => (
        <>
          <span className="font-semibold">{t.documentNumber}</span>
          <span className="block text-ink-secondary whitespace-normal">
            {t.entityType !== 'payment'
              ? t.partyOrDescription
              : t.partyOrDescription === 'customer'
                ? 'From a customer'
                : 'To a supplier'}
          </span>
        </>
      ),
    },
    {
      key: 'entityLabel',
      header: 'What it is',
      render: (t) => t.entityLabel.charAt(0) + t.entityLabel.slice(1).toLowerCase(),
    },
    { key: 'documentDate', header: 'Date', render: (t) => formatDate(t.documentDate) },
    { key: 'amount', header: 'Total', align: 'right', render: (t) => formatCurrency(t.amount, currency) },
    { key: 'deletedAt', header: 'Deleted on', render: (t) => formatDate(t.deletedAt) },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (t) => (
        <RowActions>
          <Button
            size="sm"
            variant="secondary"
            aria-label={`Bring back ${t.documentNumber}`}
            onClick={() => restoreMutation.mutate(t)}
            isLoading={restoreMutation.isPending && restoreMutation.variables?.id === t.id}
          >
            Bring back
          </Button>
        </RowActions>
      ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Trash"
        subtitle="Bills, payments, orders and vouchers that were deleted. Bring one back if it was a mistake."
      />
      <DataTable
        columns={columns}
        data={trashQ.data?.items ?? []}
        rowKey={(t) => `${t.entityType}-${t.id}`}
        isLoading={trashQ.isLoading}
        error={trashQ.isError ? apiErrorMessage(trashQ.error) : null}
        emptyTitle="The trash is empty"
        emptyMessage="Anything you delete from your bills, payments or books lands here first."
      />
    </div>
  );
}
