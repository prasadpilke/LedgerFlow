import { sql, type SQL } from 'drizzle-orm';
import type { AppDb } from '../../providers/interfaces.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';
import { customerEntries, openPurchase, openSale, supplierEntries } from '../../utils/ledger.js';
import { dec, round2 } from '../../utils/money.js';
import type { Decimal } from 'decimal.js';

export type Side = 'customer' | 'supplier';

/** Sales and purchases are settled by the same rules, only the tables differ. */
const SIDES = {
  customer: {
    bills: 'sales_invoices',
    billNumber: 'invoice_number',
    billDate: 'invoice_date',
    billColumn: 'sales_invoice_id',
    party: 'customer_id',
    parties: 'customers',
    notes: 'credit_notes',
    noteColumn: 'credit_note_id',
    noteNumber: 'credit_note_number',
    noteName: 'credit note',
    paid: 'incoming',
    unpaidStatus: 'finalized',
  },
  supplier: {
    bills: 'purchases',
    billNumber: 'purchase_number',
    billDate: 'purchase_date',
    billColumn: 'purchase_id',
    party: 'supplier_id',
    parties: 'suppliers',
    notes: 'debit_notes',
    noteColumn: 'debit_note_id',
    noteNumber: 'debit_note_number',
    noteName: 'debit note',
    paid: 'outgoing',
    unpaidStatus: 'received',
  },
} as const;

const raw = (text: string): SQL => sql.raw(text);

export interface Bill {
  id: string;
  party_id: string | null;
  number: string;
  bill_date: string;
  status: string;
  doc_type: string;
  currency: string;
  rate: string;
  grand_total: string;
  paid_amount: string;
  balance_due: string;
}

export async function lockBill(
  tx: AppDb,
  organizationId: string,
  side: Side,
  billId: string,
): Promise<Bill> {
  const s = SIDES[side];
  const sale = side === 'customer';
  const res = await tx.execute(sql`
    SELECT id, ${raw(s.party)} AS party_id, ${raw(s.billNumber)} AS number, ${raw(s.billDate)}::text AS bill_date, status,
           ${raw(sale ? 'doc_type' : "'purchase'")} AS doc_type,
           ${raw(sale ? 'currency_code' : "'INR'")} AS currency,
           ${raw(sale ? 'exchange_rate' : '1')}::text AS rate,
           grand_total, paid_amount, balance_due
    FROM ${raw(s.bills)}
    WHERE id = ${billId} AND organization_id = ${organizationId} AND deleted_at IS NULL
    FOR UPDATE
  `);
  const bill = res.rows[0] as unknown as Bill | undefined;
  if (!bill) throw new NotFoundError(sale ? 'Sales invoice not found' : 'Purchase record not found');
  return bill;
}

/** Counts an amount (in the currency of the bill) as paid, or as not paid when it is negative. */
export async function changePaid(
  tx: AppDb,
  organizationId: string,
  side: Side,
  billId: string,
  change: Decimal.Value,
): Promise<void> {
  const s = SIDES[side];
  const bill = await lockBill(tx, organizationId, side, billId);
  const paid = dec(bill.paid_amount).plus(dec(change as string));
  const due = dec(bill.grand_total).minus(paid);
  const open = ['finalized', 'received', 'partially_paid', 'paid'].includes(bill.status);
  await tx.execute(sql`
    UPDATE ${raw(s.bills)}
    SET paid_amount = ${round2(paid.lt(0) ? 0 : paid)},
        balance_due = ${open ? round2(due.lt(0) ? 0 : due) : bill.balance_due},
        status = ${!open ? bill.status : due.lte(0) ? 'paid' : paid.gt(0) ? 'partially_paid' : s.unpaidStatus},
        updated_at = NOW()
    WHERE id = ${billId} AND organization_id = ${organizationId}
  `);
}

/** Puts a part of a payment on a bill. The amount is in the currency of the bill. */
export async function allocatePayment(
  tx: AppDb,
  organizationId: string,
  side: Side,
  paymentId: string,
  billId: string,
  amount: Decimal.Value,
): Promise<void> {
  const value = round2(dec(amount as string));
  await tx.execute(sql`
    INSERT INTO payment_allocations (organization_id, payment_id, ${raw(SIDES[side].billColumn)}, allocated_amount)
    VALUES (${organizationId}, ${paymentId}, ${billId}, ${value})
  `);
  if (side === 'supplier') {
    await tx.execute(sql`
      INSERT INTO purchase_payments (organization_id, purchase_id, payment_id, amount)
      VALUES (${organizationId}, ${billId}, ${paymentId}, ${value})
      ON CONFLICT (purchase_id, payment_id) DO UPDATE SET amount = purchase_payments.amount + EXCLUDED.amount
    `);
  }
  await changePaid(tx, organizationId, side, billId, value);
}

