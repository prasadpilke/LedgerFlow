import { Decimal } from 'decimal.js';
import { quantityProblem } from './unitPrecision';

/**
 * Stock is kept in the main unit of a product. When a BOX of 12 is also sold by the piece, one
 * piece is 1/12 of a box, and `piecesPerUnit` is 12.
 */
export interface StockUnits {
  unitShortName: string;
  looseUnitShortName?: string | null;
  piecesPerUnit?: number | null;
}

const plain = (value: Decimal) =>
  value.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toNumber().toLocaleString('en-IN', { maximumFractionDigits: 3 });

/** Full units and the pieces on top of them: 4.25 boxes of 12 are 4 and 3. */
function split(quantity: string | number, pieces: number): [Decimal, Decimal] {
  const total = new Decimal(Number(quantity) || 0).abs().mul(pieces);
  const whole = total.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  const settled = total.minus(whole).abs().lt(0.001) ? whole : total;
  const units = settled.div(pieces).floor();
  return [units, settled.minus(units.mul(pieces))];
}

/** A stock quantity in words: "4 BOX + 3 PCS". Keep in step with backend/src/utils/stockUnits.ts. */
export function stockText(quantity: string | number | null | undefined, item: StockUnits): string {
  const value = quantity ?? 0;
  const { unitShortName: unit, looseUnitShortName: looseUnit, piecesPerUnit } = item;
  if (!looseUnit || !piecesPerUnit) return `${plain(new Decimal(Number(value) || 0))} ${unit}`;
  const [units, pieces] = split(value, piecesPerUnit);
  const sign = Number(value) < 0 ? '-' : '';
  if (pieces.isZero()) return `${units.isZero() ? '' : sign}${plain(units)} ${unit}`;
  if (units.isZero()) return `${sign}${plain(pieces)} ${looseUnit}`;
  return `${sign}${plain(units)} ${unit} + ${plain(pieces)} ${looseUnit}`;
}

/**
 * What stands in a stock field. A product that is also counted in pieces has two boxes, kept
 * together as "4+3"; everything else is just the number.
 */
export function toStockInput(quantity: string | number, item: StockUnits | undefined): string {
  if (!item?.looseUnitShortName || !item.piecesPerUnit) return String(Number(quantity));
  const [units, pieces] = split(quantity, item.piecesPerUnit);
  return pieces.isZero() ? units.toString() : `${units}+${pieces}`;
}

/** The typed quantity in the main unit, as the server wants it. */
export function stockNumber(input: string, item: StockUnits | undefined): number {
  const [units = '', pieces = ''] = input.split('+');
  return new Decimal(Number(units) || 0)
    .plus(new Decimal(Number(pieces) || 0).div(item?.piecesPerUnit || 1))
    .toDecimalPlaces(8, Decimal.ROUND_HALF_UP)
    .toNumber();
}

/** Explains what is wrong with a typed stock quantity, or returns null when it is fine. */
export function stockProblem(
  input: string,
  item: StockUnits | undefined,
  { allowZero = false }: { allowZero?: boolean } = {},
): string | null {
  const [units, pieces] = input.split('+');
  if (!pieces) return quantityProblem(units, item?.unitShortName, { allowZero });
  return (
    quantityProblem(units || '0', item?.unitShortName, { allowZero: true }) ??
    quantityProblem(pieces, item?.looseUnitShortName, { allowZero: allowZero || stockNumber(input, item) > 0 })
  );
}
