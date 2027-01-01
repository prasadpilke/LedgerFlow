import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useWarehouseChoice, warehouseLabel } from '../../hooks/useWarehouseChoice';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type {
  Category,
  Product,
  Supplier,
  Unit,
} from '../../types/api';
import { formatCurrency, hasSellingPrice } from '../../utils/format';
import { gstLabel, toGstChoice } from '../../utils/gstOptions';
import { invalidateEntityQueries, mergeCreated } from '../../utils/queryInvalidation';
import { stockNumber, stockProblem, stockText, toStockInput } from '../../utils/stockUnits';
import { ExpiryMark, ExpiryPopup, NO_DATES, type PackDates } from '../ExpiryPopup';
import { Button } from '../ui/Button';
import { GstSelect } from '../ui/GstSelect';
import { Input } from '../ui/Input';
import { ConfirmDialog } from '../ui/Modal';
import { MoreFields } from '../ui/MoreFields';
import { Slip, SlipFooter } from '../ui/Slip';
import { Select } from '../ui/Select';
import { StockQuantity } from '../ui/StockQuantity';
import { Textarea } from '../ui/Textarea';
import { ToggleRow } from '../ui/ToggleSwitch';
import { QuickAddCategoryModal } from './QuickAddCategoryModal';
import { QuickAddSupplierModal } from './QuickAddSupplierModal';
import { QuickAddUnitModal } from './QuickAddUnitModal';
import { QuickAddWarehouseModal } from './QuickAddWarehouseModal';

const optionalNonNegPrice = z.preprocess(
  (v) => {
    if (v === '' || v === null || v === undefined) return null;
    return v;
  },
  z.coerce.number().min(0, 'Cannot be negative').nullable(),
);

export const productFormSchema = z.object({
  name: z.string().trim().min(1, 'Product name is required'),
  sku: z.string().trim().min(1, 'Item code is required'),
  barcode: z.string().trim().optional(),
  hsnSac: z.string().trim().optional(),
  description: z.string().trim().optional(),
  categoryId: z.string().optional(),
  preferredSupplierId: z.string().optional(),
  unitId: z.string().uuid('Choose a unit'),
  purchasePrice: optionalNonNegPrice.optional(),
  sellingPrice: z.coerce
    .number({ invalid_type_error: 'Selling price is required' })
    .positive('Selling price is required and must be more than 0'),
  gst: z.object({
    gstType: z.enum(['NOT_APPLICABLE', 'GST', 'EXEMPTED', 'NON_GST']),
    taxRate: z.string(),
  }),
  trackBatches: z.boolean(),
  isService: z.boolean(),
  soldLoose: z.boolean(),
  looseUnitId: z.string(),
  piecesPerUnit: z.string(),
  loosePrice: optionalNonNegPrice.optional(),
  looseBarcode: z.string().trim(),
  /** Typed as in utils/stockUnits: "4", or "4+3" for 4 boxes and 3 pieces. */
  openingStock: z.string(),
  minStockLevel: z.string(),
});

export type ProductFormValues = z.infer<typeof productFormSchema>;

const DEFAULT_GST = { gstType: 'GST', taxRate: '18' } as const;

const NEW_STOCK_RULES = {
  trackBatches: false,
  isService: false,
  soldLoose: false,
  looseUnitId: '',
  piecesPerUnit: '',
  loosePrice: null,
  looseBarcode: '',
  openingStock: '0',
  minStockLevel: '5',
};

function suggestSkuFromName(name: string): string {
  const prefix = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 12);
  if (!prefix) return '';
  const suffix = String(Math.floor(100 + Math.random() * 900));
  return `${prefix}-${suffix}`;
}

interface QuickAddProductModalProps {
  open: boolean;
  onClose: () => void;
  initialName?: string;
  editing?: Product | null;
  onCreated?: (product: Product) => void;
}