/** What the party owes the other side in total. Minus: money they have to get. */
export async function partyBalance(
  tx: AppDb,
  organizationId: string,
  side: Side,
  partyId: string,
): Promise<Decimal> {
  const entries = side === 'customer' ? customerEntries(organizationId) : supplierEntries(organizationId);
  const sum = side === 'customer' ? 'e.debit - e.credit' : 'e.credit - e.debit';
  const res = await tx.execute(sql`
    SELECT (party.opening_balance + COALESCE((
      SELECT SUM(${raw(sum)}) FROM ${entries} e WHERE e.party_id = party.id
    ), 0))::text AS balance
    FROM ${raw(SIDES[side].parties)} party
    WHERE party.id = ${partyId} AND party.organization_id = ${organizationId}
  `);
  return dec((res.rows[0] as { balance: string } | undefined)?.balance);
}

/**
 * Money that was paid ahead and can still be used on a bill or given back, in rupees: payments not
 * used on a bill, less what was given back, less an opening balance that is still to be paid.
 */
export async function advanceOf(
  tx: AppDb,
  organizationId: string,
  side: Side,
  partyId: string,
): Promise<Decimal> {
  const s = SIDES[side];
  const rate = side === 'customer' ? 'b.exchange_rate' : '1';
  const res = await tx.execute(sql`
    SELECT (
      COALESCE((
        SELECT SUM(CASE
          WHEN p.direction = ${s.paid} THEN p.amount - COALESCE((
            SELECT SUM(a.allocated_amount * ${raw(rate)})
            FROM payment_allocations a INNER JOIN ${raw(s.bills)} b ON b.id = a.${raw(s.billColumn)}
            WHERE a.payment_id = p.id
          ), 0)
          WHEN p.${raw(s.noteColumn)} IS NULL THEN -p.amount
          ELSE 0 END)
        FROM payments p
        WHERE p.organization_id = ${organizationId} AND p.deleted_at IS NULL
          AND p.party_type = ${side} AND p.${raw(s.party)} = party.id
      ), 0) - GREATEST(party.opening_balance, 0)
    )::text AS loose
    FROM ${raw(s.parties)} party
    WHERE party.id = ${partyId} AND party.organization_id = ${organizationId}
  `);
  const loose = dec((res.rows[0] as { loose: string } | undefined)?.loose);
  return loose.gt(0) ? loose : dec(0);
}

/**
 * A payment without a bill settles the oldest debt first: the opening balance, then the oldest
 * unpaid bills. What is left stays as money paid ahead. Returns the bills it was put on.
 */
export async function settleOldest(
  tx: AppDb,
  organizationId: string,
  side: Side,
  partyId: string,
  paymentId: string,
): Promise<Array<{ number: string; amount: string }>> {
  const s = SIDES[side];
  let left = await advanceOf(tx, organizationId, side, partyId);
  const payment = await tx.execute(sql`
    SELECT p.amount - COALESCE((
      SELECT SUM(a.allocated_amount) FROM payment_allocations a WHERE a.payment_id = p.id
    ), 0) AS unused
    FROM payments p WHERE p.id = ${paymentId}
  `);
  const unused = dec((payment.rows[0] as { unused: string }).unused);
  if (left.gt(unused)) left = unused;

  const open = await tx.execute(sql`
    SELECT b.id, b.${raw(s.billNumber)} AS number, b.balance_due
    FROM ${raw(s.bills)} b
    WHERE b.organization_id = ${organizationId} AND b.${raw(s.party)} = ${partyId}
      AND ${side === 'customer' ? sql`${openSale('b')} AND b.exchange_rate = 1` : openPurchase('b')}
    ORDER BY COALESCE(b.due_date, b.${raw(s.billDate)}), b.created_at
    FOR UPDATE
  `);
  const settled: Array<{ number: string; amount: string }> = [];
  for (const bill of open.rows as Array<{ id: string; number: string; balance_due: string }>) {
    if (left.lte(0)) break;
    const part = left.lt(dec(bill.balance_due)) ? left : dec(bill.balance_due);
    await allocatePayment(tx, organizationId, side, paymentId, bill.id, part);
    settled.push({ number: bill.number, amount: round2(part) });
    left = left.minus(part);
  }
  return settled;
}

