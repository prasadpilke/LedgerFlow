import { FormError } from '../../services/apiClient';
import { readTable } from '../../utils/csv';

export interface GstrRow {
  supplierGstin: string;
  supplierName?: string;
  invoiceNumber: string;
  invoiceDate: string;
  taxableAmount: number;
  cgstAmount?: number;
  sgstAmount?: number;
  igstAmount?: number;
  totalTax?: number;
  invoiceTotal?: number;
}

/** The headings of the GST portal, and shorter ones, written without spaces, signs and capitals. */
const HEADINGS: Record<keyof GstrRow, string[]> = {
  supplierGstin: ['gstinofsupplier', 'suppliergstin', 'gstin', 'gstinuinofsupplier'],
  supplierName: ['tradelegalname', 'tradelegalnameofthesupplier', 'suppliername', 'tradename', 'name'],
  invoiceNumber: ['invoicenumber', 'invoiceno', 'billno', 'documentnumber'],
  invoiceDate: ['invoicedate', 'date', 'billdate', 'documentdate'],
  taxableAmount: ['taxablevalue', 'taxableamount'],
  cgstAmount: ['centraltax', 'cgst', 'cgstamount'],
  sgstAmount: ['stateuttax', 'statetax', 'sgst', 'sgstamount', 'sgstutgst'],
  igstAmount: ['integratedtax', 'igst', 'igstamount'],
  totalTax: ['totaltax', 'gst', 'totalgst', 'taxamount'],
  invoiceTotal: ['invoicevalue', 'invoicetotal', 'total', 'totalamount'],
};

const plain = (text: string) =>
  text
    .replace(/\((₹|rs\.?|inr)\)/gi, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');

const amount = (text: string | undefined) => {
  if (!text) return undefined;
  const value = Number(text.replace(/[₹,\s]/g, ''));
  return Number.isNaN(value) ? undefined : value;
};

/** 05/12/2026 and 5-12-2026 become 2026-12-05. */
const day = (text: string) => {
  const parts = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  return parts ? `${parts[3]}-${parts[2].padStart(2, '0')}-${parts[1].padStart(2, '0')}` : text;
};

/** Reads rows copied from a GSTR-2A or 2B sheet. Says which heading or row is wrong. */
export function readGstrRows(text: string): GstrRow[] {
  const table = readTable(text);
  const fields = Object.keys(HEADINGS) as Array<keyof GstrRow>;
  const places = (row: string[]) =>
    new Map(
      fields.flatMap((field) => {
        const at = row.findIndex((cell) => HEADINGS[field].includes(plain(cell)));
        return at >= 0 ? [[field, at] as const] : [];
      }),
    );
  // The sheet of the portal has a few title lines above the headings.
  const headingRow = table.findIndex((row) => {
    const found = places(row);
    return found.has('supplierGstin') && found.has('invoiceNumber');
  });
  if (headingRow < 0) {
    throw new FormError('Copy the heading row too. It must have the GSTIN of the supplier and the invoice number');
  }
  const at = places(table[headingRow]);
  if (!at.has('invoiceDate') || !at.has('taxableAmount')) {
    throw new FormError('The headings for the invoice date and the taxable value are missing');
  }

  const rows = table.slice(headingRow + 1).map((cells, index) => {
    const cell = (field: keyof GstrRow) => {
      const place = at.get(field);
      return place === undefined ? undefined : cells[place] || undefined;
    };
    const row: GstrRow = {
      supplierGstin: cell('supplierGstin') ?? '',
      supplierName: cell('supplierName'),
      invoiceNumber: cell('invoiceNumber') ?? '',
      invoiceDate: day(cell('invoiceDate') ?? ''),
      taxableAmount: amount(cell('taxableAmount')) ?? 0,
      cgstAmount: amount(cell('cgstAmount')),
      sgstAmount: amount(cell('sgstAmount')),
      igstAmount: amount(cell('igstAmount')),
      totalTax: amount(cell('totalTax')),
      invoiceTotal: amount(cell('invoiceTotal')),
    };
    if (!/^[0-9A-Z]{15}$/i.test(row.supplierGstin)) throw new FormError(`Row ${index + 1}: the GSTIN is not complete`);
    if (!row.invoiceNumber) throw new FormError(`Row ${index + 1}: the invoice number is missing`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.invoiceDate)) {
      throw new FormError(`Row ${index + 1}: write the date as 31/12/2026`);
    }
    return row;
  });
  if (rows.length === 0) throw new FormError('There is no row below the headings');
  return rows;
}