/** Adds or edits a product. */
export function QuickAddProductModal({
  open,
  onClose,
  initialName = '',
  editing = null,
  onCreated,
}: QuickAddProductModalProps) {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const [catQuickOpen, setCatQuickOpen] = useState(false);
  const [catInitial, setCatInitial] = useState('');
  const [unitQuickOpen, setUnitQuickOpen] = useState(false);
  const [unitInitial, setUnitInitial] = useState('');
  const [supQuickOpen, setSupQuickOpen] = useState(false);
  const [supInitial, setSupInitial] = useState('');
  const [whQuickOpen, setWhQuickOpen] = useState(false);
  const [whInitial, setWhInitial] = useState('');
  const [extraCats, setExtraCats] = useState<Category[]>([]);
  const [extraUnits, setExtraUnits] = useState<Unit[]>([]);
  const [extraSuppliers, setExtraSuppliers] = useState<Supplier[]>([]);

  /** The expiry date of the stock there is now, asked for in a popup. */
  const [dates, setDates] = useState<PackDates>(NO_DATES);
  const [datesOpen, setDatesOpen] = useState(false);
  const [forgetDates, setForgetDates] = useState<ProductFormValues | null>(null);

  const categoriesQ = useQuery({
    queryKey: ['categories', activeOrg?.organizationId],
    queryFn: () => apiClient.get<Category[]>('/categories'),
    enabled: open,
  });

  const unitsQ = useQuery({
    queryKey: ['units', activeOrg?.organizationId],
    queryFn: () => apiClient.get<Unit[]>('/units'),
    enabled: open,
  });

  const suppliersQ = useQuery({
    queryKey: ['suppliers-select', activeOrg?.organizationId],
    queryFn: () => apiClient.getAll<Supplier>('/suppliers?status=active'),
    enabled: open && hasPermission('vendors:view', 'products:create'),
  });

  const { warehouses, warehouseId, setWarehouseId, addWarehouse } = useWarehouseChoice(
    'stock',
    open && !editing && hasPermission('warehouses:view', 'products:create'),
  );

  const form = useForm<ProductFormValues>({
    resolver: zodResolver(productFormSchema),
    defaultValues: {
      gst: DEFAULT_GST,
      ...NEW_STOCK_RULES,
    },
  });

  const pieces = unitsQ.data?.find((u) => u.shortName.toUpperCase() === 'PCS');

  useEffect(() => {
    if (!open) return;
    setDates(NO_DATES);
    setDatesOpen(false);
    setForgetDates(null);
    if (editing) {
      form.reset({
        name: editing.name,
        sku: editing.sku,
        barcode: editing.barcode || '',
        hsnSac: editing.hsnSac || '',
        description: editing.description || '',
        categoryId: editing.categoryId || '',
        preferredSupplierId: editing.preferredSupplierId || '',
        unitId: editing.unitId,
        purchasePrice:
          editing.purchasePrice === null ? ('' as unknown as null) : Number(editing.purchasePrice),
        sellingPrice:
          editing.sellingPrice !== null &&
          editing.sellingPrice !== undefined &&
          String(editing.sellingPrice).trim() !== ''
            ? Number(editing.sellingPrice)
            : ('' as unknown as number),
        gst: toGstChoice(editing),
        ...NEW_STOCK_RULES,
        trackBatches: Boolean(editing.trackBatches),
        isService: Boolean(editing.isService),
        soldLoose: Boolean(editing.looseUnitId),
        looseUnitId: editing.looseUnitId ?? '',
        piecesPerUnit: editing.piecesPerUnit ? String(editing.piecesPerUnit) : '',
        loosePrice: editing.loosePrice ? Number(editing.loosePrice) : ('' as unknown as null),
        looseBarcode: editing.looseBarcode ?? '',
        minStockLevel: toStockInput(editing.minStockLevel, editing),
      });
    } else {
      form.reset({
        name: initialName,
        sku: initialName ? suggestSkuFromName(initialName) : '',
        barcode: '',
        hsnSac: '',
        description: '',
        categoryId: '',
        preferredSupplierId: '',
        unitId: pieces?.id ?? '',
        purchasePrice: '' as unknown as null,
        sellingPrice: '' as unknown as number,
        gst: DEFAULT_GST,
        ...NEW_STOCK_RULES,
        loosePrice: '' as unknown as null,
      });
    }
  }, [open, editing, initialName]);

  // Most goods are counted in pieces. Without that unit, people choose one themselves.
  useEffect(() => {
    if (open && !editing && !form.getValues('unitId') && pieces) form.setValue('unitId', pieces.id);
  }, [open, editing, pieces, form]);

  const saveMutation = useMutation({
    mutationFn: async (values: ProductFormValues) => {
      const { gst, isService, ...fields } = values;
      const trackBatches = values.trackBatches && !isService;
      const soldLoose = values.soldLoose && !isService;
      const datesStock = trackBatches && dates.expiryDate && (editing ? turnsDatesOn : hasOpeningStock);
      const payload = {
        ...fields,
        isService,
        trackBatches,
        openingStock: isService ? 0 : stockNumber(values.openingStock, counted),
        minStockLevel: isService ? 0 : stockNumber(values.minStockLevel, counted),
        ...(datesStock && {
          openingExpiryDate: dates.expiryDate,
          openingBatchNumber: dates.batchNumber || undefined,
          openingManufacturingDate: dates.manufacturingDate || undefined,
        }),
        looseUnitId: soldLoose ? values.looseUnitId : null,
        piecesPerUnit: soldLoose ? Number(values.piecesPerUnit) : null,
        loosePrice: soldLoose ? (values.loosePrice ?? null) : null,
        looseBarcode: (soldLoose && values.looseBarcode) || null,
        ...gst,
        taxRate: Number(gst.taxRate),
        categoryId: values.categoryId || null,
        preferredSupplierId: values.preferredSupplierId || null,
        warehouseId: warehouseId || undefined,
        barcode: values.barcode || null,
        hsnSac: values.hsnSac || null,
        description: values.description || null,
        // A cost this user may not see arrives as null; leaving it out keeps it unchanged.
        purchasePrice:
          editing?.purchasePrice === null && values.purchasePrice === null
            ? undefined
            : values.purchasePrice,
      };
      if (editing) {
        const { openingStock: _omit, warehouseId: _omitWh, ...rest } = payload;
        return apiClient.put<Product>(`/products/${editing.id}`, rest);
      }
      return apiClient.post<Product>('/products', payload);
    },
    onSuccess: (saved) => {
      invalidateEntityQueries(qc, 'products');
      showToast('success', 'Product saved');
      const unitMatch = unitsQ.data?.find((u) => u.id === saved.unitId);
      const enriched: Product = {
        ...saved,
        unitShortName: saved.unitShortName || unitMatch?.shortName || 'pcs',
        unitName: saved.unitName || unitMatch?.name || 'Pieces',
        currentStock: saved.currentStock ?? saved.openingStock ?? '0',
        looseUnitShortName: units.find((u) => u.id === saved.looseUnitId)?.shortName ?? null,
      };
      onCreated?.(enriched);
      onClose();
    },
    onError: (err) => {
      showToast('error', 'The product was not saved', apiErrorMessage(err));
    },
  });

  const canCreateTaxonomy = hasPermission('products:create');
  const canCreateSupplier = hasPermission('vendors:create');
  const canCreateWarehouse = hasPermission('warehouses:create');

  const categories = mergeCreated(categoriesQ.data, extraCats);
  const units = mergeCreated(unitsQ.data, extraUnits);
  const suppliers = mergeCreated(suppliersQ.data?.items, extraSuppliers);
  const unit = units.find((u) => u.id === form.watch('unitId'))?.shortName;

  const { errors } = form.formState;
  const [name, sellingPrice, gst, openingStock, trackBatches, isService, soldLoose, looseUnitId, piecesPerUnit] = form.watch([
    'name',
    'sellingPrice',
    'gst',
    'openingStock',
    'trackBatches',
    'isService',
    'soldLoose',
    'looseUnitId',
    'piecesPerUnit',
  ]);
  const looseUnit = units.find((u) => u.id === looseUnitId)?.shortName;
  const perUnit = Number(piecesPerUnit);
  const piecesFit = Number.isInteger(perUnit) && perUnit >= 2 && perUnit <= 10000;
  /** How this product is counted, as the form stands now. */
  const counted = {
    unitShortName: unit ?? '',
    looseUnitShortName: soldLoose && piecesFit ? looseUnit : null,
    piecesPerUnit: soldLoose && piecesFit ? perUnit : null,
  };
  const turnsDatesOn = Boolean(editing && !editing.trackBatches && Number(editing.currentStock) > 0);
  const hasOpeningStock = !editing && stockNumber(openingStock, counted) > 0;

  /** A new item gets a code from its name, so nobody has to make one up. */
  const fillItemCode = () => {
    if (!editing && !form.getValues('sku')) form.setValue('sku', suggestSkuFromName(form.getValues('name')));
  };

  const submit = (values: ProductFormValues) => {
    const stockRules: Array<[keyof ProductFormValues, string | null | false | undefined]> = [
      ['openingStock', !editing && stockProblem(values.openingStock, counted, { allowZero: true })],
      ['minStockLevel', stockProblem(values.minStockLevel, counted, { allowZero: true })],
      ['looseUnitId', values.soldLoose && (!values.looseUnitId ? 'Choose the smaller unit' : values.looseUnitId === values.unitId && 'Choose a unit other than the full one')],
      ['piecesPerUnit', values.soldLoose && !piecesFit && 'Enter a whole number from 2 to 10,000'],
    ];
    const invalid = (values.isService ? [] : stockRules).filter(([field, message]) => {
      if (message) form.setError(field, { message });
      return message;
    });
    if (invalid.length > 0) return;
    if (values.trackBatches && !values.isService && hasOpeningStock && !dates.expiryDate) {
      setDatesOpen(true);
      return;
    }
    if (editing?.trackBatches && !values.trackBatches && Number(editing.currentStock) > 0) {
      setForgetDates(values);
      return;
    }
    saveMutation.mutate(values);
  };

  return (
    <>
      <Slip
        open={open}
        onClose={onClose}
        title={editing ? 'Edit product' : 'New product'}
        hint="A name, a price and a unit are enough to sell it."
        width="wide"
        facts={[
          { label: 'Product', value: name },
          {
            label: unit ? `Price of 1 ${unit}` : 'Price',
            value: hasSellingPrice(sellingPrice) && formatCurrency(sellingPrice, activeOrg?.currency),
          },
          { label: 'GST', value: gstLabel(gst) },
          ...(editing || isService ? [] : [{ label: 'Stock you have now', value: unit ? stockText(stockNumber(openingStock, counted), counted) : undefined }]),
        ]}
      >
        <form
          onSubmit={(e) => {
            e.stopPropagation();
            fillItemCode();
            void form.handleSubmit(submit)(e);
          }}
          className="space-y-4"
          noValidate
        >
          <Input
            label="Product name"
            required
            error={errors.name?.message}
            {...form.register('name', { onBlur: fillItemCode })}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Selling price"
              type="number"
              min="0"
              step="0.01"
              required
              placeholder="Rate before GST"
              error={errors.sellingPrice?.message}
              {...form.register('sellingPrice')}
            />
            <Select
              label="Unit"
              required
              value={form.watch('unitId') || ''}
              onChange={(e) => form.setValue('unitId', e.target.value, { shouldValidate: true })}
              error={errors.unitId?.message}
              addNewLabel="New unit"
              onAddNew={
                canCreateTaxonomy
                  ? (q) => {
                      setUnitInitial(q);
                      setUnitQuickOpen(true);
                    }
                  : undefined
              }
            >
              <option value="">Choose a unit</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.shortName})
                </option>
              ))}
            </Select>
            <GstSelect
              label="GST"
              value={form.watch('gst')}
              onChange={(gst) => form.setValue('gst', gst, { shouldDirty: true })}
            />
            <Input
              label="HSN or SAC code"
              placeholder={isService ? '9987' : '8481'}
              maxLength={30}
              {...form.register('hsnSac')}
            />
            {!editing && !isService && (
              <>
                <StockQuantity
                  label="Stock you have now"
                  allowZero
                  item={counted}
                  value={openingStock}
                  onChange={(v) => form.setValue('openingStock', v, { shouldDirty: true })}
                />
                <Select
                  label="Kept at"
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  addNewLabel="New warehouse"
                  onAddNew={
                    canCreateWarehouse
                      ? (q) => {
                          setWhInitial(q);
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
              </>
            )}
          </div>

          <div className="space-y-4 border-t border-line pt-4">
            <ToggleRow
              label="This is a service"
              about="Work such as fitting, repair or delivery. It is billed without any stock."
              checked={isService}
              onChange={(on) => form.setValue('isService', on, { shouldDirty: true })}
            />
            {!isService && (
              <>
                <ToggleRow
                  label="It has an expiry date"
                  about="You are asked for the date each time stock comes in. The oldest goods are sold first."
                  checked={trackBatches}
                  onChange={(on) => {
                    form.setValue('trackBatches', on, { shouldDirty: true });
                    if (on && (!editing || turnsDatesOn)) setDatesOpen(true);
                  }}
                />
                {trackBatches && (turnsDatesOn || hasOpeningStock) && (
                  <ExpiryMark
                    value={dates}
                    product={name || 'this product'}
                    missing={turnsDatesOn ? 'The stock you have now has no date yet' : undefined}
                    onOpen={() => setDatesOpen(true)}
                  />
                )}

                <ToggleRow
                  label="Also sold in single pieces"
                  about="For example, a box of 12 that customers also buy one by one."
                  checked={soldLoose}
                  onChange={(on) => form.setValue('soldLoose', on, { shouldDirty: true })}
                />
                {soldLoose && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Select
                      label="Smaller unit"
                      required
                      value={looseUnitId}
                      onChange={(e) => form.setValue('looseUnitId', e.target.value, { shouldDirty: true })}
                      error={errors.looseUnitId?.message}
                    >
                      <option value="">Choose a unit</option>
                      {units
                        .filter((u) => u.id !== form.watch('unitId'))
                        .map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name} ({u.shortName})
                          </option>
                        ))}
                    </Select>
                    <Input
                      label={`How many ${looseUnit ?? 'pieces'} in 1 ${unit ?? 'unit'}`}
                      type="number"
                      min="2"
                      step="1"
                      required
                      placeholder="12"
                      error={errors.piecesPerUnit?.message}
                      {...form.register('piecesPerUnit')}
                    />
                    <Input
                      label={`Price of 1 ${looseUnit ?? 'piece'} (optional)`}
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder={
                        piecesFit && hasSellingPrice(sellingPrice)
                          ? `${(Number(sellingPrice) / perUnit).toFixed(2)} if left blank`
                          : undefined
                      }
                      error={errors.loosePrice?.message}
                      {...form.register('loosePrice')}
                    />
                    <Input label={`Barcode on 1 ${looseUnit ?? 'piece'} (optional)`} {...form.register('looseBarcode')} />
                  </div>
                )}
              </>
            )}
          </div>

          <MoreFields
            startOpen={Boolean(editing)}
            hasError={Boolean(errors.sku || errors.purchasePrice || errors.minStockLevel)}
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Input
                label="Purchase price (optional)"
                type="number"
                min="0"
                step="0.01"
                placeholder={editing?.purchasePrice === null ? 'Hidden for your role' : undefined}
                error={errors.purchasePrice?.message}
                {...form.register('purchasePrice')}
              />
              {!isService && (
                <StockQuantity
                  label="Warn me when stock falls to"
                  allowZero
                  item={counted}
                  description="0 means no warning"
                  value={form.watch('minStockLevel')}
                  onChange={(v) => form.setValue('minStockLevel', v, { shouldDirty: true })}
                />
              )}
              <Select
                label="Category"
                value={form.watch('categoryId') || ''}
                onChange={(e) => form.setValue('categoryId', e.target.value, { shouldDirty: true })}
                addNewLabel="New category"
                onAddNew={
                  canCreateTaxonomy
                    ? (q) => {
                        setCatInitial(q);
                        setCatQuickOpen(true);
                      }
                    : undefined
                }
              >
                <option value="">No category</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              {canCreateSupplier && (
                <Select
                  label="Usual supplier"
                  value={form.watch('preferredSupplierId') || ''}
                  onChange={(e) =>
                    form.setValue('preferredSupplierId', e.target.value, { shouldDirty: true })
                  }
                  addNewLabel="New supplier"
                  onAddNew={(q) => {
                    setSupInitial(q);
                    setSupQuickOpen(true);
                  }}
                >
                  <option value="">No usual supplier</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              )}
              <Input
                label="Item code (SKU)"
                required
                description={editing ? undefined : 'Made from the name. Change it if you use your own codes.'}
                error={errors.sku?.message}
                {...form.register('sku')}
              />
              <Input label="Barcode" {...form.register('barcode')} />
            </div>
            <Textarea label="Description" {...form.register('description')} />
          </MoreFields>

          <SlipFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" isLoading={saveMutation.isPending}>
              Save product
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <ExpiryPopup
        open={datesOpen}
        onClose={() => setDatesOpen(false)}
        title={turnsDatesOn ? 'When does your stock expire?' : 'Stock with an expiry date'}
        product={name || 'This product'}
        about={turnsDatesOn && editing ? `${stockText(editing.currentStock, editing)} in stock now` : undefined}
        value={dates}
        dateNeeded={hasOpeningStock}
        onSave={(next) => {
          setDates(next);
          setDatesOpen(false);
        }}
      >
        {editing ? (
          <p className="text-sm text-ink-secondary">
            All of it gets this date. Leave it blank if the packs have different dates, and set them later under
            Batches and expiry.
          </p>
        ) : (
          <StockQuantity
            label="How many do you have now?"
            allowZero
            item={counted}
            description={
              hasOpeningStock ? undefined : 'With 0 you are asked for the date when the first goods come in'
            }
            value={openingStock}
            onChange={(v) => form.setValue('openingStock', v, { shouldDirty: true })}
          />
        )}
      </ExpiryPopup>

      <ConfirmDialog
        open={Boolean(forgetDates)}
        onClose={() => setForgetDates(null)}
        onConfirm={() => {
          if (forgetDates) saveMutation.mutate(forgetDates);
          setForgetDates(null);
        }}
        title="Stop keeping expiry dates?"
        message={`The dates and batch numbers of ${editing ? stockText(editing.currentStock, editing) : 'the stock'} are forgotten, and nobody is warned before the goods expire. The stock itself stays.`}
        confirmLabel="Forget the dates"
      />

      <QuickAddCategoryModal
        open={catQuickOpen}
        onClose={() => setCatQuickOpen(false)}
        initialName={catInitial}
        onCreated={(cat) => {
          setExtraCats((p) => [...p, cat]);
          form.setValue('categoryId', cat.id, { shouldDirty: true });
        }}
      />
      <QuickAddUnitModal
        open={unitQuickOpen}
        onClose={() => setUnitQuickOpen(false)}
        initialName={unitInitial}
        onCreated={(unit) => {
          setExtraUnits((p) => [...p, unit]);
          form.setValue('unitId', unit.id, { shouldValidate: true });
        }}
      />
      <QuickAddSupplierModal
        open={supQuickOpen}
        onClose={() => setSupQuickOpen(false)}
        initialName={supInitial}
        onCreated={(sup) => {
          setExtraSuppliers((p) => [...p, sup]);
          form.setValue('preferredSupplierId', sup.id, { shouldDirty: true });
        }}
      />
      <QuickAddWarehouseModal
        open={whQuickOpen}
        onClose={() => setWhQuickOpen(false)}
        initialName={whInitial}
        onCreated={addWarehouse}
      />
    </>
  );
}