/** Uses money that was paid ahead on one bill, oldest payment first. */
export async function useAdvance(
  tx: AppDb,
  organizationId: string,
  side: Side,
  billId: string,
): Promise<string> {
  const s = SIDES[side];
  const bill = await lockBill(tx, organizationId, side, billId);
  if (!bill.party_id || dec(bill.balance_due).lte(0)) {
    throw new ConflictError('There is nothing left to pay on this bill');
  }
  if (!dec(bill.rate).eq(1)) {
    throw new ConflictError('Money paid ahead can only be used on a bill in rupees');
  }
  const advance = await advanceOf(tx, organizationId, side, bill.party_id);
  if (advance.lte(0)) throw new ConflictError('No money was paid ahead');
  let left = advance.lt(dec(bill.balance_due)) ? advance : dec(bill.balance_due);
  const total = left;

  const res = await tx.execute(sql`
    SELECT p.id, (p.amount - COALESCE((
      SELECT SUM(a.allocated_amount) FROM payment_allocations a WHERE a.payment_id = p.id
    ), 0))::text AS unused
    FROM payments p
    WHERE p.organization_id = ${organizationId} AND p.deleted_at IS NULL
      AND p.party_type = ${side} AND p.direction = ${s.paid} AND p.${raw(s.party)} = ${bill.party_id}
    ORDER BY p.payment_date, p.created_at
  `);
  for (const pay of res.rows as Array<{ id: string; unused: string }>) {
    if (left.lte(0)) break;
    const unused = dec(pay.unused);
    if (unused.lte(0)) continue;
    const part = left.lt(unused) ? left : unused;
    await allocatePayment(tx, organizationId, side, pay.id, billId, part);
    left = left.minus(part);
  }
  return round2(total.minus(left));
}

/** Uses a credit or debit note on a bill. */
export async function applyNote(
  tx: AppDb,
  organizationId: string,
  userId: string,
  side: Side,
  noteId: string,
  billId: string,
  amount: Decimal.Value,
): Promise<void> {
  const s = SIDES[side];
  const value = dec(amount as string);
  const noteRes = await tx.execute(sql`
    SELECT id, ${raw(s.party)} AS party_id, remaining_amount, status
    FROM ${raw(s.notes)}
    WHERE id = ${noteId} AND organization_id = ${organizationId}
    FOR UPDATE
  `);
  const note = noteRes.rows[0] as
    | { party_id: string | null; remaining_amount: string; status: string }
    | undefined;
  if (!note) throw new NotFoundError(`This ${s.noteName} was not found`);
  const bill = await lockBill(tx, organizationId, side, billId);

  if (!['issued', 'partially_applied'].includes(note.status) || dec(note.remaining_amount).lte(0)) {
    throw new ConflictError(`This ${s.noteName} is used up`);
  }
  if (!['finalized', 'received', 'partially_paid'].includes(bill.status) || dec(bill.balance_due).lte(0)) {
    throw new ConflictError(`There is nothing left to pay on ${bill.number}`);
  }
  if ((note.party_id ?? null) !== (bill.party_id ?? null)) {
    throw new BadRequestError(`This ${s.noteName} belongs to somebody else than ${bill.number}`);
  }
  if (value.lte(0)) throw new BadRequestError('Enter an amount above 0');
  if (value.gt(dec(note.remaining_amount))) {
    throw new BadRequestError(`Only ${round2(dec(note.remaining_amount))} is left on this ${s.noteName}`);
  }
  if (value.gt(dec(bill.balance_due))) {
    throw new BadRequestError(`Only ${round2(dec(bill.balance_due))} is left to pay on ${bill.number}`);
  }

  await tx.execute(sql`
    INSERT INTO note_applications (organization_id, ${raw(s.noteColumn)}, ${raw(s.billColumn)}, amount, created_by)
    VALUES (${organizationId}, ${noteId}, ${billId}, ${round2(value)}, ${userId})
  `);
  await spendNote(tx, organizationId, side, noteId, value);
  await changePaid(tx, organizationId, side, billId, value);
}

/** Lowers what is left on a note, or gives it back when the amount is negative. */
export async function spendNote(
  tx: AppDb,
  organizationId: string,
  side: Side,
  noteId: string,
  amount: Decimal.Value,
): Promise<void> {
  const value = round2(dec(amount as string));
  await tx.execute(sql`
    UPDATE ${raw(SIDES[side].notes)}
    SET applied_amount = applied_amount + ${value}::numeric,
        remaining_amount = remaining_amount - ${value}::numeric,
        status = CASE
          WHEN remaining_amount - ${value}::numeric <= 0 THEN 'applied'
          WHEN applied_amount + ${value}::numeric <= 0 THEN 'issued'
          ELSE 'partially_applied' END
    WHERE id = ${noteId} AND organization_id = ${organizationId}
  `);
}

