import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useAuth } from '../providers/AuthProvider';
import { apiClient } from '../services/apiClient';
import type { PaginatedData, Product } from '../types/api';

/** A product, or one variant of it, as it can be put on a bill. */
export interface SellableItem {
  /** Product id, plus the variant id when this is a variant. */
  key: string;
  productId: string;
  variantId: string | null;
  name: string;
  sku: string;
  barcode: string | null;
  description: string | null;
  hsnSac: string | null;
  sellingPrice: string | null;
  taxRate: string;
  gstType?: string | null;
  isTaxExempt: boolean;
  unit: string;
  /** Stock that a sale from the selected warehouse can use. */
  stock: string;
}

export function sellableKey(productId: string, variantId?: string | null): string {
  return variantId ? `${productId}:${variantId}` : productId;
}

export function toSellableItems(product: Product): SellableItem[] {
  const base: SellableItem = {
    key: product.id,
    productId: product.id,
    variantId: null,
    name: product.name,
    sku: product.sku,
    barcode: product.barcode,
    description: product.description,
    hsnSac: product.hsnSac ?? null,
    sellingPrice: product.sellingPrice,
    taxRate: product.taxRate,
    gstType: product.gstType,
    isTaxExempt: product.isTaxExempt,
    unit: product.unitShortName,
    stock: product.currentStock ?? '0',
  };
  const variants = (product.variants ?? []).map((v) => ({
    ...base,
    key: sellableKey(product.id, v.id),
    variantId: v.id,
    name: `${product.name} (${v.variantName})`,
    sku: v.sku,
    barcode: v.barcode,
    sellingPrice: v.sellingPrice ?? product.sellingPrice,
    stock: v.currentStock ?? '0',
  }));
  // A product sold by variant only has its own tile when stock was booked without a variant.
  return variants.length > 0 && Number(base.stock) === 0 ? variants : [base, ...variants];
}

/** Products stocked in the selected warehouse, with the stock a sale there can use. */
export function useSellableItems(warehouseId: string, enabled = true) {
  const { activeOrg } = useAuth();
  const productsQ = useQuery({
    queryKey: ['products-sellable', activeOrg?.organizationId, warehouseId],
    queryFn: () =>
      apiClient.get<PaginatedData<Product>>(
        `/products?limit=100&status=active&warehouseId=${warehouseId}`,
      ),
    enabled: enabled && Boolean(warehouseId),
  });
  const items = useMemo(() => (productsQ.data?.items ?? []).flatMap(toSellableItems), [productsQ.data]);
  return { items, isLoading: productsQ.isLoading };
}

interface LookupResult {
  productId: string;
  variantId: string | null;
  name: string;
  sku: string;
  barcode: string | null;
  hsnSac: string | null;
  sellingPrice: string | null;
  taxRate: string;
  gstType: string | null;
  isTaxExempt: boolean;
  unitShortName: string;
  currentStock: string;
}

/** Finds an item by barcode or SKU: first in the loaded list, then on the server. */
export async function findSellableItem(
  code: string,
  warehouseId: string,
  items: SellableItem[],
): Promise<SellableItem> {
  const wanted = code.trim().toLowerCase();
  const local = items.find((i) => i.barcode?.toLowerCase() === wanted || i.sku.toLowerCase() === wanted);
  if (local) return local;
  const params = new URLSearchParams({ code: code.trim() });
  if (warehouseId) params.set('warehouseId', warehouseId);
  const found = await apiClient.get<LookupResult>(`/products/lookup?${params.toString()}`);
  return {
    ...found,
    key: sellableKey(found.productId, found.variantId),
    description: null,
    unit: found.unitShortName,
    stock: found.currentStock,
  };
}
