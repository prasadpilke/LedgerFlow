import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { QuickAddWarehouseModal } from '../../components/quick-add';
import { ExpiryMark, ExpiryPopup, NO_DATES, packPayload, type PackDates } from '../../components/ExpiryPopup';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { StockQuantity } from '../../components/ui/StockQuantity';
import { Choice } from '../../components/ui/Tabs';
import { useWarehouseChoice, warehouseLabel } from '../../hooks/useWarehouseChoice';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { PaginatedData, Product, ProductBatch, ProductDetail } from '../../types/api';
import { formatDate } from '../../utils/format';
import { stockNumber, stockProblem, stockText } from '../../utils/stockUnits';

/** The form that adds stock by hand or takes it away, for one place and, with expiry dates, one batch. */
export function StockCorrection({
  open,
  onClose,
  productId: startWith,
}: {
  open: boolean;
  onClose: () => void;
  /** Leave out to let people choose the product. */
  productId?: string;
}) {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const orgId = activeOrg?.organizationId;

  const [productId, setProductId] = useState(startWith ?? '');
  const [variantId, setVariantId] = useState('');
  const [type, setType] = useState<'positive' | 'negative'>('positive');
  const [quantity, setQuantity] = useState('1');
  const [dates, setDates] = useState<PackDates>(NO_DATES);
  const [datesOpen, setDatesOpen] = useState(false);
  const [batchId, setBatchId] = useState('');
  const [remarks, setRemarks] = useState('');
  const [whQuickOpen, setWhQuickOpen] = useState(false);
  const [whInitialName, setWhInitialName] = useState('');
  const { warehouses, warehouseId, setWarehouseId, addWarehouse } = useWarehouseChoice('stock', open);

  useEffect(() => {
    if (!open) return;
    setProductId(startWith ?? '');
    setVariantId('');
    setType('positive');
    setQuantity('1');
    setDates(NO_DATES);
    setDatesOpen(false);
    setBatchId('');
    setRemarks('');
  }, [open, startWith]);

  const productsQ = useQuery({
    queryKey: ['products-lookup', orgId],
    queryFn: () => apiClient.getAll<Product>('/products?status=active'),
    enabled: open && !startWith,
  });
  const productQ = useQuery({
    queryKey: ['product', productId],
    queryFn: () => apiClient.get<ProductDetail>(`/products/${productId}`),
    enabled: open && Boolean(productId),
  });
  const product = productId ? productQ.data : undefined;
  const dated = Boolean(product?.trackBatches);
  const variants = product?.variants ?? [];

  const batchesQ = useQuery({
    queryKey: ['batches', 'correction', productId, warehouseId],
    queryFn: () =>
      apiClient.get<PaginatedData<ProductBatch>>(
        `/inventory/batches?productId=${productId}&warehouseId=${warehouseId}&limit=100`,
      ),
    enabled: open && dated && type === 'negative' && Boolean(warehouseId),
  });
  const batches = (batchesQ.data?.items ?? []).filter((b) => (b.variantId ?? '') === variantId);

  const inStock = Number(
    product?.warehouseStock?.find((s) => s.warehouseId === warehouseId && (s.variantId ?? '') === variantId)
      ?.quantity ?? 0,
  );
  const change = stockNumber(quantity, product);
  const effect = product
    ? `Stock goes from ${stockText(inStock, product)} to ${stockText(inStock + (type === 'positive' ? change : -change), product)}`
    : undefined;

  const save = useMutation({
    mutationFn: () =>
      apiClient.post('/inventory/adjustments', {
        productId,
        variantId: variantId || null,
        warehouseId: warehouseId || undefined,
        adjustmentType: type,
        quantity: change,
        ...(dated && type === 'positive' && packPayload(dates)),
        ...(dated && type === 'negative' && { batchId: batchId || null }),
        remarks: remarks || undefined,
      }),
    onSuccess: () => {
      syncEntity(qc, 'inventories', { businessId: orgId });
      for (const key of ['product', 'product-movements', 'product-batches', 'product-variants', 'batches', 'undated-stock']) {
        qc.invalidateQueries({ queryKey: [key] });
      }
      showToast('success', 'Stock corrected');
      onClose();
    },
    onError: (err) => showToast('error', 'The stock was not changed', apiErrorMessage(err)),
  });

  return (
    <>
      <Slip
        open={open}
        onClose={onClose}
        title="Correct stock"
        hint="For when the shelf and the app do not agree."
        facts={[
          { label: 'Product', value: product?.name },
          { label: 'What changes', value: effect },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (dated && type === 'positive' && !dates.expiryDate) setDatesOpen(true);
            else save.mutate();
          }}
        >
          {!startWith && (
            <Select
              label="Product"
              required
              searchable
              value={productId}
              onChange={(e) => {
                setProductId(e.target.value);
                setVariantId('');
                setBatchId('');
                setDates(NO_DATES);
                const chosen = productsQ.data?.items.find((p) => p.id === e.target.value);
                if (chosen?.trackBatches && type === 'positive') setDatesOpen(true);
              }}
            >
              <option value="">Choose a product</option>
              {(productsQ.data?.items ?? []).filter((p) => !p.isService).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku})
                </option>
              ))}
            </Select>
          )}
          {variants.length > 0 && (
            <Select
              label="Variant"
              value={variantId}
              onChange={(e) => {
                setVariantId(e.target.value);
                setBatchId('');
              }}
            >
              <option value="">No variant</option>
              {variants.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </Select>
          )}
          <Select
            label="Warehouse"
            value={warehouseId}
            onChange={(e) => {
              setWarehouseId(e.target.value);
              setBatchId('');
            }}
            addNewLabel="New warehouse"
            onAddNew={
              hasPermission('warehouses:create')
                ? (q) => {
                    setWhInitialName(q);
                    setWhQuickOpen(true);
                  }
                : undefined
            }
          >
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {warehouseLabel(w)}
              </option>
            ))}
          </Select>
          <Choice
            label="Add or take away"
            value={type}
            onChange={(next) => {
              setType(next);
              if (next === 'positive' && dated && !dates.expiryDate) setDatesOpen(true);
            }}
            options={[
              { id: 'positive', label: 'Add stock' },
              { id: 'negative', label: 'Take away stock' },
            ]}
          />
          <StockQuantity
            label="Quantity"
            required
            item={product}
            value={quantity}
            onChange={setQuantity}
            description={effect}
          />
          {dated && type === 'positive' && (
            <ExpiryMark value={dates} product={product?.name ?? 'this product'} onOpen={() => setDatesOpen(true)} />
          )}
          {dated && type === 'negative' && (
            <Select label="Which batch" value={batchId} onChange={(e) => setBatchId(e.target.value)}>
              <option value="">The one that expires first</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.batchNumber}, {b.isExpired ? 'expired' : 'expires'} {formatDate(b.expiryDate)},{' '}
                  {stockText(b.quantityAvailable, b)} left
                </option>
              ))}
            </Select>
          )}
          <Input
            label="Why? (optional)"
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="2 pieces were broken"
          />
          <SlipFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={!product || Boolean(stockProblem(quantity, product))}
              isLoading={save.isPending}
            >
              Save correction
            </Button>
          </SlipFooter>
        </form>
      </Slip>
      <ExpiryPopup
        open={open && datesOpen}
        onClose={() => setDatesOpen(false)}
        product={product?.name ?? productsQ.data?.items.find((p) => p.id === productId)?.name ?? 'This product'}
        value={dates}
        onSave={(next) => {
          setDates(next);
          setDatesOpen(false);
        }}
      >
        <StockQuantity label="How many do you add?" required item={product} value={quantity} onChange={setQuantity} />
      </ExpiryPopup>
      <QuickAddWarehouseModal
        open={whQuickOpen}
        onClose={() => setWhQuickOpen(false)}
        initialName={whInitialName}
        onCreated={addWarehouse}
      />
    </>
  );
}
