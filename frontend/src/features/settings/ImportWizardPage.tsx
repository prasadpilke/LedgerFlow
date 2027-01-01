import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { useState, type ChangeEvent } from 'react';
import { Button, LinkButton } from '../../components/ui/Button';
import { PageHeader, Sheet } from '../../components/ui/Card';
import { DataTable } from '../../components/ui/DataTable';
import { Select } from '../../components/ui/Select';
import { Textarea } from '../../components/ui/Textarea';
import { syncEntity, type SyncEntity } from '../../lib/syncCache';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';

type EntityType = 'products' | 'customers' | 'suppliers' | 'opening_stock';

interface PreviewResult {
  entityType: EntityType;
  totalRows: number;
  validCount: number;
  errorCount: number;
  validRows: Array<{ rowNumber: number; normalized: Record<string, unknown> }>;
  errors: Array<{ rowNumber: number; raw: Record<string, string>; error: string }>;
}

interface CommitResult {
  entityType: EntityType;
  importedCount: number;
  skippedErrorCount: number;
}

interface ImportKind {
  label: string;
  /** What one line and several lines hold. */
  one: string;
  many: string;
  needed: string;
  optional: string;
  sample: string;
  /** What the column names alone do not say. */
  note?: string;
  /** Where the result can be seen, and what has to be read again to show it. */
  list: string;
  entity: SyncEntity;
}

const KINDS: Record<EntityType, ImportKind> = {
  products: {
    label: 'Products',
    one: 'product',
    many: 'products',
    needed: 'name, sku, selling_price',
    optional:
      'unit, category, hsn_sac, barcode, purchase_price, tax_rate, min_stock_level, opening_stock, has_expiry, expiry_date, batch_number, is_service, loose_unit, pieces_per_unit, loose_price, loose_barcode',
    sample:
      'name,sku,unit,category,hsn_sac,purchase_price,selling_price,tax_rate,min_stock_level,opening_stock,expiry_date,loose_unit,pieces_per_unit\nSample Paper A4 500 Sheets,PAP-A4-500,pcs,Stationery,4802,210,280,12,20,50,,,\nSample Biscuit Carton,BIS-24,box,Food,1905,200,240,18,2,10,31/03/2028,pcs,24',
    note: 'Give expiry_date for goods that expire, like 31/03/2028. Give loose_unit and pieces_per_unit when a box is also sold by the piece. Write yes under is_service for work sold without stock.',
    list: '/inventory/products',
    entity: 'products',
  },
  customers: {
    label: 'Customers',
    one: 'customer',
    many: 'customers',
    needed: 'name',
    optional: 'customer_type, phone, email, gstin, state, address, opening_balance, credit_limit',
    sample:
      'name,customer_type,phone,email,gstin,state,opening_balance,credit_limit\nSample Traders,business,9876543210,accounts@example.com,,Maharashtra,0,100000',
    list: '/contacts/customers',
    entity: 'customers',
  },
  suppliers: {
    label: 'Suppliers',
    one: 'supplier',
    many: 'suppliers',
    needed: 'name',
    optional: 'contact_person, phone, email, gstin, state, address, opening_balance',
    sample:
      'name,contact_person,phone,email,gstin,state,opening_balance\nSample Paper Mill,Ramesh Gupta,9820012345,sales@example.com,,Maharashtra,0',
    list: '/contacts/suppliers',
    entity: 'suppliers',
  },
  opening_stock: {
    label: 'Opening stock',
    one: 'stock line',
    many: 'stock lines',
    needed: 'sku, quantity',
    optional: 'warehouse_code, unit_cost, expiry_date, batch_number',
    sample: 'sku,quantity,warehouse_code,unit_cost,expiry_date\nPAP-A4-500,100,MAIN,210,',
    note: 'Products that keep expiry dates need an expiry_date here, like 31/03/2028. Each product can get opening stock once in each place. Use Correct stock to change it later.',
    list: '/inventory/stock',
    entity: 'inventories',
  },
};

const count = (n: number, kind: ImportKind) => `${n} ${n === 1 ? kind.one : kind.many}`;

