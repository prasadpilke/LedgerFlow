import { Link } from 'react-router-dom';
import { saveCsv } from '../utils/csv';
import { formatCurrency, formatDate } from '../utils/format';
import { DataTable, type ColumnDef } from './ui/DataTable';

/** One row of a customer's or supplier's account, as the server sends it. */
export interface AccountEntry {
  /** The opening balance has no date. */
  date: string | null;
  type: 'opening' | 'bill' | 'note' | 'payment' | 'refund' | 'tds' | 'journal';
  documentId: string | null;
  reference: string;
  notes: string | null;
  debit: string;
  credit: string;
  balance: string;
}

type Side = 'customer' | 'supplier';

const words = (side: Side): Record<AccountEntry['type'], string> => ({
  opening: 'Opening balance',
  bill: side === 'customer' ? 'Bill' : 'Purchase bill',
  note: side === 'customer' ? 'Credit note' : 'Debit note',
  payment: 'Payment',
  refund: 'Refund',
  tds: 'TDS',
  journal: 'Journal entry',
});

const describe = (e: AccountEntry, side: Side) => [words(side)[e.type], e.notes].filter(Boolean).join(', ');

/** What was billed, and what made it less. A customer's bill is a debit, a supplier's bill a credit. */
const sides = (e: AccountEntry, side: Side) =>
  side === 'customer' ? { more: e.debit, less: e.credit } : { more: e.credit, less: e.debit };

export function saveAccountCsv(name: string, entries: AccountEntry[], side: Side): void {
  saveCsv(`${name} account`, [
    ['Date', 'Entry', 'No.', 'Billed', 'Paid or returned', 'Balance', 'Note'],
    ...entries.map((e) => {
      const { more, less } = sides(e, side);
      return [e.date, words(side)[e.type], e.reference, more, less, e.balance, e.notes];
    }),
  ]);
}

/** The running account of one customer or supplier, oldest entry first. */
export function AccountTable({ entries, currency, side }: { entries: AccountEntry[]; currency: string; side: Side }) {
  const amount = (n: string) => (Number(n) ? formatCurrency(n, currency) : '-');
  const billPage = side === 'customer' ? '/sales/invoices' : '/purchases';

  const columns: ColumnDef<AccountEntry>[] = [
    {
      key: 'reference',
      header: 'Entry',
      render: (e) =>
        e.type === 'opening' ? (
          <span className="font-semibold">Opening balance</span>
        ) : (
          <>
            {e.type === 'bill' ? (
              <Link to={`${billPage}/${e.documentId}`} className="font-semibold text-brand hover:underline">
                {e.reference}
              </Link>
            ) : (
              <span className="font-semibold">{e.reference}</span>
            )}
            <span className="block whitespace-normal text-ink-secondary">{describe(e, side)}</span>
          </>
        ),
    },
    { key: 'date', header: 'Date', render: (e) => (e.date ? formatDate(e.date) : 'At the start') },
    { key: 'billed', header: 'Billed', align: 'right', render: (e) => amount(sides(e, side).more) },
    { key: 'paid', header: 'Paid or returned', align: 'right', render: (e) => amount(sides(e, side).less) },
    {
      key: 'balance',
      header: 'Balance',
      align: 'right',
      render: (e) => <span className="font-semibold">{formatCurrency(e.balance, currency)}</span>,
    },
  ];

  return (
    <DataTable
      columns={columns}
      data={entries}
      rowKey={(e) => `${e.type}-${e.documentId}-${e.balance}`}
      emptyTitle="No entries yet"
      emptyMessage="Bills, payments and returns show up here as they happen."
    />
  );
}
