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
  PaginatedData,
  Product,
  Supplier,
  Unit,
} from '../../types/api';
import { toGstChoice } from '../../utils/gstOptions';
import { invalidateEntityQueries, mergeCreated } from '../../utils/queryInvalidation';
import { quantityInputProps, quantityProblem } from '../../utils/unitPrecision';
import { Button } from '../ui/Button';
import { GstSelect } from '../ui/GstSelect';
import { Input } from '../ui/Input';
import { DrawerFooter, SlideOverDrawer } from '../ui/SlideOverDrawer';
import { Select } from '../ui/Select';
import { Textarea } from '../ui/Textarea';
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
  sku: z.string().trim().min(1, 'SKU is required'),
  barcode: z.string().trim().optional(),
  hsnSac: z.string().trim().optional(),
  description: z.string().trim().optional(),
  categoryId: z.string().optional(),
  preferredSupplierId: z.string().optional(),
  unitId: z.string().uuid('Select a unit'),
  purchasePrice: optionalNonNegPrice.optional(),
  sellingPrice: z.coerce
    .number({ invalid_type_error: 'Selling price is required' })
    .positive('Selling price is required and must be more than 0'),
  gst: z.object({
    gstType: z.enum(['NOT_APPLICABLE', 'GST', 'EXEMPTED', 'NON_GST']),
    taxRate: z.string(),
  }),
  trackBatches: z.boolean().default(false),
  openingStock: z.coerce.number().min(0, 'Cannot be negative').default(0),
  minStockLevel: z.coerce.number().min(0, 'Cannot be negative').default(0),
});

export type ProductFormValues = z.infer<typeof productFormSchema>;

