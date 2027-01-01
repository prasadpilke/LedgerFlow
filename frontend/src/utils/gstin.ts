/** Mirrors backend/src/utils/gst.ts, so a typing mistake is shown beside the field. */
const STATE_CODES: Record<string, string> = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura',
  '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh', '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra',
  '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry',
  '35': 'Andaman & Nicobar Islands', '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
};

const SHAPE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The state a GSTIN belongs to, from its first two digits. */
export const stateOfGstin = (gstin: string): string | null => STATE_CODES[gstin.slice(0, 2)] ?? null;

/** What is wrong with a GSTIN, or null. Blank is fine: not everybody has one. */
export function gstinProblem(gstin: string): string | null {
  if (!gstin) return null;
  if (!SHAPE.test(gstin)) return 'A GSTIN has 15 letters and digits, such as 29ABCDE1234F1ZW';
  if (!stateOfGstin(gstin)) return `No state has the code ${gstin.slice(0, 2)}`;
  const sum = [...gstin.slice(0, 14)].reduce((total, char, i) => {
    const value = CHARS.indexOf(char) * (i % 2 === 0 ? 1 : 2);
    return total + Math.floor(value / 36) + (value % 36);
  }, 0);
  return CHARS[(36 - (sum % 36)) % 36] === gstin[14]
    ? null
    : 'This GSTIN has a typing mistake. Compare it with the certificate';
}
