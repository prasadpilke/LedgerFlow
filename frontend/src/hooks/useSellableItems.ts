import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useAuth } from '../providers/AuthProvider';
import { apiClient } from '../services/apiClient';
import type { Product } from '../types/api';
import { hasSellingPrice } from '../utils/format';
import { stockText, type StockUnits } from '../utils/stockUnits';

/** A product, or one variant of it, as it can be put on a bill. */
export interface SellableItem extends StockUnits {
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
  /** Missing when the user may not see costs. */
  purchasePrice?: string | null;
  /** Comes with batch numbers and expiry dates. */
  trackBatches?: boolean;
  /** Sold without stock, so it never runs out. */
  isService?: boolean;
  taxRate: string;
  gstType?: string | null;
  isTaxExempt: boolean;
  /** Rate of one loose piece; null means the selling price divided by the pieces. */
  loosePrice?: string | null;
  looseBarcode?: string | null;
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
    purchasePrice: product.purchasePrice,
    trackBatches: product.trackBatches,
    isService: product.isService,
    taxRate: product.taxRate,
    gstType: product.gstType,
    isTaxExempt: product.isTaxExempt,
    unitShortName: product.unitShortName,
    looseUnitShortName: product.looseUnitShortName,
    piecesPerUnit: product.piecesPerUnit,
    loosePrice: product.loosePrice,
    looseBarcode: product.looseBarcode,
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
    purchasePrice: v.purchasePrice ?? product.purchasePrice,
    loosePrice: v.sellingPrice ? null : product.loosePrice,
    looseBarcode: null,
    stock: v.currentStock ?? '0',
  }));
  // A product sold by variant only has its own tile when stock was booked without a variant.
  return variants.length > 0 && Number(base.stock) === 0 ? variants : [base, ...variants];
}

/** A bill line, as far as its unit and stock go. */
interface UnitLine {
  key: string;
  quantity: string;
  loose: boolean;
}

/** The unit and the rate a line starts with: of a full unit, or of one loose piece. */
export function unitAndRate(item: SellableItem, loose: boolean): { unit: string; unitPrice: string } {
  const full = hasSellingPrice(item.sellingPrice) ? Number(item.sellingPrice) : null;
  if (!loose) return { unit: item.unitShortName, unitPrice: full === null ? '' : String(full) };
  const piece = item.loosePrice ? Number(item.loosePrice) : full && full / (item.piecesPerUnit || 1);
  return {
    unit: item.looseUnitShortName ?? item.unitShortName,
    unitPrice: piece === null ? '' : String(Number(piece.toFixed(2))),
  };
}

/** Says how much is there when the lines of one item, boxes and pieces together, need more than that. */
export function stockShortage(item: SellableItem, lines: UnitLine[]): string | null {
  if (item.isService) return null;
  const needed = lines
    .filter((l) => l.key === item.key)
    .reduce((sum, l) => sum + (Number(l.quantity) || 0) / (l.loose ? item.piecesPerUnit || 1 : 1), 0);
  return needed - Number(item.stock) > 0.00001 ? `Only ${stockText(Math.max(Number(item.stock), 0), item)} in stock` : null;
}

/** Products stocked in the selected warehouse, with the stock a sale there can use. */
export function useSellableItems(warehouseId: string, enabled = true) {
  const { activeOrg } = useAuth();
  const productsQ = useQuery({
    queryKey: ['products-sellable', activeOrg?.organizationId, warehouseId],
    queryFn: () =>
      apiClient.getAll<Product>(
        `/products?status=active&warehouseId=${warehouseId}`,
      ),
    enabled: enabled && Boolean(warehouseId),
  });
  const items = useMemo(() => (productsQ.data?.items ?? []).flatMap(toSellableItems), [productsQ.data]);
  return { items, isLoading: productsQ.isLoading };
}

/** Every active product and variant, wherever it is kept: for buying, quoting and ordering. */
export function useCatalogItems(enabled = true) {
  const { activeOrg } = useAuth();
  const { data } = useQuery({
    queryKey: ['products-catalog', activeOrg?.organizationId],
    queryFn: () => apiClient.getAll<Product>('/products?status=active&withVariants=true'),
    enabled,
  });
  return useMemo(() => (data?.items ?? []).flatMap(toSellableItems), [data]);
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
  isService: boolean;
  unitShortName: string;
  looseUnitShortName: string | null;
  piecesPerUnit: number | null;
  loosePrice: string | null;
  currentStock: string;
  /** The code belongs to a single piece. */
  loose: boolean;
}

/** The item with exactly this barcode or item code, among those already loaded. */
export function matchCode(code: string, items: SellableItem[]): { item: SellableItem; loose: boolean } | null {
  const wanted = code.trim().toLowerCase();
  const item = items.find((i) => i.barcode?.toLowerCase() === wanted || i.sku.toLowerCase() === wanted);
  if (item) return { item, loose: false };
  const piece = items.find((i) => i.looseBarcode?.toLowerCase() === wanted);
  return piece ? { item: piece, loose: true } : null;
}

/** Finds an item by barcode or item code: first in the loaded list, then on the server. */
export async function findSellableItem(
  code: string,
  warehouseId: string,
  items: SellableItem[],
): Promise<{ item: SellableItem; loose: boolean }> {
  const local = matchCode(code, items);
  if (local) return local;
  const params = new URLSearchParams({ code: code.trim() });
  if (warehouseId) params.set('warehouseId', warehouseId);
  const { loose, currentStock, ...found } = await apiClient.get<LookupResult>(`/products/lookup?${params.toString()}`);
  return {
    loose,
    item: { ...found, key: sellableKey(found.productId, found.variantId), description: null, stock: currentStock },
  };
}