export function ImportWizardPage() {
  const { showToast } = useToast();
  const qc = useQueryClient();

  const [entityType, setEntityType] = useState<EntityType>('products');
  const [csvText, setCsvText] = useState('');
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [saved, setSaved] = useState<CommitResult | null>(null);
  const kind = KINDS[entityType];

  /** Anything found or saved before belongs to the old text. */
  const changeText = (text: string) => {
    setCsvText(text);
    setPreview(null);
    setSaved(null);
  };

  const previewMutation = useMutation({
    mutationFn: () => apiClient.post<PreviewResult>('/imports/preview', { entityType, csvText }),
    onSuccess: (data) => {
      setPreview(data);
      setSaved(null);
    },
    onError: (err) => showToast('error', 'The file could not be read', apiErrorMessage(err)),
  });

  const commitMutation = useMutation({
    mutationFn: () => apiClient.post<CommitResult>('/imports/commit', { entityType, csvText }),
    onSuccess: (data) => {
      syncEntity(qc, KINDS[data.entityType].entity);
      // Emptied, so the same lines cannot be saved twice
      changeText('');
      setSaved(data);
    },
    onError: (err) => showToast('error', 'Nothing was saved', apiErrorMessage(err)),
  });

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') changeText(reader.result);
    };
    reader.readAsText(file);
  };

  const downloadSample = () => {
    const blob = new Blob([kind.sample], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ledgerflow-${entityType}-sample.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5 max-w-5xl">
      <PageHeader
        title="Import data"
        subtitle="Bring in products, customers, suppliers or opening stock from a CSV file. You see any mistakes before anything is saved."
      />

      {saved && (
        <div
          role="status"
          className="p-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-status-successBorder bg-status-successBg text-sm text-status-successText"
        >
          <p>
            <strong className="font-semibold">Saved: {count(saved.importedCount, KINDS[saved.entityType])}.</strong>{' '}
            {saved.skippedErrorCount > 0 &&
              `${count(saved.skippedErrorCount, KINDS[saved.entityType])} with a mistake left out.`}
          </p>
          <LinkButton to={KINDS[saved.entityType].list} size="sm" variant="secondary">
            See the list
          </LinkButton>
        </div>
      )}

      <Sheet title="1. The file">
        <form
          className="p-4 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            previewMutation.mutate();
          }}
        >
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-full sm:w-64">
              <Select
                label="What is in it?"
                searchable={false}
                value={entityType}
                onChange={(e) => {
                  setEntityType(e.target.value as EntityType);
                  changeText('');
                }}
              >
                {Object.entries(KINDS).map(([id, k]) => (
                  <option key={id} value={id}>
                    {k.label}
                  </option>
                ))}
              </Select>
            </div>
            <label className="inline-flex items-center gap-2 h-11 px-4 rounded-md border border-line-strong bg-surface text-sm font-semibold text-ink cursor-pointer hover:border-brand hover:text-brand focus-within:ring-2 focus-within:ring-brand/30">
              <Upload className="h-4 w-4" />
              Choose a CSV file
              <input type="file" accept=".csv,text/csv" className="sr-only" onChange={handleFileUpload} />
            </label>
            <Button type="button" variant="ghost" onClick={downloadSample}>
              Download a sample
            </Button>
          </div>

          <dl className="text-sm space-y-1">
            <div>
              <dt className="inline font-medium text-ink">Columns it must have: </dt>
              <dd className="inline text-ink-secondary">{kind.needed}</dd>
            </div>
            <div>
              <dt className="inline font-medium text-ink">Columns it may have: </dt>
              <dd className="inline text-ink-secondary">{kind.optional}</dd>
            </div>
            {kind.note && <p className="text-ink-secondary">{kind.note}</p>}
          </dl>

          <Textarea
            label="What the file says"
            rows={8}
            required
            placeholder={`Choose a file, or paste the lines here. The first line holds the column names:\n\n${kind.sample}`}
            value={csvText}
            onChange={(e) => changeText(e.target.value)}
          />

          <Button type="submit" disabled={!csvText.trim()} isLoading={previewMutation.isPending}>
            Check the lines
          </Button>
        </form>
      </Sheet>

      {preview && (
        <Sheet title="2. What was found">
          <div className="p-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink">
              <strong className="font-semibold">{count(preview.validCount, kind)} can be saved.</strong>{' '}
              {preview.errorCount > 0 &&
                `${count(preview.errorCount, kind)} with a mistake will be left out. Correct them above and check again, or save the rest now.`}
            </p>
            {preview.validCount > 0 && (
              <Button onClick={() => commitMutation.mutate()} isLoading={commitMutation.isPending}>
                Save {count(preview.validCount, kind)}
              </Button>
            )}
          </div>
          {preview.errors.length > 0 && (
            <div className="border-t border-line max-h-96 overflow-y-auto">
              <DataTable
                bare
                columns={[
                  { key: 'rowNumber', header: 'Line', render: (row) => row.rowNumber },
                  {
                    key: 'error',
                    header: 'What is wrong',
                    render: (row) => <span className="text-status-errorText whitespace-normal">{row.error}</span>,
                  },
                  {
                    key: 'raw',
                    header: 'What the line says',
                    render: (row) => (
                      <span className="whitespace-normal break-words">
                        {Object.values(row.raw).filter(Boolean).join(', ')}
                      </span>
                    ),
                  },
                ]}
                data={preview.errors}
                rowKey={(row) => String(row.rowNumber)}
              />
            </div>
          )}
        </Sheet>
      )}
    </div>
  );
}
