import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  customers,
  productBatches,
  productCategories,
  products,
  productVariants,
  stockBalances,
  stockMovements,
  suppliers,
  units,
  warehouses,
} from '../../database/schema.js';
import type { DatabaseProvider } from '../../providers/interfaces.js';
import { writeAuditLog } from '../../utils/audit.js';
import { BadRequestError } from '../../utils/errors.js';
import { taxPlaceProblem, taxState } from '../../utils/gst.js';
import { isStandardGstRate } from '../../utils/gstOptions.js';
import { round2, round4 } from '../../utils/money.js';
import { roundStock } from '../../utils/stockUnits.js';
import { stockQuantityProblem } from '../../utils/unitPrecision.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { looseUnits } from '../products/productAccess.js';

export type ImportEntityType = 'products' | 'customers' | 'suppliers' | 'opening_stock';

export interface ImportErrorRow {
  rowNumber: number;
  raw: Record<string, string>;
  error: string;
}

/** Reads 2027-03-31, 31/03/2027 or 31-03-2027. Anything else, or a day that does not exist, is null. */
function readDate(text: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const indian = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  const parts = iso ? iso.slice(1) : indian ? [indian[3], indian[2], indian[1]] : null;
  if (!parts) return null;
  const date = parts.map((part) => part.padStart(2, '0')).join('-');
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date) ? date : null;
}

export function parseCsvText(csvText: string): Array<Record<string, string>> {
  // Read in one go: a comma or a line break inside quotes belongs to the cell.
  const lines: string[][] = [];
  let cells: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    cells.push(cell.trim());
    if (cells.some((c) => c !== '')) lines.push(cells);
    cells = [];
    cell = '';
  };
  const text = csvText.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else {
        quoted = !quoted;
      }
    } else if (ch === ',' && !quoted) {
      cells.push(cell.trim());
      cell = '';
    } else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      cell += ch;
    }
  }
  endRow();

  if (lines.length < 2) return [];

  const headers = lines[0].map((h) =>
    h
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, ''),
  );

  return lines.slice(1).map((values) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = values[idx] ?? '';
    });
    return obj;
  });
}

/** Reads "1,200", "₹ 1,200.50" and "1200". Blank is the fallback, and words are NaN. */
function readNumber(text: string | undefined, fallback = 0): number {
  const plain = (text ?? '').replace(/[₹,\s]|rs\.?/gi, '');
  return plain === '' ? fallback : Number(plain);
}

const MAX_MONEY = 99_999_999;

/** Names the first cell that is longer than its place in the database. */
function tooLong(cells: Array<[label: string, value: string | null, max: number]>): string | null {
  const long = cells.find(([, value, max]) => (value?.length ?? 0) > max);
  return long ? `${long[0]} is too long, ${long[2]} letters at most` : null;
}

/** What is wrong with the contact and tax details of a customer or supplier, or null. */
function partyProblem(party: {
  name: string;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  state: string | null;
}): string | null {
  const long = tooLong([
    ['name', party.name, 200],
    ['phone', party.phone, 30],
    ['email', party.email, 255],
  ]);
  if (long) return long;
  if (party.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(party.email)) {
    return `email "${party.email}" is not an email address`;
  }
  return taxPlaceProblem(party);
}

/** Finds people who are already there, by GSTIN, or by name together with phone. */
class KnownParties {
  private readonly seen = new Set<string>();

  constructor(rows: Array<{ name: string; phone: string | null; gstin: string | null }>) {
    rows.forEach((row) => this.add(row));
  }

  private keys(row: { name: string; phone: string | null; gstin: string | null }): string[] {
    const phone = (row.phone ?? '').replace(/\D/g, '').slice(-10);
    return [
      `name:${row.name.trim().toLowerCase()}:${phone}`,
      ...(row.gstin ? [`gstin:${row.gstin.toUpperCase()}`] : []),
    ];
  }

  /** Says whether the row is new, and remembers it. */
  add(row: { name: string; phone: string | null; gstin: string | null }): boolean {
    const keys = this.keys(row);
    if (keys.some((key) => this.seen.has(key))) return false;
    keys.forEach((key) => this.seen.add(key));
    return true;
  }
}

