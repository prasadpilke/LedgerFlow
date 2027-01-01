import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, LinkButton } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { MoreFields } from '../../components/ui/MoreFields';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { Choice } from '../../components/ui/Tabs';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { SalesInvoice } from '../../types/api';
import { codeLabel, formatCurrency, formatDate } from '../../utils/format';
import { INDIAN_STATES } from '../../utils/indianStates';

interface EwayRow {
  eway: {
    id: string;
    salesInvoiceId: string;
    ewayBillNumber: string | null;
    transporterName: string | null;
    transporterId: string | null;
    vehicleNumber: string | null;
    distanceKm: number;
    transportMode: string;
    validUntil: string | null;
    status: string;
    nicPayload: { billLists?: Array<{ itemList?: unknown[] }> } | null;
  };
  invoiceNumber: string;
  invoiceDate: string;
  docType: string;
  customerName: string;
  grandTotal: string;
  billStatus: string;
}

/** Files made before the export was corrected have no item list and are refused by the portal. */
const isUploadable = (row: EwayRow) => Boolean(row.eway.nicPayload?.billLists?.[0]?.itemList?.length);

export function EwayDispatchPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const currency = activeOrg?.currency || 'INR';

  const [modalOpen, setModalOpen] = useState(false);
  const [salesInvoiceId, setSalesInvoiceId] = useState('');
  const [transporterName, setTransporterName] = useState('');
  const [transporterId, setTransporterId] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [distanceKm, setDistanceKm] = useState('');
  const [toPincode, setToPincode] = useState('');
  const [toState, setToState] = useState('');
  const [transportMode, setTransportMode] = useState<'road' | 'rail' | 'air' | 'ship'>('road');

  const ewayQ = useQuery({
    queryKey: ['eway-bills', activeOrg?.organizationId],
    queryFn: () =>
      apiClient.get<{ items: EwayRow[]; eligibleDocs: SalesInvoice[] }>('/compliance/eway-bills'),
  });
  const chosenDoc = ewayQ.data?.eligibleDocs.find((d) => d.id === salesInvoiceId);

  const createMutation = useMutation({
    mutationFn: () =>
      apiClient.post('/compliance/eway-bills', {
        salesInvoiceId,
        transporterName,
        transporterId,
        vehicleNumber,
        distanceKm: Number(distanceKm),
        transportMode,
        toPincode: toPincode || undefined,
        toState: toState || undefined,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['eway-bills'] });
      showToast('success', 'The file is ready', 'Get it from the list and upload it on ewaybillgst.gov.in.');
      setModalOpen(false);
      setSalesInvoiceId('');
      setToPincode('');
      setToState('');
    },
    onError: (e) => showToast('error', 'The file was not made', apiErrorMessage(e)),
  });

  const downloadEwbJson = (row: EwayRow) => {
    const blob = new Blob([JSON.stringify(row.eway.nicPayload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `eway-${row.eway.ewayBillNumber || row.invoiceNumber}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const columns: ColumnDef<EwayRow>[] = [
    {
      key: 'customerName',
      header: 'Going to',
      render: (r) => (
        <>
          <Link to={`/sales/invoices/${r.eway.salesInvoiceId}`} className="font-semibold text-brand hover:underline">
            {r.customerName}
          </Link>
          <span className="block text-ink-secondary">
            {r.invoiceNumber}, {formatCurrency(r.grandTotal, currency)}
          </span>
        </>
      ),
    },
    {
      key: 'transportMode',
      header: 'Travels by',
      render: (r) => (
        <>
          {codeLabel(r.eway.transportMode)}, {r.eway.distanceKm} km
          {r.eway.vehicleNumber && <span className="block text-ink-secondary">{r.eway.vehicleNumber}</span>}
        </>
      ),
    },
    {
      key: 'transporterName',
      header: 'Transporter',
      render: (r) => r.eway.transporterName || r.eway.transporterId || 'Own vehicle',
    },
    {
      key: 'validUntil',
      header: 'Valid until',
      render: (r) =>
        r.eway.ewayBillNumber && r.eway.validUntil ? `About ${formatDate(r.eway.validUntil)}` : 'After the number is saved',
    },
    {
      key: 'ewayBillNumber',
      header: 'E-way bill no.',
      render: (r) => r.eway.ewayBillNumber || <span className="text-ink-secondary">Not saved yet</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (r) =>
        r.billStatus === 'cancelled' ? (
          <span className="text-ink-secondary">Bill cancelled. Cancel it on the portal too.</span>
        ) : isUploadable(r) ? (
          <RowActions>
            <Button
              size="sm"
              variant="secondary"
              aria-label={`Get the file for ${r.invoiceNumber}`}
              onClick={() => downloadEwbJson(r)}
            >
              Get the file
            </Button>
            <LinkButton
              size="sm"
              variant="ghost"
              to={`/sales/invoices/${r.eway.salesInvoiceId}`}
              aria-label={`${r.eway.ewayBillNumber ? 'Change' : 'Save'} the number of ${r.invoiceNumber}`}
            >
              {r.eway.ewayBillNumber ? 'Change number' : 'Save number'}
            </LinkButton>
          </RowActions>
        ) : (
          <span className="text-ink-secondary">Old file. Please make it again.</span>
        ),
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title="E-way bills"
        subtitle="Make the file for ewaybillgst.gov.in from a bill or a challan, then save the number the portal gives you."
        actions={
          hasPermission('invoices:edit', 'delivery_challans:edit') && (
            <Button onClick={() => setModalOpen(true)}>
              <Plus className="h-4 w-4" />
              New e-way bill
            </Button>
          )
        }
      />

      <DataTable
        columns={columns}
        data={ewayQ.data?.items ?? []}
        rowKey={(r) => r.eway.id}
        isLoading={ewayQ.isLoading}
        error={ewayQ.isError ? apiErrorMessage(ewayQ.error) : null}
        emptyTitle="No e-way bills yet"
        emptyMessage="Make one before goods leave, from any finished bill or challan."
      />

      <Slip
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="New e-way bill"
        hint="This makes the file. You upload it on the e-way bill portal."
        facts={[
          { label: 'Bill or challan', value: chosenDoc?.invoiceNumber },
          { label: 'Customer', value: chosenDoc?.customerNameSnapshot },
          { label: 'Distance', value: distanceKm && `${distanceKm} km` },
          { label: 'Vehicle no.', value: vehicleNumber },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          <Select
            label="For which bill or challan?"
            required
            value={salesInvoiceId}
            onChange={(e) => setSalesInvoiceId(e.target.value)}
          >
            <option value="">Choose a bill or challan</option>
            {(ewayQ.data?.eligibleDocs ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.customerNameSnapshot}, {d.invoiceNumber} ({formatCurrency(d.grandTotal, currency)})
              </option>
            ))}
          </Select>

          <div>
            <p className="mb-1 text-sm font-medium text-ink">How do the goods travel?</p>
            <Choice
              label="How do the goods travel?"
              options={[
                { id: 'road', label: 'Road' },
                { id: 'rail', label: 'Rail' },
                { id: 'air', label: 'Air' },
                { id: 'ship', label: 'Ship' },
              ]}
              value={transportMode}
              onChange={(mode) => {
                setTransportMode(mode);
                if (mode !== 'road') setVehicleNumber('');
              }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Distance in km"
              type="number"
              min="1"
              required
              value={distanceKm}
              onChange={(e) => setDistanceKm(e.target.value)}
            />
            <Input
              label="Vehicle no."
              placeholder="KA01AB1234"
              disabled={transportMode !== 'road'}
              description={transportMode === 'road' ? undefined : 'Only for goods that go by road'}
              value={vehicleNumber}
              onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
            />
            <Input
              label="Transporter's name (optional)"
              value={transporterName}
              onChange={(e) => setTransporterName(e.target.value)}
            />
            <Input
              label="Transporter ID"
              maxLength={15}
              description="15 characters, or their GSTIN"
              value={transporterId}
              onChange={(e) => setTransporterId(e.target.value.toUpperCase())}
            />
          </div>
          <p className="text-sm text-ink-secondary">
            Fill in the vehicle no., or the transporter ID if the transporter will add the vehicle later.
          </p>

          <MoreFields label="Delivering to another place?">
            <p className="text-sm text-ink-secondary">Leave these empty to use the customer&apos;s own address.</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="PIN code"
                inputMode="numeric"
                maxLength={6}
                value={toPincode}
                onChange={(e) => setToPincode(e.target.value.replace(/\D/g, ''))}
              />
              <Select label="State" value={toState} onChange={(e) => setToState(e.target.value)}>
                <option value="">Same as the customer</option>
                {INDIAN_STATES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </div>
          </MoreFields>

          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!salesInvoiceId || !distanceKm || !(vehicleNumber || transporterId)}
              isLoading={createMutation.isPending}
            >
              Make the file
            </Button>
          </SlipFooter>
        </form>
      </Slip>
    </div>
  );
}