/**
 * Takes every payment and note off a bill that is being cancelled. Returns the money that was paid
 * on it, in rupees: it still belongs to the other side.
 */
export async function releaseBill(
  tx: AppDb,
  organizationId: string,
  side: Side,
  bill: Bill,
): Promise<Decimal> {
  const s = SIDES[side];
  const tds = await tx.execute(sql`
    SELECT entry_number FROM tds_entries
    WHERE organization_id = ${organizationId} AND ${raw(s.billColumn)} = ${bill.id} AND deleted_at IS NULL
    LIMIT 1
  `);
  if (tds.rows[0]) {
    throw new ConflictError(
      `Remove the TDS entry ${(tds.rows[0] as { entry_number: string }).entry_number} of this bill first`,
    );
  }

  const notes = await tx.execute(sql`
    DELETE FROM note_applications
    WHERE organization_id = ${organizationId} AND ${raw(s.billColumn)} = ${bill.id}
    RETURNING ${raw(s.noteColumn)} AS note_id, amount
  `);
  for (const row of notes.rows as Array<{ note_id: string; amount: string }>) {
    await spendNote(tx, organizationId, side, row.note_id, dec(row.amount).negated());
  }

  const paid = await tx.execute(sql`
    DELETE FROM payment_allocations
    WHERE organization_id = ${organizationId} AND ${raw(s.billColumn)} = ${bill.id}
    RETURNING allocated_amount
  `);
  if (side === 'supplier') {
    await tx.execute(sql`DELETE FROM purchase_payments WHERE purchase_id = ${bill.id}`);
  }
  const money = (paid.rows as Array<{ allocated_amount: string }>).reduce(
    (sum, row) => sum.plus(dec(row.allocated_amount)),
    dec(0),
  );
  return money.mul(dec(bill.rate));
}

/** Takes a payment off every bill it paid, and returns those bills. */
export async function releasePayment(
  tx: AppDb,
  organizationId: string,
  side: Side,
  paymentId: string,
): Promise<string[]> {
  const s = SIDES[side];
  const rows = await tx.execute(sql`
    DELETE FROM payment_allocations
    WHERE organization_id = ${organizationId} AND payment_id = ${paymentId}
    RETURNING ${raw(s.billColumn)} AS bill_id, allocated_amount
  `);
  await tx.execute(sql`DELETE FROM purchase_payments WHERE payment_id = ${paymentId}`);
  const released = rows.rows as Array<{ bill_id: string; allocated_amount: string }>;
  for (const row of released) {
    await changePaid(tx, organizationId, side, row.bill_id, dec(row.allocated_amount).negated());
  }
  return [...new Set(released.map((row) => row.bill_id))];
}

/**
 * The account the money goes into or comes out of. Without a choice it is the main account of that
 * kind; a business without one gets it now, so no payment is missing from the books.
 */
export async function paymentAccount(
  tx: AppDb,
  organizationId: string,
  method: string,
  accountId?: string | null,
): Promise<string> {
  if (accountId) {
    const res = await tx.execute(sql`
      SELECT id FROM bank_accounts
      WHERE id = ${accountId} AND organization_id = ${organizationId} AND deleted_at IS NULL
    `);
    if (!res.rows[0]) throw new BadRequestError('That bank or cash account was not found');
    return accountId;
  }
  const kinds = method === 'cash' ? ['cash'] : method === 'upi' ? ['upi', 'bank'] : ['bank'];
  for (const kind of kinds) {
    const res = await tx.execute(sql`
      SELECT id FROM bank_accounts
      WHERE organization_id = ${organizationId} AND account_type = ${kind} AND deleted_at IS NULL
      ORDER BY is_default DESC, created_at, id
      LIMIT 1
    `);
    if (res.rows[0]) return (res.rows[0] as { id: string }).id;
  }
  const created = await tx.execute(sql`
    INSERT INTO bank_accounts (organization_id, account_name, account_type, opening_balance, is_default)
    VALUES (${organizationId}, ${method === 'cash' ? 'Main Cash Register' : 'Main bank account'},
            ${method === 'cash' ? 'cash' : 'bank'}, 0,
            NOT EXISTS (SELECT 1 FROM bank_accounts WHERE organization_id = ${organizationId} AND deleted_at IS NULL))
    RETURNING id
  `);
  return (created.rows[0] as { id: string }).id;
}
