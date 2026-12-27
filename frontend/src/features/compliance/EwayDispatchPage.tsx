import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, Plus, Truck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Card, PageHeader, StatusBadge } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Select } from '../../components/ui/Select';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { SalesInvoice } from '../../types/api';
import { formatCurrency, formatDate } from '../../utils/format';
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
      showToast('success', 'E-way bill file ready', 'Download the JSON and upload it on ewaybillgst.gov.in.');
      setModalOpen(false);
      setSalesInvoiceId('');
      setToPincode('');
      setToState('');
    },
    onError: (e) => showToast('error', 'E-way bill not created', apiErrorMessage(e)),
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

  return (
    <div className="space-y-5">
      <PageHeader
        title="E-Way Dispatch"
        subtitle="Make the JSON file for ewaybillgst.gov.in from a finalized invoice or dispatch challan, then save the number the portal returns"
        actions={
          hasPermission('invoices:edit', 'delivery_challans:edit') && (
            <Button onClick={() => setModalOpen(true)}>
              <Plus className="h-4 w-4" />
              New E-Way Bill
            </Button>
          )
        }
      />

      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-surface-subtle border-b border-line text-left">
            <tr>
              <th className="px-4 py-3 font-medium">EWB No.</th>
              <th className="px-4 py-3 font-medium">Document #</th>
              <th className="px-4 py-3 font-medium">Consignee</th>
              <th className="px-4 py-3 font-medium">Transporter / Vehicle</th>
              <th className="px-4 py-3 font-medium">Mode &amp; Dist</th>
              <th className="px-4 py-3 font-medium">Valid Until</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium text-right">NIC JSON</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {(ewayQ.data?.items ?? []).map((r) => (
              <tr key={r.eway.id}>
                <td className="px-4 py-3 text-xs">
                  {isUploadable(r) && r.eway.ewayBillNumber && (
                    <div className="font-mono font-semibold text-ink">{r.eway.ewayBillNumber}</div>
                  )}
                  {isUploadable(r) && (
                    <Link to={`/sales/invoices/${r.eway.salesInvoiceId}`} className="text-brand hover:underline">
                      {r.eway.ewayBillNumber ? 'Change' : 'Add number from portal'}
                    </Link>
                  )}
                </td>
                <td className="px-4 py-3">
                  <div className="font-medium">{r.invoiceNumber}</div>
                  <div className="text-xs text-ink-secondary">{formatCurrency(r.grandTotal, currency)}</div>
                </td>
                <td className="px-4 py-3">{r.customerName}</td>
                <td className="px-4 py-3 text-xs">
                  <div>{r.eway.transporterName || 'Self / Direct'}</div>
                  <div className="text-ink-secondary font-mono">{r.eway.vehicleNumber || '-'}</div>
                </td>
                <td className="px-4 py-3 text-xs uppercase">{r.eway.transportMode} · {r.eway.distanceKm} km</td>
                <td className="px-4 py-3">{r.eway.validUntil ? formatDate(r.eway.validUntil) : '-'}</td>
                <td className="px-4 py-3"><StatusBadge status={r.eway.status} /></td>
                <td className="px-4 py-3 text-right">
                  {isUploadable(r) ? (
                    <Button size="sm" variant="secondary" onClick={() => downloadEwbJson(r)}>
                      <Download className="h-3.5 w-3.5" />
                      NIC JSON
                    </Button>
                  ) : (
                    <span className="text-xs text-ink-secondary">Old format, create it again</span>
                  )}
                </td>
              </tr>
            ))}
            {(ewayQ.data?.items ?? []).length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-ink-secondary">
                  No e-way bills yet. Click "New E-Way Bill" for any finalized invoice or challan.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="New E-Way Bill">
        <div className="space-y-3">
          <Select label="Sales Invoice / Dispatch Challan" value={salesInvoiceId} onChange={(e) => setSalesInvoiceId(e.target.value)}>
            <option value="">Select Document...</option>
            {(ewayQ.data?.eligibleDocs ?? []).map((d) => (
              <option key={d.id} value={d.id}>
                {d.invoiceNumber} · {d.customerNameSnapshot} ({formatCurrency(d.grandTotal, currency)})
              </option>
            ))}
          </Select>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label="Delivery Pincode"
              inputMode="numeric"
              maxLength={6}
              description="Leave blank to use the saved pincode of the buyer"
              value={toPincode}
              onChange={(e) => setToPincode(e.target.value.replace(/\D/g, ''))}
            />
            <Select label="Delivery State" value={toState} onChange={(e) => setToState(e.target.value)}>
              <option value="">Same as buyer</option>
              {INDIAN_STATES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label="Transporter Name" value={transporterName} onChange={(e) => setTransporterName(e.target.value)} />
            <Input label="Transporter ID / GSTIN" maxLength={15} placeholder="15 characters" value={transporterId} onChange={(e) => setTransporterId(e.target.value.toUpperCase())} />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <Input label="Vehicle Number" placeholder="KA01AB1234" disabled={transportMode !== 'road'} value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())} />
            <Input label="Distance (km)" type="number" min="1" value={distanceKm} onChange={(e) => setDistanceKm(e.target.value)} />
            <Select label="Transport Mode" value={transportMode} onChange={(e) => {
              setTransportMode(e.target.value as 'road' | 'rail' | 'air' | 'ship');
              if (e.target.value !== 'road') setVehicleNumber('');
            }}>
              <option value="road">Road</option>
              <option value="rail">Rail</option>
              <option value="air">Air</option>
              <option value="ship">Ship</option>
            </Select>
          </div>
          <p className="text-xs text-ink-secondary">
            Enter a vehicle number, or a transporter ID if the transporter will add the vehicle.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button disabled={!salesInvoiceId || !distanceKm || !(vehicleNumber || transporterId)} isLoading={createMutation.isPending} onClick={() => createMutation.mutate()}>
              <Truck className="h-4 w-4" />
              Create NIC JSON
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