/**
 * Brings in products, customers, suppliers and opening stock from a CSV file. Rows with a mistake are listed and
 * left out.
 */
export class ImportService {
  private readonly inventoryService: InventoryService;

  constructor(private readonly dbProvider: DatabaseProvider) {
    this.inventoryService = new InventoryService(dbProvider);
  }

  async previewImport(
    organizationId: string,
    entityType: ImportEntityType,
    rowsInput: Array<Record<string, string>> | string,
  ) {
    const rows = typeof rowsInput === 'string' ? parseCsvText(rowsInput) : rowsInput;
    if (!rows.length) {
      throw new BadRequestError('CSV contains no data rows (header + at least 1 row required)');
    }

    return this.dbProvider.withTenant(organizationId, async (tx) => {
      const validRows: Array<{ rowNumber: number; normalized: Record<string, unknown> }> = [];
      const errors: ImportErrorRow[] = [];

      if (entityType === 'products') {
        const existingSkus = new Set(
          (
            await tx
              .select({ sku: products.sku })
              .from(products)
              .where(and(eq(products.organizationId, organizationId), isNull(products.deletedAt)))
          ).map((r) => r.sku.toLowerCase()),
        );
        const unitRows = await tx
          .select()
          .from(units)
          .where(eq(units.organizationId, organizationId));
        const unitMap = new Map<string, string>();
        for (const u of unitRows) {
          unitMap.set(u.shortName.toLowerCase(), u.id);
          unitMap.set(u.name.toLowerCase(), u.id);
        }
        const defaultUnitId = unitRows.find((u) => u.shortName.toUpperCase() === 'PCS')?.id;

        const catRows = await tx
          .select()
          .from(productCategories)
          .where(
            and(
              eq(productCategories.organizationId, organizationId),
              isNull(productCategories.deletedAt),
            ),
          );
        const catMap = new Map(catRows.map((c) => [c.name.toLowerCase(), c.id]));

        const seenSkus = new Set<string>();
        const usedCodes = new Set(
          [
            ...(await tx
              .select({ a: products.barcode, b: products.looseBarcode })
              .from(products)
              .where(and(eq(products.organizationId, organizationId), isNull(products.deletedAt)))),
            ...(await tx
              .select({ a: productVariants.barcode, b: productVariants.sku })
              .from(productVariants)
              .where(
                and(
                  eq(productVariants.organizationId, organizationId),
                  isNull(productVariants.deletedAt),
                ),
              )),
          ].flatMap((row) => [row.a, row.b].flatMap((code) => (code ? [code.toLowerCase()] : []))),
        );
        rows.forEach((raw, idx) => {
          const rowNumber = idx + 2;
          const name = (raw.name || raw.product_name || '').trim();
          const sku = (raw.sku || '').trim();
          const purchasePrice = readNumber(raw.purchase_price ?? raw.cost_price);
          const sellingPrice = readNumber(raw.selling_price ?? raw.price);
          const taxRate = readNumber((raw.tax_rate ?? raw.gst_rate)?.replace('%', ''));
          const minStockLevel = readNumber(raw.min_stock_level ?? raw.reorder_level);
          const openingStock = readNumber(raw.opening_stock);
          const isService = /^(yes|y|true|1)$/i.test((raw.is_service || '').trim());

          if (!name || !sku) {
            errors.push({ rowNumber, raw, error: 'The name or the item code (sku) is missing' });
            return;
          }
          const long = tooLong([
            ['name', name, 250],
            ['sku', sku, 100],
            ['barcode', raw.barcode?.trim() ?? null, 120],
            ['loose_barcode', raw.loose_barcode?.trim() ?? null, 120],
            ['hsn_sac', (raw.hsn_sac || raw.hsn || '').trim(), 30],
            ['batch_number', (raw.batch_number || '').trim(), 100],
            ['category', (raw.category || raw.category_name || '').trim(), 150],
          ]);
          if (long) {
            errors.push({ rowNumber, raw, error: long });
            return;
          }
          if (usedCodes.has(sku.toLowerCase())) {
            errors.push({ rowNumber, raw, error: `The code "${sku}" is the barcode of another product` });
            return;
          }
          if (seenSkus.has(sku.toLowerCase())) {
            errors.push({ rowNumber, raw, error: `The item code "${sku}" is in the file twice` });
            return;
          }
          if (existingSkus.has(sku.toLowerCase())) {
            errors.push({ rowNumber, raw, error: `You already have a product with the item code "${sku}"` });
            return;
          }
          if (!(sellingPrice > 0 && sellingPrice <= MAX_MONEY)) {
            errors.push({ rowNumber, raw, error: 'selling_price is required and must be more than 0' });
            return;
          }
          if (!(purchasePrice >= 0 && purchasePrice <= MAX_MONEY)) {
            errors.push({ rowNumber, raw, error: 'purchase_price must be a number like 1200.50' });
            return;
          }
          if (!isStandardGstRate(taxRate)) {
            errors.push({ rowNumber, raw, error: `"${raw.tax_rate ?? raw.gst_rate}" is not a GST rate` });
            return;
          }

          const unitKey = (raw.unit || raw.unit_short_name || '').trim().toLowerCase();
          if (unitKey && !unitMap.has(unitKey)) {
            errors.push({ rowNumber, raw, error: `You have no unit called "${raw.unit || raw.unit_short_name}"` });
            return;
          }
          const unitId = unitKey ? unitMap.get(unitKey) : defaultUnitId;
          if (!unitId) {
            errors.push({ rowNumber, raw, error: 'unit is needed, like PCS or KG' });
            return;
          }
          const unitShortName = unitRows.find((u) => u.id === unitId)?.shortName;
          const looseKey = (raw.loose_unit || '').trim().toLowerCase();
          const looseUnitId = looseKey ? unitMap.get(looseKey) : undefined;
          const piecesPerUnit = looseUnitId ? Number(raw.pieces_per_unit ?? 0) : null;
          const loosePrice = raw.loose_price ? readNumber(raw.loose_price) : null;
          if (looseKey && (!looseUnitId || looseUnitId === unitId)) {
            errors.push({ rowNumber, raw, error: `loose_unit "${raw.loose_unit}" is not another unit you have` });
            return;
          }
          if (
            piecesPerUnit !== null &&
            !(Number.isInteger(piecesPerUnit) && piecesPerUnit >= 2 && piecesPerUnit <= 10000)
          ) {
            errors.push({ rowNumber, raw, error: 'pieces_per_unit must be a whole number from 2 to 10000' });
            return;
          }
          if (loosePrice !== null && !(loosePrice >= 0)) {
            errors.push({ rowNumber, raw, error: 'loose_price must be a number' });
            return;
          }

          const expiryText = (raw.expiry_date || '').trim();
          const expiryDate = expiryText ? readDate(expiryText) : null;
          const trackBatches =
            Boolean(expiryText) || /^(yes|y|true|1)$/i.test((raw.has_expiry || '').trim());
          if (expiryText && !expiryDate) {
            errors.push({ rowNumber, raw, error: `expiry_date "${expiryText}" is not a date like 2027-03-31` });
            return;
          }
          if (trackBatches && openingStock > 0 && !expiryDate) {
            errors.push({ rowNumber, raw, error: 'expiry_date is needed for the opening stock' });
            return;
          }

          const codes = [raw.barcode, raw.loose_barcode]
            .map((code) => (code || '').trim().toLowerCase())
            .filter(Boolean);
          const usedCode = codes.find(
            (code, at) =>
              usedCodes.has(code) ||
              existingSkus.has(code) ||
              (seenSkus.has(code) && code !== sku.toLowerCase()) ||
              codes.indexOf(code) !== at,
          );
          if (usedCode) {
            errors.push({ rowNumber, raw, error: `The barcode "${usedCode}" is already used` });
            return;
          }

          if (isService && (openingStock > 0 || trackBatches || looseKey)) {
            errors.push({ rowNumber, raw, error: 'A service has no stock, expiry date or loose pieces' });
            return;
          }
          const countedIn = {
            unit: unitShortName ?? '',
            looseUnit: raw.loose_unit || null,
            piecesPerUnit,
          };
          for (const [label, value] of [
            ['opening_stock', openingStock],
            ['min_stock_level', minStockLevel],
          ] as const) {
            const problem = Number.isNaN(value)
              ? 'must be a number'
              : stockQuantityProblem(value, countedIn, { allowZero: true });
            if (problem) {
              errors.push({ rowNumber, raw, error: `${label} ${problem}` });
              return;
            }
          }

          const catKey = (raw.category || raw.category_name || '').trim().toLowerCase();
          const categoryId = catKey ? catMap.get(catKey) ?? null : null;
          const newCategory = catKey && !categoryId ? (raw.category || raw.category_name).trim() : null;

          seenSkus.add(sku.toLowerCase());
          codes.forEach((code) => usedCodes.add(code));
          validRows.push({
            rowNumber,
            normalized: {
              name,
              sku,
              barcode: (raw.barcode || '').trim() || null,
              hsnSac: (raw.hsn_sac || raw.hsn || '').trim() || null,
              categoryId,
              newCategory,
              isService,
              unitId,
              purchasePrice,
              sellingPrice,
              taxRate,
              minStockLevel,
              openingStock,
              trackBatches,
              expiryDate,
              batchNumber: (raw.batch_number || '').trim() || null,
              looseUnitId: looseUnitId ?? null,
              piecesPerUnit,
              loosePrice: looseUnitId ? loosePrice : null,
              looseBarcode: looseUnitId ? (raw.loose_barcode || '').trim() || null : null,
            },
          });
        });
      } else if (entityType === 'customers') {
        const known = new KnownParties(
          await tx
            .select({ name: customers.name, phone: customers.phone, gstin: customers.gstin })
            .from(customers)
            .where(and(eq(customers.organizationId, organizationId), isNull(customers.deletedAt))),
        );
        rows.forEach((raw, idx) => {
          const rowNumber = idx + 2;
          const name = (raw.name || raw.customer_name || '').trim();
          if (!name) {
            errors.push({ rowNumber, raw, error: 'The name is missing' });
            return;
          }
          const openingBalance = readNumber(raw.opening_balance);
          const creditLimit = readNumber(raw.credit_limit);
          const party = {
            name,
            phone: (raw.phone || '').trim() || null,
            email: (raw.email || '').trim() || null,
            gstin: (raw.gstin || '').trim().toUpperCase() || null,
            state: (raw.state || '').trim() || null,
          };
          const problem =
            partyProblem(party) ??
            (!(openingBalance >= 0 && openingBalance <= MAX_MONEY)
              ? 'opening_balance must be a number like 1200.50'
              : !(creditLimit >= 0 && creditLimit <= MAX_MONEY)
                ? 'credit_limit must be a number like 50000'
                : !known.add(party)
                  ? `${name} is already there, with the same phone or GSTIN`
                  : null);
          if (problem) {
            errors.push({ rowNumber, raw, error: problem });
            return;
          }
          validRows.push({
            rowNumber,
            normalized: {
              ...party,
              state: taxState(party),
              customerType: (raw.customer_type || 'retail').trim().toLowerCase() || 'retail',
              billingAddress: (raw.billing_address || raw.address || '').trim() || null,
              openingBalance,
              creditLimit,
            },
          });
        });
      } else if (entityType === 'suppliers') {
        const known = new KnownParties(
          await tx
            .select({ name: suppliers.name, phone: suppliers.phone, gstin: suppliers.gstin })
            .from(suppliers)
            .where(and(eq(suppliers.organizationId, organizationId), isNull(suppliers.deletedAt))),
        );
        rows.forEach((raw, idx) => {
          const rowNumber = idx + 2;
          const name = (raw.name || raw.supplier_name || '').trim();
          if (!name) {
            errors.push({ rowNumber, raw, error: 'The name is missing' });
            return;
          }
          const openingBalance = readNumber(raw.opening_balance);
          const contactPerson = (raw.contact_person || '').trim() || null;
          const party = {
            name,
            phone: (raw.phone || '').trim() || null,
            email: (raw.email || '').trim() || null,
            gstin: (raw.gstin || '').trim().toUpperCase() || null,
            state: (raw.state || '').trim() || null,
          };
          const problem =
            partyProblem(party) ??
            tooLong([['contact_person', contactPerson, 200]]) ??
            (!(openingBalance >= 0 && openingBalance <= MAX_MONEY)
              ? 'opening_balance must be a number like 1200.50'
              : !known.add(party)
                ? `${name} is already there, with the same phone or GSTIN`
                : null);
          if (problem) {
            errors.push({ rowNumber, raw, error: problem });
            return;
          }
          validRows.push({
            rowNumber,
            normalized: {
              ...party,
              state: taxState(party),
              contactPerson,
              address: (raw.address || '').trim() || null,
              openingBalance,
            },
          });
        });
      } else if (entityType === 'opening_stock') {
        const prodRows = await tx
          .select({
            id: products.id,
            sku: products.sku,
            purchasePrice: products.purchasePrice,
            unit: units.shortName,
            looseUnit: looseUnits.shortName,
            piecesPerUnit: products.piecesPerUnit,
            trackBatches: products.trackBatches,
            isService: products.isService,
          })
          .from(products)
          .innerJoin(units, eq(units.id, products.unitId))
          .leftJoin(looseUnits, eq(looseUnits.id, products.looseUnitId))
          .where(and(eq(products.organizationId, organizationId), isNull(products.deletedAt)));
        const variantRows = await tx
          .select({
            id: productVariants.id,
            productId: productVariants.productId,
            sku: productVariants.sku,
            purchasePrice: productVariants.purchasePrice,
          })
          .from(productVariants)
          .where(
            and(eq(productVariants.organizationId, organizationId), isNull(productVariants.deletedAt)),
          );
        const prodById = new Map(prodRows.map((p) => [p.id, p]));
        const prodBySku = new Map(
          prodRows.map((p) => [p.sku.toLowerCase(), { ...p, variantId: null as string | null }]),
        );
        for (const v of variantRows) {
          const parent = prodById.get(v.productId);
          if (!parent) continue;
          prodBySku.set(v.sku.toLowerCase(), {
            ...parent,
            sku: v.sku,
            variantId: v.id,
            purchasePrice: Number(v.purchasePrice) > 0 ? v.purchasePrice : parent.purchasePrice,
          });
        }
        const entered = await tx
          .select({
            productId: stockMovements.productId,
            variantId: stockMovements.variantId,
            warehouseId: stockMovements.warehouseId,
            batchNumber: productBatches.batchNumber,
          })
          .from(stockMovements)
          .leftJoin(productBatches, eq(productBatches.id, stockMovements.batchId))
          .where(
            and(
              eq(stockMovements.organizationId, organizationId),
              eq(stockMovements.movementType, 'opening_stock'),
            ),
          );
        const openingKey = (o: {
          productId: string;
          variantId: string | null;
          warehouseId: string;
          batchNumber: string | null;
        }) => [o.productId, o.variantId, o.warehouseId, o.batchNumber].join(':').toLowerCase();
        const alreadyOpened = new Set(entered.map(openingKey));

        const whRows = await tx
          .select({ id: warehouses.id, code: warehouses.code, name: warehouses.name })
          .from(warehouses)
          .where(and(eq(warehouses.organizationId, organizationId), eq(warehouses.isActive, true)));
        const whByCode = new Map(whRows.map((w) => [w.code.toLowerCase(), w.id]));
        const defaultWhId = await this.inventoryService.getDefaultWarehouseId(tx, organizationId);

        rows.forEach((raw, idx) => {
          const rowNumber = idx + 2;
          const sku = (raw.sku || '').trim();
          const qty = readNumber(raw.quantity ?? raw.opening_stock);
          const prod = sku ? prodBySku.get(sku.toLowerCase()) : undefined;
          if (!prod) {
            errors.push({ rowNumber, raw, error: `No product has the item code "${sku}"` });
            return;
          }
          if (prod.isService) {
            errors.push({ rowNumber, raw, error: `${sku} is a service, so it has no stock` });
            return;
          }
          const problem = Number.isNaN(qty) ? 'must be a number' : stockQuantityProblem(qty, prod);
          if (problem) {
            errors.push({ rowNumber, raw, error: `Quantity ${problem}` });
            return;
          }
          const expiryText = (raw.expiry_date || '').trim();
          const expiryDate = expiryText ? readDate(expiryText) : null;
          if (prod.trackBatches && !expiryDate) {
            errors.push({ rowNumber, raw, error: 'expiry_date is needed, like 2027-03-31' });
            return;
          }
          const whCode = (raw.warehouse_code || '').trim().toLowerCase();
          const warehouseId = whCode ? whByCode.get(whCode) : defaultWhId;
          if (!warehouseId) {
            errors.push({ rowNumber, raw, error: `You have no warehouse with the code "${raw.warehouse_code}"` });
            return;
          }
          const unitCost = readNumber(raw.unit_cost, Number(prod.purchasePrice));
          if (!(unitCost >= 0 && unitCost <= MAX_MONEY)) {
            errors.push({ rowNumber, raw, error: 'unit_cost must be a number like 1200.50' });
            return;
          }
          const batchNumber = (raw.batch_number || '').trim() || null;
          const long = tooLong([['batch_number', batchNumber, 100]]);
          if (long) {
            errors.push({ rowNumber, raw, error: long });
            return;
          }
          const key = openingKey({
            productId: prod.id,
            variantId: prod.variantId,
            warehouseId,
            batchNumber: prod.trackBatches ? (batchNumber ?? `EXP-${expiryDate}`) : null,
          });
          if (alreadyOpened.has(key)) {
            errors.push({
              rowNumber,
              raw,
              error: `${sku} already has opening stock there. Use Correct stock to change it`,
            });
            return;
          }
          alreadyOpened.add(key);

          validRows.push({
            rowNumber,
            normalized: {
              productId: prod.id,
              variantId: prod.variantId,
              sku: prod.sku,
              warehouseId,
              quantity: qty,
              expiryDate,
              batchNumber,
              unitCost,
            },
          });
        });
      }

      return {
        entityType,
        totalRows: rows.length,
        validCount: validRows.length,
        errorCount: errors.length,
        validRows,
        errors,
      };
    });
  }