const DEFAULT_GST = { gstType: 'GST', taxRate: '18' } as const;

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
    queryFn: () => apiClient.get<PaginatedData<Supplier>>('/suppliers?limit=100&status=active'),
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
      trackBatches: false,
      openingStock: 0,
      minStockLevel: 5,
    },
  });

  useEffect(() => {
    if (!open) return;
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
        trackBatches: Boolean(editing.trackBatches),
        openingStock: Number(editing.openingStock),
        minStockLevel: Number(editing.minStockLevel),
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
        unitId: unitsQ.data?.[0]?.id ?? '',
        purchasePrice: '' as unknown as null,
        sellingPrice: '' as unknown as number,
        gst: DEFAULT_GST,
        trackBatches: false,
        openingStock: 0,
        minStockLevel: 5,
      });
    }
  }, [open, editing, initialName]);

  // Populate default unit once loaded on create
  useEffect(() => {
    if (open && !editing && !form.getValues('unitId') && unitsQ.data?.[0]?.id) {
      form.setValue('unitId', unitsQ.data[0].id);
    }
  }, [open, editing, unitsQ.data, form]);

  const saveMutation = useMutation({
    mutationFn: async (values: ProductFormValues) => {
      const { gst, ...fields } = values;
      const payload = {
        ...fields,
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
      showToast('success', editing ? 'Product updated' : 'Product created');
      const unitMatch = unitsQ.data?.find((u) => u.id === saved.unitId);
      const enriched: Product = {
        ...saved,
        unitShortName: saved.unitShortName || unitMatch?.shortName || 'pcs',
        unitName: saved.unitName || unitMatch?.name || 'Pieces',
        currentStock: saved.currentStock ?? saved.openingStock ?? '0',
      };
      onCreated?.(enriched);
      onClose();
    },
    onError: (err) => {
      showToast('error', 'Failed to save product', apiErrorMessage(err));
    },
  });

  const canCreateTaxonomy = hasPermission('products:create');
  const canCreateSupplier = hasPermission('vendors:create');
  const canCreateWarehouse = hasPermission('warehouses:create');

  const categories = mergeCreated(categoriesQ.data, extraCats);
  const units = mergeCreated(unitsQ.data, extraUnits);
  const suppliers = mergeCreated(suppliersQ.data?.items, extraSuppliers);
  const unit = units.find((u) => u.id === form.watch('unitId'))?.shortName;

  const submit = (values: ProductFormValues) => {
    const invalid = (editing ? ['minStockLevel'] : ['openingStock', 'minStockLevel']).filter((f) => {
      const field = f as 'openingStock' | 'minStockLevel';
      const problem = quantityProblem(values[field], unit, { allowZero: true });
      if (problem) form.setError(field, { message: problem });
      return problem;
    });
    if (invalid.length === 0) saveMutation.mutate(values);
  };

  return (
    <>
      <SlideOverDrawer
        open={open}
        onClose={onClose}
        title={editing ? 'Edit Product' : 'Add New Product'}
        maxWidth="max-w-2xl"
      >
        <form
          onSubmit={(e) => {
            e.stopPropagation();
            void form.handleSubmit(submit)(e);
          }}
          className="space-y-4"
          noValidate
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Product Name"
              required
              error={form.formState.errors.name?.message}
              {...form.register('name')}
            />
            <Input
              label="SKU"
              required
              error={form.formState.errors.sku?.message}
              {...form.register('sku')}
            />
            <Input label="Barcode" {...form.register('barcode')} />
            <Input label="HSN / SAC Code" placeholder="e.g. 8481" {...form.register('hsnSac')} />
            <Select
              label="Category"
              value={form.watch('categoryId') || ''}
              onChange={(e) => form.setValue('categoryId', e.target.value, { shouldDirty: true })}
              addNewLabel="Add New Category"
              onAddNew={
                canCreateTaxonomy
                  ? (q) => {
                      setCatInitial(q);
                      setCatQuickOpen(true);
                    }
                  : undefined
              }
            >
              <option value="">Uncategorized</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
            <Select
              label="Unit"
              required
              value={form.watch('unitId') || ''}
              onChange={(e) => form.setValue('unitId', e.target.value, { shouldValidate: true })}
              error={form.formState.errors.unitId?.message}
              addNewLabel="Add New Unit"
              onAddNew={
                canCreateTaxonomy
                  ? (q) => {
                      setUnitInitial(q);
                      setUnitQuickOpen(true);
                    }
                  : undefined
              }
            >
              <option value="">Select unit</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} ({u.shortName})
                </option>
              ))}
            </Select>
            {canCreateSupplier && (
              <Select
                label="Supplier (Optional)"
                value={form.watch('preferredSupplierId') || ''}
                onChange={(e) =>
                  form.setValue('preferredSupplierId', e.target.value, { shouldDirty: true })
                }
                addNewLabel="Add New Supplier"
                onAddNew={(q) => {
                  setSupInitial(q);
                  setSupQuickOpen(true);
                }}
              >
                <option value="">No default supplier</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
            <Input
              label="Selling Price"
              type="number"
              min="0"
              step="0.01"
              required
              placeholder="Rate before GST"
              error={form.formState.errors.sellingPrice?.message}
              {...form.register('sellingPrice')}
            />
            <Input
              label="Purchase Price (Optional)"
              type="number"
              min="0"
              step="0.01"
              placeholder={editing?.purchasePrice === null ? 'Hidden for your role' : undefined}
              error={form.formState.errors.purchasePrice?.message}
              {...form.register('purchasePrice')}
            />
            <GstSelect
              label="GST %"
              value={form.watch('gst')}
              onChange={(gst) => form.setValue('gst', gst, { shouldDirty: true })}
            />
            {!editing && (
              <>
                <Input
                  label="Opening Stock"
                  {...quantityInputProps(unit, { allowZero: true })}
                  error={form.formState.errors.openingStock?.message}
                  {...form.register('openingStock')}
                />
                <Select
                  label="Opening Warehouse"
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  addNewLabel="Add New Warehouse"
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
            <Input
              label="Minimum Stock Level"
              {...quantityInputProps(unit, { allowZero: true })}
              error={form.formState.errors.minStockLevel?.message}
              {...form.register('minStockLevel')}
            />
          </div>

          <div className="flex flex-wrap gap-5">
            <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer">
              <input type="checkbox" {...form.register('trackBatches')} />
              <span>Enable batch &amp; expiry tracking</span>
            </label>
          </div>

          <Textarea label="Description" {...form.register('description')} />

          <DrawerFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" isLoading={saveMutation.isPending}>
              {editing ? 'Save Changes' : 'Create Product'}
            </Button>
          </DrawerFooter>
        </form>
      </SlideOverDrawer>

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
