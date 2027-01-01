import { Decimal } from 'decimal.js';
import { BadRequestError } from './errors.js';
import { dec } from './money.js';

/**
 * Stock is kept in the main unit of a product. When a BOX of 12 is also sold by the piece, one
 * piece is 1/12 of a box, and `piecesPerUnit` is 12. Products that are not sold loose have 1.
 */
export interface StockUnits {
  name: string;
  unit: string;
  looseUnit: string | null;
  piecesPerUnit: number | null;
}

/** Eight decimals: one piece out of 10,000 is still exact enough to count back. */
export function roundStock(value: Decimal.Value): string {
  return new Decimal(value).toDecimalPlaces(8, Decimal.ROUND_HALF_UP).toFixed(8);
}

/** Takes the rounding out of a sum of pieces, so 12 times 1/12 box is exactly 1 box. */
export function settlePieces(quantity: Decimal, piecesPerUnit: number | null): Decimal {
  if (!piecesPerUnit || piecesPerUnit <= 1) return quantity;
  const pieces = quantity.mul(piecesPerUnit);
  const whole = pieces.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  return pieces.minus(whole).abs().lt(0.001) ? dec(roundStock(whole.div(piecesPerUnit))) : quantity;
}

/** The unit of a line: the main unit, or the smaller one when it is bought or sold loose. */
export function lineUnit(
  product: StockUnits,
  loose: boolean | undefined,
): { unit: string; piecesPerUnit: number } {
  if (!loose) return { unit: product.unit, piecesPerUnit: 1 };
  if (!product.looseUnit || !product.piecesPerUnit) {
    throw new BadRequestError(`${product.name} is not sold in loose pieces`);
  }
  return { unit: product.looseUnit, piecesPerUnit: product.piecesPerUnit };
}

/** The stock a bill line stands for: 3 pieces of a box of 12 are 0.25 of a box. */
export function lineStock(line: { quantity: string; piecesPerUnit: number }): Decimal {
  return dec(roundStock(dec(line.quantity).div(line.piecesPerUnit)));
}

const plain = (value: Decimal) => value.toDecimalPlaces(3, Decimal.ROUND_HALF_UP).toString();

/** A stock quantity in words: "4 BOX + 3 PCS". Keep in step with frontend/src/utils/stockUnits.ts. */
export function stockText(quantity: Decimal.Value, product: Omit<StockUnits, 'name'>): string {
  const total = settlePieces(dec(quantity as string), product.piecesPerUnit);
  const { unit, looseUnit, piecesPerUnit } = product;
  if (!looseUnit || !piecesPerUnit) return `${plain(total)} ${unit}`;
  const whole = total.abs().floor();
  const pieces = total.abs().minus(whole).mul(piecesPerUnit);
  const sign = total.lt(0) ? '-' : '';
  if (pieces.lt(0.001)) return `${sign}${plain(whole)} ${unit}`;
  if (whole.isZero()) return `${sign}${plain(pieces)} ${looseUnit}`;
  return `${sign}${plain(whole)} ${unit} + ${plain(pieces)} ${looseUnit}`;
}