  async commitImport(
    organizationId: string,
    userId: string,
    entityType: ImportEntityType,
    rowsInput: Array<Record<string, string>> | string,
  ) {
    const preview = await this.previewImport(organizationId, entityType, rowsInput);
    if (preview.validCount === 0) {
      throw new BadRequestError('No valid rows found to import');
    }

    return this.dbProvider.withTenant(organizationId, async (tx) => {
      let importedCount = 0;
      const defaultWhId = await this.inventoryService.getDefaultWarehouseId(tx, organizationId);

      if (entityType === 'products') {
        const madeCategories = new Map<string, string>();
        for (const item of preview.validRows) {
          const d = item.normalized as {
            name: string;
            sku: string;
            barcode: string | null;
            hsnSac: string | null;
            categoryId: string | null;
            newCategory: string | null;
            isService: boolean;
            unitId: string;
            purchasePrice: number;
            sellingPrice: number;
            taxRate: number;
            minStockLevel: number;
            openingStock: number;
            trackBatches: boolean;
            expiryDate: string | null;
            batchNumber: string | null;
            looseUnitId: string | null;
            piecesPerUnit: number | null;
            loosePrice: number | null;
            looseBarcode: string | null;
          };
          // A category the file names and the shop does not have yet is made once.
          if (d.newCategory) {
            const key = d.newCategory.toLowerCase();
            if (!madeCategories.has(key)) {
              const [category] = await tx
                .insert(productCategories)
                .values({ organizationId, name: d.newCategory })
                .returning({ id: productCategories.id });
              madeCategories.set(key, category.id);
            }
            d.categoryId = madeCategories.get(key)!;
          }
          const [created] = await tx
            .insert(products)
            .values({
              organizationId,
              name: d.name,
              sku: d.sku,
              barcode: d.barcode,
              hsnSac: d.hsnSac,
              categoryId: d.categoryId,
              unitId: d.unitId,
              purchasePrice: round4(d.purchasePrice),
              sellingPrice: round4(d.sellingPrice),
              gstType: 'GST',
              taxRate: round4(d.taxRate),
              openingStock: roundStock(d.openingStock),
              minStockLevel: roundStock(d.minStockLevel),
              trackBatches: d.trackBatches,
              isService: d.isService,
              looseUnitId: d.looseUnitId,
              piecesPerUnit: d.piecesPerUnit,
              loosePrice: d.loosePrice === null ? null : round4(d.loosePrice),
              looseBarcode: d.looseBarcode,
              createdBy: userId,
            })
            .returning();

          if (d.openingStock > 0) {
            await this.inventoryService.receiveInTx(tx, {
              organizationId,
              productId: created.id,
              warehouseId: defaultWhId,
              movementType: 'opening_stock',
              quantity: d.openingStock,
              batchNumber: d.batchNumber,
              expiryDate: d.expiryDate,
              unitCost: d.purchasePrice,
              referenceType: 'csv_import',
              referenceId: created.id,
              referenceNumber: created.sku,
              remarks: 'Opening stock via CSV import',
              userId,
            });
          } else {
            await tx
              .insert(stockBalances)
              .values({
                organizationId,
                productId: created.id,
                variantId: null,
                warehouseId: defaultWhId,
                quantity: '0.0000',
                avgCost: round4(d.purchasePrice),
              })
              .onConflictDoNothing();
          }
          importedCount += 1;
        }
      } else if (entityType === 'customers') {
        for (const item of preview.validRows) {
          const d = item.normalized as {
            name: string;
            customerType: string;
            phone: string | null;
            email: string | null;
            gstin: string | null;
            state: string | null;
            billingAddress: string | null;
            openingBalance: number;
            creditLimit: number;
          };
          await tx.insert(customers).values({
            organizationId,
            name: d.name,
            customerType: ['retail', 'wholesale', 'business', 'walk_in'].includes(d.customerType)
              ? d.customerType
              : 'retail',
            phone: d.phone,
            email: d.email,
            gstin: d.gstin,
            state: d.state,
            billingAddress: d.billingAddress,
            openingBalance: round2(d.openingBalance),
            creditLimit: round2(d.creditLimit),
          });
          importedCount += 1;
        }
      } else if (entityType === 'suppliers') {
        for (const item of preview.validRows) {
          const d = item.normalized as {
            name: string;
            contactPerson: string | null;
            phone: string | null;
            email: string | null;
            gstin: string | null;
            state: string | null;
            address: string | null;
            openingBalance: number;
          };
          await tx.insert(suppliers).values({
            organizationId,
            name: d.name,
            contactPerson: d.contactPerson,
            phone: d.phone,
            email: d.email,
            gstin: d.gstin,
            state: d.state,
            address: d.address,
            openingBalance: round2(d.openingBalance),
          });
          importedCount += 1;
        }
      } else if (entityType === 'opening_stock') {
        for (const item of preview.validRows) {
          const d = item.normalized as {
            productId: string;
            variantId: string | null;
            sku: string;
            warehouseId: string;
            quantity: number;
            unitCost: number;
            expiryDate: string | null;
            batchNumber: string | null;
          };
          await this.inventoryService.receiveInTx(tx, {
            organizationId,
            productId: d.productId,
            variantId: d.variantId,
            warehouseId: d.warehouseId,
            movementType: 'opening_stock',
            quantity: d.quantity,
            batchNumber: d.batchNumber,
            expiryDate: d.expiryDate,
            unitCost: d.unitCost,
            referenceType: 'csv_import',
            referenceNumber: d.sku,
            remarks: 'Opening stock via CSV import',
            userId,
          });
          importedCount += 1;
        }
      }

      await writeAuditLog(tx, {
        organizationId,
        userId,
        action: 'data.csv_imported',
        entityType,
        metadata: {
          importedCount,
          skippedErrorCount: preview.errorCount,
        },
      });

      return {
        entityType,
        importedCount,
        skippedErrorCount: preview.errorCount,
        errors: preview.errors,
      };
    });
  }
}

export { sql };
