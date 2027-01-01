import type React from 'react';
import { FormError } from '../services/apiClient';

/** Units sold only in whole numbers. Keep in step with backend/src/utils/unitPrecision.ts. */
const WHOLE_UNITS = new Set([
  'PC', 'PCS', 'PIECE', 'PIECES', 'NO', 'NOS', 'UNIT', 'UNITS', 'BOX', 'BOXES', 'PKT', 'PACKET', 'PACKETS',
  'PACK', 'PACKS', 'SET', 'SETS', 'PAIR', 'PAIRS', 'DOZ', 'DOZEN', 'DOZENS', 'BAG', 'BAGS', 'BOTTLE',
  'BOTTLES', 'ROLL', 'ROLLS', 'CARTON', 'CARTONS',
  'CTN', 'CTNS', 'CASE', 'CASES', 'CRATE', 'CRATES', 'TIN', 'TINS', 'CAN', 'CANS', 'JAR', 'JARS', 'TUBE', 'TUBES',
  'BUNDLE', 'BUNDLES', 'BDL', 'STRIP', 'STRIPS', 'TABLET', 'TABLETS', 'SHEET', 'SHEETS', 'REAM', 'REAMS', 'TRAY',
  'TRAYS', 'POUCH', 'SACHET', 'KIT', 'KITS', 'BAR', 'BARS', 'BTL', 'DRUM', 'DRUMS',
]);

const MAX_QUANTITY_DECIMALS = 3;

export function isWholeUnit(unit: string | null | undefined): boolean {
  return WHOLE_UNITS.has((unit ?? '').trim().replace(/\.$/, '').toUpperCase());
}

/** Explains why a typed quantity is not valid for its unit, or returns null when it is fine. */
export function quantityProblem(
  value: string | number,
  unit: string | null | undefined,
  { allowZero = false }: { allowZero?: boolean } = {},
): string | null {
  const text = String(value).trim();
  const qty = Number(text);
  if (text === '' || Number.isNaN(qty)) return 'Enter a quantity';
  if (qty < 0) return 'Cannot be negative';
  if (qty === 0 && !allowZero) return 'Must be more than 0';
  if (isWholeUnit(unit) && !Number.isInteger(qty)) return `Whole numbers only for ${unit}`;
  if ((text.split('.')[1] ?? '').length > MAX_QUANTITY_DECIMALS) {
    return `Up to ${MAX_QUANTITY_DECIMALS} decimals`;
  }
  return null;
}

/** Props for a quantity `<input>` or `<Input>`: blocks "-", and "." too for whole-number units. */
export function quantityInputProps(
  unit: string | null | undefined,
  { allowZero = false }: { allowZero?: boolean } = {},
) {
  const whole = isWholeUnit(unit);
  const blocked = whole ? /[-+eE.,]/ : /[-+eE]/;
  return {
    type: 'number',
    min: allowZero ? '0' : whole ? '1' : '0.001',
    step: whole ? '1' : 'any',
    inputMode: whole ? ('numeric' as const) : ('decimal' as const),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && blocked.test(e.key)) e.preventDefault();
    },
    onPaste: (e: React.ClipboardEvent<HTMLInputElement>) => {
      if (blocked.test(e.clipboardData.getData('text'))) e.preventDefault();
    },
  };
}

/** Stops a form from being sent while a quantity breaks the rules of its unit. */
export function assertQuantities(
  lines: Array<{ name: string; quantity: string | number; unit: string | null | undefined }>,
  options?: { allowZero?: boolean },
): void {
  for (const line of lines) {
    const problem = quantityProblem(line.quantity, line.unit, options);
    if (problem) throw new FormError(`${line.name}: ${problem}`);
  }
}
