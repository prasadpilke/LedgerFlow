import type { Decimal } from 'decimal.js';
import { dec } from '../../utils/money.js';
import { lineStock } from '../../utils/stockUnits.js';

/**
 * What one stock unit of every line really cost: after all discounts, with freight and other
 * charges, and with the GST only when it cannot be claimed back. Same order as the lines.
 */
export function landedCosts(
  bill: { grandTotal: string; gstClaimable: boolean },
  items: Array<{ lineTotal: string; taxAmount: string; quantity: string; piecesPerUnit: number }>,
): Decimal[] {
  const worth = items.reduce((sum, i) => sum.plus(dec(i.lineTotal)), dec(0));
  const extra = dec(bill.grandTotal).minus(worth);
  return items.map((item) => {
    const share = worth.gt(0) ? dec(item.lineTotal).div(worth) : dec(1).div(items.length);
    const cost = dec(item.lineTotal)
      .minus(bill.gstClaimable ? dec(item.taxAmount) : 0)
      .plus(extra.mul(share));
    return cost.lte(0) ? dec(0) : cost.div(lineStock(item));
  });
}
