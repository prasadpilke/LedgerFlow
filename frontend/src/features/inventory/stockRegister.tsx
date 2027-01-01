/** The columns of a stock history, shared by the stock page and the product page. */

import type { ColumnDef } from '../../components/ui/DataTable';
import { codeLabel, formatDate } from '../../utils/format';
import { stockText, type StockUnits } from '../../utils/stockUnits';

export interface StockMove extends StockUnits {
  id: string;
  variantName?: string | null;
  batchNumber?: string | null;
  expiryDate?: string | null;
  warehouseName?: string;
  /** The business that owns the warehouse, when it is a shared one. */
  businessName?: string | null;
  movementType: string;
  quantityChange: string;
  newBalance: string;
  referenceNumber: string | null;
  remarks: string | null;
  createdByName: string;
  createdAt: string;
}

/** Why stock went up or down. The codes come from the server. */
export const STOCK_MOVES: Record<string, string> = {
  opening_stock: 'Opening stock',
  purchase_received: 'Bought',
  purchase_return: 'Returned to supplier',
  sales_dispatched: 'Sold',
  customer_return: 'Returned by customer',
  sale_cancelled: 'Bill cancelled',
  positive_adjustment: 'Added by hand',
  negative_adjustment: 'Removed by hand',
  stock_count_adjustment: 'Stock count',
  transfer_in: 'Moved in',
  transfer_out: 'Moved out',
};

/** The columns of a stock register: what happened, how much came in or went out, and what was left. */
export function stockRegisterColumns<T extends StockMove>(): ColumnDef<T>[] {
  return [
    { key: 'createdAt', header: 'Date', render: (m) => formatDate(m.createdAt) },
    {
      key: 'movementType',
      header: 'What happened',
      render: (m) => (
        <>
          <span className="font-semibold">{STOCK_MOVES[m.movementType] ?? codeLabel(m.movementType)}</span>
          <span className="block whitespace-normal text-ink-secondary">
            {m.remarks?.replace(/_/g, ' ') || m.referenceNumber}
          </span>
          {(m.variantName || m.batchNumber) && (
            <span className="block whitespace-normal text-ink-secondary">
              {[
                m.variantName,
                m.batchNumber && `Batch ${m.batchNumber}${m.expiryDate ? `, expires ${formatDate(m.expiryDate)}` : ''}`,
              ]
                .filter(Boolean)
                .join(', ')}
            </span>
          )}
        </>
      ),
    },
    {
      key: 'warehouseName',
      header: 'Where',
      render: (m) => (
        <>
          {m.warehouseName || 'Main Warehouse'}
          {m.businessName && <span className="block text-ink-secondary">{m.businessName}</span>}
        </>
      ),
    },
    {
      key: 'in',
      header: 'In',
      align: 'right',
      render: (m) =>
        Number(m.quantityChange) >= 0 ? (
          <span className="font-semibold text-status-successText">{stockText(m.quantityChange, m)}</span>
        ) : (
          '-'
        ),
    },
    {
      key: 'out',
      header: 'Out',
      align: 'right',
      render: (m) =>
        Number(m.quantityChange) < 0 ? (
          <span className="font-semibold text-status-errorText">
            {stockText(Math.abs(Number(m.quantityChange)), m)}
          </span>
        ) : (
          '-'
        ),
    },
    { key: 'newBalance', header: 'Left', align: 'right', render: (m) => stockText(m.newBalance, m) },
    { key: 'createdByName', header: 'By', render: (m) => m.createdByName },
  ];
}
