/** The choices of the GST dropdown, and how they are saved. */

export type GstType = 'NOT_APPLICABLE' | 'GST' | 'EXEMPTED' | 'NON_GST';

export interface GstChoice {
  gstType: GstType;
  taxRate: string;
}

/** Keep the rates in step with backend/src/utils/gstOptions.ts. */
const GST_RATES = [0, 0.1, 0.25, 1.5, 3, 5, 6, 8.9, 12, 13.8, 14, 18, 28, 40];

const gstOption = (rate: number) => ({ value: `GST:${rate}`, label: `GST @ ${rate}%` });

export const GST_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'NOT_APPLICABLE:0', label: 'Not Applicable' },
  gstOption(0),
  { value: 'EXEMPTED:0', label: 'Exempted' },
  { value: 'NON_GST:0', label: 'Non-GST' },
  ...GST_RATES.slice(1).map(gstOption),
];

/** Records saved before GST types only have a rate and an exempt flag. */
export function toGstChoice(item: {
  gstType?: string | null;
  taxRate: string | number;
  isTaxExempt?: boolean;
}): GstChoice {
  const gstType = (item.gstType ?? (item.isTaxExempt ? 'EXEMPTED' : 'GST')) as GstType;
  return { gstType, taxRate: gstType === 'GST' ? String(Number(item.taxRate)) : '0' };
}

export function gstChoiceValue(choice: GstChoice): string {
  return `${choice.gstType}:${choice.gstType === 'GST' ? Number(choice.taxRate) : 0}`;
}

export function parseGstChoice(value: string): GstChoice {
  const [gstType, taxRate] = value.split(':');
  return { gstType: gstType as GstType, taxRate };
}

export function gstLabel(item: Parameters<typeof toGstChoice>[0]): string {
  const value = gstChoiceValue(toGstChoice(item));
  return GST_OPTIONS.find((o) => o.value === value)?.label ?? `GST @ ${Number(item.taxRate)}%`;
}
