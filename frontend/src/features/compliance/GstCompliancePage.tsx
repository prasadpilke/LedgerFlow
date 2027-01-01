import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { PageHeader, Sheet, Totals } from '../../components/ui/Card';
import { DataTable, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { LoadError } from '../../components/ui/LoadError';
import { ConfirmDialog } from '../../components/ui/Modal';
import { Textarea } from '../../components/ui/Textarea';
import { Choice, Tabs } from '../../components/ui/Tabs';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import { formatCurrency, formatDate, todayIso } from '../../utils/format';
import { readGstrRows } from './gstrRows';

interface PortalRow {
  id: string;
  supplierGstin: string;
  supplierName: string | null;
  invoiceNumber: string;
  invoiceDate: string;
  taxableAmount: string;
  totalTax: string;
  invoiceTotal: string;
  matchStatus: string;
}

interface BooksRow {
  id: string;
  supplierGstin: string;
  supplierName: string;
  invoiceNumber: string;
  invoiceDate: string;
  totalTax: string;
  invoiceTotal: string;
  matchStatus: 'missing_in_portal';
}

const SAMPLE_ROWS = `GSTIN of supplier,Trade/Legal name,Invoice number,Invoice Date,Invoice Value,Taxable Value,Integrated Tax,Central Tax,State/UT Tax
27ABCDE1234F1Z5,Sample Supplier,INV-101,05/12/2026,11800,10000,0,900,900`;

const monthName = (period: string) =>
  new Date(`${period}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function MatchBadge({ status }: { status: string }) {
  if (status === 'matched') return <Badge variant="success">Matches</Badge>;
  if (status === 'mismatch') return <Badge variant="warning">Amounts differ</Badge>;
  if (status === 'missing_in_portal') return <Badge variant="danger">Not on the portal</Badge>;
  return <Badge variant="neutral">Not in your purchases</Badge>;
}

/** GST collected and paid in a month, and which purchases are missing on the GST portal. */
export function GstCompliancePage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const currency = activeOrg?.currency || 'INR';

  const [tab, setTab] = useState<'overview' | '2a' | '2b' | 'itc'>('overview');
  const [period, setPeriod] = useState(todayIso().slice(0, 7));
  const [itcReturnType, setItcReturnType] = useState<'2A' | '2B'>('2B');
  const [rawImport, setRawImport] = useState('');
  const [clearing, setClearing] = useState(false);
  const canAdd = hasPermission('purchase_bills:create');

  const overviewQ = useQuery({
    queryKey: ['gst-overview', period, activeOrg?.organizationId],
    queryFn: () =>
      apiClient.get<{
        filingPeriod: string;
        outputTax: { taxableSales: string; cgst: string; sgst: string; igst: string; totalOutputTax: string };
        inputTaxCredit: { taxablePurchases: string; onExpenses: string; totalItc: string };
        netGstPayable: string;
      }>(`/compliance/gst-overview?month=${period}`),
  });

  const portalType = tab === '2a' ? '2A' : tab === '2b' ? '2B' : itcReturnType;
  const portalQ = useQuery({
    queryKey: ['gstr-portal', portalType, period, activeOrg?.organizationId],
    queryFn: () =>
      apiClient.get<{ portalRecords: PortalRow[]; missingInPortal: BooksRow[] }>(
        `/compliance/gstr-portal?returnType=${portalType}&period=${period}`,
      ),
    enabled: tab !== 'overview',
  });

  const importMutation = useMutation({
    mutationFn: async () =>
      apiClient.post<{ importedCount: number; replacedCount: number }>('/compliance/gstr-portal/import', {
        returnType: portalType,
        filingPeriod: period,
        records: readGstrRows(rawImport),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['gstr-portal'] });
      setRawImport('');
      showToast(
        'success',
        `${res.importedCount} ${res.importedCount === 1 ? 'bill' : 'bills'} added and matched`,
        res.replacedCount > 0 ? `${res.replacedCount} of them were here already and are replaced.` : undefined,
      );
    },
    onError: (e) => showToast('error', 'The rows were not added', apiErrorMessage(e)),
  });

  const clearMutation = useMutation({
    mutationFn: () => apiClient.delete(`/compliance/gstr-portal?returnType=${portalType}&period=${period}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['gstr-portal'] });
      setClearing(false);
      showToast('success', 'The rows of this month are gone');
    },
    onError: (e) => showToast('error', 'The rows were not removed', apiErrorMessage(e)),
  });

  const money = (amount: string | number) => formatCurrency(amount, currency);
  const net = Number(overviewQ.data?.netGstPayable ?? 0);

  const portalColumns: ColumnDef<PortalRow>[] = [
    {
      key: 'supplierName',
      header: 'Supplier',
      render: (r) => (
        <>
          <span className="font-semibold">{r.supplierName || 'No name given'}</span>
          <span className="block text-ink-secondary">{r.supplierGstin}</span>
        </>
      ),
    },
    { key: 'invoiceNumber', header: 'Bill no.', render: (r) => r.invoiceNumber },
    { key: 'invoiceDate', header: 'Date', render: (r) => formatDate(r.invoiceDate) },
    { key: 'taxableAmount', header: 'Before GST', align: 'right', render: (r) => money(r.taxableAmount) },
    { key: 'totalTax', header: 'GST', align: 'right', render: (r) => money(r.totalTax) },
    { key: 'matchStatus', header: 'Match', render: (r) => <MatchBadge status={r.matchStatus} /> },
  ];

  const matchColumns: ColumnDef<PortalRow | BooksRow>[] = [
    {
      key: 'supplierName',
      header: 'Supplier',
      render: (r) => (
        <>
          <span className="font-semibold">{r.supplierName || 'No name given'}</span>
          <span className="block text-ink-secondary">{r.supplierGstin}</span>
        </>
      ),
    },
    { key: 'invoiceNumber', header: 'Bill no.', render: (r) => r.invoiceNumber },
    { key: 'invoiceDate', header: 'Date', render: (r) => formatDate(r.invoiceDate) },
    {
      key: 'source',
      header: 'Found in',
      render: (r) => (r.matchStatus === 'missing_in_portal' ? 'Your purchases' : `GSTR-${itcReturnType}`),
    },
    { key: 'totalTax', header: 'GST', align: 'right', render: (r) => money(r.totalTax) },
    { key: 'invoiceTotal', header: 'Total', align: 'right', render: (r) => money(r.invoiceTotal) },
    { key: 'matchStatus', header: 'Match', render: (r) => <MatchBadge status={r.matchStatus} /> },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="GST matching"
        subtitle="GST you collected and paid in a month, and which of your purchases appear in GSTR-2A and 2B."
        actions={
          <div className="w-44">
            <Input label="Month" type="month" value={period} max={todayIso().slice(0, 7)} onChange={(e) => e.target.value && setPeriod(e.target.value)} />
          </div>
        }
      />

      <Tabs
        label="GST views"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'overview', label: monthName(period) },
          { id: '2a', label: 'GSTR-2A' },
          { id: '2b', label: 'GSTR-2B' },
          { id: 'itc', label: 'Match with purchases' },
        ]}
      />

      {tab === 'overview' && overviewQ.isError && <LoadError onRetry={() => void overviewQ.refetch()} />}

      {tab === 'overview' && overviewQ.data && (
        <Totals
          items={[
            {
              label: 'GST on your sales',
              value: money(overviewQ.data.outputTax.totalOutputTax),
              note: (
                <>
                  On sales of {money(overviewQ.data.outputTax.taxableSales)} before GST
                  <span className="block">
                    CGST {money(overviewQ.data.outputTax.cgst)}, SGST {money(overviewQ.data.outputTax.sgst)}, IGST{' '}
                    {money(overviewQ.data.outputTax.igst)}
                  </span>
                </>
              ),
            },
            {
              label: 'GST you can claim back',
              value: money(overviewQ.data.inputTaxCredit.totalItc),
              note: `On purchases of ${money(overviewQ.data.inputTaxCredit.taxablePurchases)} before GST${
                Number(overviewQ.data.inputTaxCredit.onExpenses) > 0
                  ? `, and ${money(overviewQ.data.inputTaxCredit.onExpenses)} on expenses`
                  : ''
              }`,
            },
            {
              label: net < 0 ? 'GST credit left over' : 'GST to pay',
              value: money(Math.abs(net)),
              note: 'GST on sales less the GST you can claim back. Returns are taken off both.',
            },
          ]}
        />
      )}

      {(tab === '2a' || tab === '2b') && (
        <>
          {canAdd && (
          <Sheet title={`Add rows from GSTR-${tab.toUpperCase()}`}>
            <div className="p-4 space-y-3">
              <p className="text-sm text-ink-secondary">
                Download GSTR-{tab.toUpperCase()} of {monthName(period)} from the GST portal as Excel, open the sheet B2B, and
                copy the rows with their headings.
              </p>
              <Textarea
                label="Paste the rows here"
                placeholder={SAMPLE_ROWS}
                value={rawImport}
                onChange={(e) => setRawImport(e.target.value)}
                rows={5}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  disabled={!rawImport.trim()}
                  isLoading={importMutation.isPending}
                  onClick={() => importMutation.mutate()}
                >
                  Add and match
                </Button>
                {(portalQ.data?.portalRecords.length ?? 0) > 0 && (
                  <Button variant="ghost" onClick={() => setClearing(true)}>
                    Remove the rows of this month
                  </Button>
                )}
              </div>
            </div>
          </Sheet>
          )}

          <DataTable
            columns={portalColumns}
            data={portalQ.data?.portalRecords ?? []}
            rowKey={(r) => r.id}
            isLoading={portalQ.isLoading}
            error={portalQ.isError ? apiErrorMessage(portalQ.error) : null}
            emptyTitle={`No GSTR-${tab.toUpperCase()} rows for this month`}
            emptyMessage="Paste them in the box above, or pick another month."
          />
        </>
      )}

      {tab === 'itc' && (
        <>
          <Choice
            label="Match your purchases with"
            className="w-64"
            value={itcReturnType}
            onChange={setItcReturnType}
            options={[
              { id: '2A', label: 'GSTR-2A' },
              { id: '2B', label: 'GSTR-2B' },
            ]}
          />

          <DataTable
            columns={matchColumns}
            data={[...(portalQ.data?.portalRecords ?? []), ...(portalQ.data?.missingInPortal ?? [])]}
            rowKey={(r) => `${r.matchStatus === 'missing_in_portal' ? 'b' : 'p'}-${r.id}`}
            isLoading={portalQ.isLoading}
            error={portalQ.isError ? apiErrorMessage(portalQ.error) : null}
            emptyTitle="Nothing to match this month"
            emptyMessage="Add GSTR-2A or 2B rows first, or pick another month."
          />
        </>
      )}

      <ConfirmDialog
        open={clearing}
        onClose={() => setClearing(false)}
        onConfirm={() => clearMutation.mutate()}
        title={`Remove the GSTR-${portalType} rows of ${monthName(period)}?`}
        message="Only the pasted rows go. Your purchases stay as they are, and you can paste the rows again."
        confirmLabel="Remove rows"
        isLoading={clearMutation.isPending}
      />
    </div>
  );
}
