import type { Decimal } from 'decimal.js';
import { BadRequestError } from './errors.js';
import { dec } from './money.js';
import { settlePieces, type StockUnits } from './stockUnits.js';

/** Units sold only in whole numbers. Keep in step with frontend/src/utils/unitPrecision.ts. */
const WHOLE_UNITS = new Set([
  'PC', 'PCS', 'PIECE', 'PIECES', 'NO', 'NOS', 'UNIT', 'UNITS', 'BOX', 'BOXES', 'PKT', 'PACKET', 'PACKETS',
  'PACK', 'PACKS', 'SET', 'SETS', 'PAIR', 'PAIRS', 'DOZ', 'DOZEN', 'DOZENS', 'BAG', 'BAGS', 'BOTTLE',
  'BOTTLES', 'ROLL', 'ROLLS', 'CARTON', 'CARTONS',
  'CTN', 'CTNS', 'CASE', 'CASES', 'CRATE', 'CRATES', 'TIN', 'TINS', 'CAN', 'CANS', 'JAR', 'JARS', 'TUBE', 'TUBES',
  'BUNDLE', 'BUNDLES', 'BDL', 'STRIP', 'STRIPS', 'TABLET', 'TABLETS', 'SHEET', 'SHEETS', 'REAM', 'REAMS', 'TRAY',
  'TRAYS', 'POUCH', 'SACHET', 'KIT', 'KITS', 'BAR', 'BARS', 'BTL', 'DRUM', 'DRUMS',
]);

export const MAX_QUANTITY_DECIMALS = 3;

export function isWholeUnit(unit: string | null | undefined): boolean {
  return WHOLE_UNITS.has((unit ?? '').trim().replace(/\.$/, '').toUpperCase());
}

/** Explains why a quantity is not valid for its unit, or returns null when it is fine. */
export function quantityProblem(
  value: string | number | Decimal,
  unit: string | null | undefined,
  options: { allowZero?: boolean } = {},
): string | null {
  const qty = dec(value);
  if (options.allowZero ? qty.lt(0) : qty.lte(0)) {
    return options.allowZero ? 'cannot be negative' : 'must be greater than zero';
  }
  if (isWholeUnit(unit) && !qty.isInteger()) return `must be a whole number for unit ${unit}`;
  if (qty.decimalPlaces() > MAX_QUANTITY_DECIMALS) {
    return `can have at most ${MAX_QUANTITY_DECIMALS} decimal places`;
  }
  return null;
}

export function assertQuantity(
  value: string | number | Decimal,
  unit: string | null | undefined,
  label: string,
  options?: { allowZero?: boolean },
): void {
  const problem = quantityProblem(value, unit, options);
  if (problem) throw new BadRequestError(`${label} ${problem}`);
}

/** The same for a quantity in the main unit that may hold loose pieces, such as 4.25 boxes of 12. */
export function stockQuantityProblem(
  value: string | number | Decimal,
  units: Omit<StockUnits, 'name'>,
  options?: { allowZero?: boolean },
): string | null {
  const pieces = units.piecesPerUnit ?? 1;
  if (pieces === 1) return quantityProblem(value, units.unit, options);
  const inPieces = settlePieces(dec(value), pieces).mul(pieces).toDecimalPlaces(3);
  return quantityProblem(inPieces, units.looseUnit, options);
}

export function assertStockQuantity(
  value: string | number | Decimal,
  units: Omit<StockUnits, 'name'>,
  label: string,
  options?: { allowZero?: boolean },
): void {
  const problem = stockQuantityProblem(value, units, options);
  if (problem) throw new BadRequestError(`${label} ${problem}`);
}
