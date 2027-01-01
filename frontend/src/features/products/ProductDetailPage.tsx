import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { ExpiryMark, ExpiryPopup, NO_DATES, type PackDates } from '../../components/ExpiryPopup';
import { QuickAddProductModal } from '../../components/quick-add';
import { StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { PageHeader, Sheet, Totals } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog } from '../../components/ui/Modal';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { StockQuantity } from '../../components/ui/StockQuantity';
import { MoreFields } from '../../components/ui/MoreFields';
import { Tabs } from '../../components/ui/Tabs';
import { useCanSeeCosts } from '../../hooks/useCanSeeCosts';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { PaginatedData, ProductBatch, ProductDetail, ProductVariant } from '../../types/api';
import { formatCurrency, formatDate, formatSellingPrice } from '../../utils/format';
import { gstLabel } from '../../utils/gstOptions';
import { stockNumber, stockProblem, stockText } from '../../utils/stockUnits';
import { StockCorrection } from '../inventory/StockCorrection';
import { stockRegisterColumns, type StockMove } from '../inventory/stockRegister';

type WarehouseStockRow = NonNullable<ProductDetail['warehouseStock']>[number];

/** One product: stock, prices, variants and history. */
export function ProductDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const canSeeCosts = useCanSeeCosts();
  const currency = activeOrg?.currency || 'INR';

  const [tab, setTab] = useState<'overview' | 'variants' | 'batches'>('overview');
  const [adjOpen, setAdjOpen] = useState(false);
  const [varOpen, setVarOpen] = useState(false);
  const [varName, setVarName] = useState('');
  const [varSku, setVarSku] = useState('');
  const [varBarcode, setVarBarcode] = useState('');
  const [varCost, setVarCost] = useState('');
  const [varPrice, setVarPrice] = useState('');
  const [varStock, setVarStock] = useState('0');
  const [varDates, setVarDates] = useState<PackDates>(NO_DATES);
  const [varDatesOpen, setVarDatesOpen] = useState(false);
  /** The variant in the form, or null for a new one. */
  const [varEditing, setVarEditing] = useState<ProductVariant | null>(null);
  const [varStopping, setVarStopping] = useState<ProductVariant | null>(null);
  const [editOpen, setEditOpen] = useState(false);

  const productQ = useQuery({
    queryKey: ['product', id],
    queryFn: () => apiClient.get<ProductDetail>(`/products/${id}`),
    enabled: Boolean(id),
  });

  const p = productQ.data;
  const varStockDated = Boolean(p?.trackBatches) && stockNumber(varStock, p) > 0;

  const variantsQ = useQuery({
    queryKey: ['product-variants', id],
    queryFn: () => apiClient.get<ProductVariant[]>(`/products/${id}/variants`),
    enabled: Boolean(id),
  });

  const batchesQ = useQuery({
    queryKey: ['product-batches', id],
    queryFn: () =>
      apiClient.get<PaginatedData<ProductBatch>>(
        `/inventory/batches?productId=${id}&includeEmpty=true&limit=50`,
      ),
    enabled: Boolean(id),
  });

  const movementsQ = useQuery({
    queryKey: ['product-movements', id],
    queryFn: () =>
      apiClient.get<PaginatedData<StockMove>>(`/inventory/movements?productId=${id}&limit=50`),
    enabled: Boolean(id),
  });

  const generateBarcodeMutation = useMutation({
    mutationFn: () => apiClient.post(`/products/${id}/generate-barcode`, {}),
    onSuccess: () => {
      syncEntity(qc, 'products', { businessId: activeOrg?.organizationId });
      qc.invalidateQueries({ queryKey: ['product', id] });
      showToast('success', 'New barcode saved');
    },
    onError: (err) => {
      showToast('error', 'The barcode was not made', apiErrorMessage(err));
    },
  });

  const openVariant = (v: ProductVariant | null) => {
    setVarEditing(v);
    setVarName(v?.variantName ?? '');
    setVarSku(v?.sku ?? '');
    setVarBarcode(v?.barcode ?? '');
    setVarCost(Number(v?.purchasePrice) > 0 ? String(Number(v!.purchasePrice)) : '');
    setVarPrice(v?.sellingPrice ? String(Number(v.sellingPrice)) : '');
    setVarStock('0');
    setVarDates(NO_DATES);
    setVarOpen(true);
  };

  const switchVariantMutation = useMutation({
    mutationFn: (v: ProductVariant) =>
      apiClient.put(`/products/${id}/variants/${v.id}`, { isActive: v.status !== 'active' }),
    onSuccess: (_, v) => {
      syncEntity(qc, 'products', { businessId: activeOrg?.organizationId });
      qc.invalidateQueries({ queryKey: ['product-variants', id] });
      setVarStopping(null);
      showToast('success', v.status === 'active' ? 'The variant is no longer sold' : 'The variant is sold again');
    },
    onError: (err) => {
      setVarStopping(null);
      showToast('error', 'The variant was not changed', apiErrorMessage(err));
    },
  });

  const saveVariantMutation = useMutation({
    mutationFn: (dates: PackDates) => {
      const fields = {
        variantName: varName,
        sku: varSku,
        barcode: varBarcode || null,
        ...(canSeeCosts && varCost && { purchasePrice: Number(varCost) }),
        sellingPrice: varPrice ? Number(varPrice) : null,
      };
      if (varEditing) return apiClient.put(`/products/${id}/variants/${varEditing.id}`, fields);
      return apiClient.post(`/products/${id}/variants`, {
        ...fields,
        openingStock: stockNumber(varStock, p),
        ...(varStockDated && {
          openingExpiryDate: dates.expiryDate,
          openingBatchNumber: dates.batchNumber || undefined,
          openingManufacturingDate: dates.manufacturingDate || undefined,
        }),
      });
    },
    onSuccess: () => {
      syncEntity(qc, 'products', { businessId: activeOrg?.organizationId });
      qc.invalidateQueries({ queryKey: ['product', id] });
      qc.invalidateQueries({ queryKey: ['product-variants', id] });
      showToast('success', 'Variant saved');
      for (const key of ['product-batches', 'product-movements', 'batches']) qc.invalidateQueries({ queryKey: [key] });
      setVarOpen(false);
    },
    onError: (err) => {
      showToast('error', 'The variant was not saved', apiErrorMessage(err));
    },
  });

  const placeColumns: ColumnDef<WarehouseStockRow>[] = [
    {
      key: 'warehouseName',
      header: 'Where',
      render: (ws) => (
        <>
          <span className="font-semibold">{ws.warehouseName}</span>
          {ws.variantName && <span className="block text-ink-secondary">{ws.variantName}</span>}
        </>
      ),
    },
    {
      key: 'quantity',
      header: 'In stock',
      align: 'right',
      render: (ws) => <span className="font-semibold">{p && stockText(ws.quantity, p)}</span>,
    },
    { key: 'inTransitQuantity', header: 'On the way', align: 'right', render: (ws) => p && stockText(ws.inTransitQuantity, p) },
    ...(canSeeCosts
      ? [
          {
            key: 'avgCost',
            header: 'Average cost',
            align: 'right' as const,
            render: (ws: WarehouseStockRow) => (ws.avgCost !== null ? formatCurrency(ws.avgCost, currency) : '-'),
          },
        ]
      : []),
  ];

  const variantColumns: ColumnDef<ProductVariant>[] = [
    {
      key: 'variantName',
      header: 'Variant',
      render: (v) => (
        <>
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-semibold">{v.variantName}</span>
            {v.status !== 'active' && <StatusBadge status="inactive" />}
          </span>
          <span className="block text-ink-secondary">{[v.sku, v.barcode].filter(Boolean).join(', ')}</span>
        </>
      ),
    },
    ...(canSeeCosts
      ? [
          {
            key: 'purchasePrice',
            header: 'Purchase price',
            align: 'right' as const,
            render: (v: ProductVariant) =>
              formatCurrency(Number(v.purchasePrice) > 0 ? v.purchasePrice : p?.purchasePrice, currency),
          },
        ]
      : []),
    {
      key: 'sellingPrice',
      header: 'Selling price',
      align: 'right',
      render: (v) => formatSellingPrice(v.sellingPrice ?? p?.sellingPrice, currency),
    },
    {
      key: 'currentStock',
      header: 'In stock',
      align: 'right',
      render: (v) => <span className="font-semibold">{p && stockText(v.currentStock, p)}</span>,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (v) =>
        hasPermission('products:edit') && (
          <RowActions>
            <Button size="sm" variant="ghost" onClick={() => openVariant(v)}>
              Edit
            </Button>
            {v.status === 'active' ? (
              <Button size="sm" variant="ghost" onClick={() => setVarStopping(v)}>
                Stop selling
              </Button>
            ) : (
              <Button size="sm" variant="secondary" onClick={() => switchVariantMutation.mutate(v)}>
                Sell again
              </Button>
            )}
          </RowActions>
        ),
    },
  ];

  const batchColumns: ColumnDef<ProductBatch>[] = [
    {
      key: 'batchNumber',
      header: 'Batch no.',
      render: (b) => (
        <>
          <span className="font-semibold">{b.batchNumber}</span>
          {b.variantName && <span className="block text-ink-secondary">{b.variantName}</span>}
        </>
      ),
    },
    { key: 'warehouseName', header: 'Where', render: (b) => b.warehouseName },
    {
      key: 'expiryDate',
      header: 'Expires on',
      render: (b) => (
        <span className={b.isExpired ? 'font-semibold text-status-errorText' : ''}>
          {formatDate(b.expiryDate)} {b.isExpired ? '(expired)' : ''}
        </span>
      ),
    },
    {
      key: 'quantityAvailable',
      header: 'Left',
      align: 'right',
      render: (b) => <span className="font-semibold">{stockText(b.quantityAvailable, b)}</span>,
    },
    ...(canSeeCosts
      ? [
          {
            key: 'costPrice',
            header: 'Cost',
            align: 'right' as const,
            render: (b: ProductBatch) => formatCurrency(b.costPrice, currency),
          },
        ]
      : []),
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        back={{ to: '/inventory/products', label: 'All products' }}
        title={p?.name || 'Product'}
        subtitle={
          p
            ? [
                `Item code ${p.sku}`,
                p.barcode && `barcode ${p.barcode}`,
                p.hsnSac && `HSN ${p.hsnSac}`,
              ]
                .filter(Boolean)
                .join(', ')
            : undefined
        }
        actions={
          <>
            {p && hasPermission('products:edit') && (
              <Button variant="secondary" onClick={() => setEditOpen(true)}>
                Edit
              </Button>
            )}
            {p && !p.barcode && hasPermission('products:edit') && (
              <Button
                variant="secondary"
                onClick={() => generateBarcodeMutation.mutate()}
                isLoading={generateBarcodeMutation.isPending}
              >
                Make a barcode
              </Button>
            )}
            {p && !p.isService && hasPermission('products:edit') && (
              <Button variant="secondary" onClick={() => openVariant(null)}>
                New variant
              </Button>
            )}
            {p && !p.isService && hasPermission('stock_adjustments:create') && (
              <Button onClick={() => setAdjOpen(true)}>Correct stock</Button>
            )}
          </>
        }
      />

      {p && (
        <Totals
          items={[
            p.isService
              ? { label: 'Stock', value: 'Service', note: 'Billed without stock' }
              : {
                  label: 'In stock',
                  value: stockText(p.currentStock, p),
                  note:
                    Number(p.minStockLevel) > 0
                      ? `Warning at ${stockText(p.minStockLevel, p)}`
                      : 'No low stock warning set',
                  tone:
                    Number(p.minStockLevel) > 0 && Number(p.currentStock) <= Number(p.minStockLevel)
                      ? 'warning'
                      : undefined,
                },
            {
              label: 'Selling price',
              value: formatSellingPrice(p.sellingPrice, currency),
              note:
                p.looseUnitShortName && p.piecesPerUnit
                  ? `1 ${p.looseUnitShortName}: ${formatCurrency(p.loosePrice ?? Number(p.sellingPrice) / p.piecesPerUnit, currency)}, ${p.piecesPerUnit} in 1 ${p.unitShortName}`
                  : undefined,
            },
            ...(p.purchasePrice !== null && p.purchasePrice !== undefined
              ? [{ label: 'Purchase price', value: formatCurrency(p.purchasePrice, currency) }]
              : []),
            { label: 'GST', value: gstLabel(p) },
          ]}
        />
      )}

      <Tabs
        label="Product records"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'overview', label: 'Stock' },
          { id: 'variants', label: `Variants (${variantsQ.data?.length ?? 0})` },
          { id: 'batches', label: `Batches (${batchesQ.data?.items.length ?? 0})` },
        ]}
      />

      {tab === 'overview' && (
        <div className="space-y-5">
          {p?.warehouseStock && p.warehouseStock.length > 0 && (
            <Sheet title="Where it is">
              <DataTable bare columns={placeColumns} data={p.warehouseStock} rowKey={(ws) => ws.id} />
            </Sheet>
          )}

          <Sheet title="What came in and went out">
            <DataTable
              bare
              columns={stockRegisterColumns<StockMove>()}
              data={movementsQ.data?.items ?? []}
              rowKey={(m) => m.id}
              isLoading={movementsQ.isLoading}
              error={movementsQ.isError ? apiErrorMessage(movementsQ.error) : null}
              emptyTitle="Nothing has moved yet"
              emptyMessage="Every purchase, sale, transfer and correction is written down here."
            />
          </Sheet>
        </div>
      )}

      {tab === 'variants' && (
        <DataTable
          columns={variantColumns}
          data={variantsQ.data ?? []}
          rowKey={(v) => v.id}
          isLoading={variantsQ.isLoading}
          error={variantsQ.isError ? apiErrorMessage(variantsQ.error) : null}
          emptyTitle="No variants"
          emptyMessage="Add one when the same product comes in sizes or colours."
        />
      )}

      {tab === 'batches' && (
        <DataTable
          columns={batchColumns}
          data={batchesQ.data?.items ?? []}
          rowKey={(b) => b.id}
          isLoading={batchesQ.isLoading}
          error={batchesQ.isError ? apiErrorMessage(batchesQ.error) : null}
          emptyTitle="No batches"
          emptyMessage={
            p?.trackBatches
              ? 'A batch is written down each time stock with an expiry date comes in.'
              : 'Edit the product and turn on "It has an expiry date" to keep dates for it.'
          }
        />
      )}

      <StockCorrection open={adjOpen} onClose={() => setAdjOpen(false)} productId={id} />

      {p && (
        <QuickAddProductModal
          open={editOpen}
          onClose={() => {
            setEditOpen(false);
            qc.invalidateQueries({ queryKey: ['product', id] });
            qc.invalidateQueries({ queryKey: ['product-batches', id] });
          }}
          editing={{ ...p, variants: undefined }}
        />
      )}

      <ConfirmDialog
        open={Boolean(varStopping)}
        onClose={() => setVarStopping(null)}
        onConfirm={() => varStopping && switchVariantMutation.mutate(varStopping)}
        title="Stop selling this variant?"
        message={`${varStopping?.variantName} is no longer offered on new bills. Its old bills stay, and you can sell it again later.`}
        confirmLabel="Stop selling"
        isLoading={switchVariantMutation.isPending}
      />

      <ExpiryPopup
        open={varOpen && varDatesOpen}
        onClose={() => setVarDatesOpen(false)}
        product={[p?.name, varName].filter(Boolean).join(', ')}
        about={p ? `${stockText(stockNumber(varStock, p), p)} in stock now` : undefined}
        value={varDates}
        onSave={(next) => {
          setVarDates(next);
          setVarDatesOpen(false);
        }}
      />

      <Slip
        open={varOpen}
        onClose={() => setVarOpen(false)}
        title={varEditing ? 'Edit variant' : 'New variant'}
        hint="Another size, colour or pack of the same product."
        facts={[
          { label: 'Product', value: p?.name },
          { label: 'Variant', value: varName },
          { label: 'Selling price', value: formatSellingPrice(varPrice || p?.sellingPrice, currency) },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!varEditing && varStockDated && !varDates.expiryDate) setVarDatesOpen(true);
            else saveVariantMutation.mutate(varDates);
          }}
        >
          <Input
            label="Name"
            placeholder="Red, large"
            value={varName}
            onChange={(e) => setVarName(e.target.value)}
            required
          />
          <Input
            label="Item code"
            placeholder="SHIRT-RED-L"
            value={varSku}
            onChange={(e) => setVarSku(e.target.value)}
            required
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Selling price (optional)"
              type="number"
              min="0"
              step="0.01"
              description="Blank means the same as the product"
              placeholder={p?.sellingPrice ?? undefined}
              value={varPrice}
              onChange={(e) => setVarPrice(e.target.value)}
            />
            {!varEditing && (
              <StockQuantity label="Stock you have now" allowZero item={p} value={varStock} onChange={setVarStock} />
            )}
          </div>
          {!varEditing && varStockDated && (
            <ExpiryMark
              value={varDates}
              product={varName || 'this variant'}
              onOpen={() => setVarDatesOpen(true)}
            />
          )}
          <MoreFields>
            <Input
              label="Purchase price (optional)"
              type="number"
              min="0"
              step="0.01"
              placeholder={p?.purchasePrice ?? undefined}
              value={varCost}
              onChange={(e) => setVarCost(e.target.value)}
            />
            <Input
              label="Barcode (optional)"
              value={varBarcode}
              onChange={(e) => setVarBarcode(e.target.value)}
            />
          </MoreFields>
          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setVarOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              isLoading={saveVariantMutation.isPending}
              disabled={Boolean(stockProblem(varStock, p, { allowZero: true }))}
            >
              Save variant
            </Button>
          </SlipFooter>
        </form>
      </Slip>
    </div>
  );
}
