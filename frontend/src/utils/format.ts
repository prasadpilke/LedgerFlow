/** What somebody owes. Below zero they have paid more than their bills, which is said in words. */
export function formatDues(amount: string | number, currency: string): string {
  return Number(amount) < 0 ? `${formatCurrency(-Number(amount), currency)} paid ahead` : formatCurrency(amount, currency);
}

export function formatCurrency(amount: string | number | null | undefined, currency = 'INR'): string {
  const num = Number(amount ?? 0);
  if (Number.isNaN(num)) return '₹0.00';
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  } catch {
    return `${currency} ${num.toFixed(2)}`;
  }
}

/** Rounded rupees for chart axes and tooltips, where paise are noise. */
export function formatWholeRupees(val: unknown): string {
  const num = Number(val ?? 0);
  if (Number.isNaN(num)) return '₹0';
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
}

/** Short amounts for chart scales: ₹45K, ₹1.2 L, ₹3 Cr. */
export function formatShortAmount(amount: number, currency = 'INR'): string {
  if (currency !== 'INR') {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(amount);
  }
  const sign = amount < 0 ? '-₹' : '₹';
  const size = Math.abs(amount);
  if (size >= 1e7) return `${sign}${formatNumber(size / 1e7, 1)} Cr`;
  if (size >= 1e5) return `${sign}${formatNumber(size / 1e5, 1)} L`;
  if (size >= 1e3) return `${sign}${formatNumber(size / 1e3, 1)}K`;
  return `${sign}${formatNumber(size, 1)}`;
}

export function hasSellingPrice(price: string | number | null | undefined): boolean {
  if (price === null || price === undefined) return false;
  const trimmed = String(price).trim();
  if (!trimmed) return false;
  return !Number.isNaN(Number(trimmed));
}

export function formatSellingPrice(
  price: string | number | null | undefined,
  currency = 'INR',
  fallback = 'Set at billing',
): string {
  if (!hasSellingPrice(price)) return fallback;
  return formatCurrency(price, currency);
}

export function formatNumber(val: string | number | null | undefined, decimals = 2): string {
  const num = Number(val ?? 0);
  if (Number.isNaN(num)) return '0';
  return num.toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: decimals,
  });
}

export function formatDate(dateStr: string | null | undefined): string {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatDateTime(dateStr: string | null | undefined): string {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

/** "+919876543210" -> "+91 98765 43210" */
export function formatMobile(mobile: string | null | undefined): string {
  return mobile?.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2') ?? '';
}

/** First letters of the first and last name; anything in brackets is ignored. */
export function getInitials(name: string): string {
  const words = name.replace(/\(.*?\)/g, ' ').trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((w) => Array.from(w)[0]).join('').toUpperCase() || '?';
}

const DAY_MS = 86_400_000;

/** The date in India a number of days after today, whatever the clock of the device says. */
export function isoDaysAfter(days: number): string {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1000 + days * DAY_MS).toISOString().slice(0, 10);
}

export function todayIso(): string {
  return isoDaysAfter(0);
}

/** Days from today to a date. Less than 0 means the date has passed. */
export function daysUntil(date: string): number {
  return Math.round((Date.parse(date.slice(0, 10)) - Date.parse(todayIso())) / DAY_MS);
}

/** A saved number for an input box: "12.500" becomes "12.5", and nothing saved becomes "0". */
export function plainNumber(value: string | number | null | undefined): string {
  return String(Number(value ?? 0));
}

/** 1 April of the running financial year. In January to March that is last year's April. */
export function financialYearStart(today = todayIso()): string {
  const year = Number(today.slice(0, 4));
  return `${today.slice(5, 7) >= '04' ? year : year - 1}-04-01`;
}

/** Turns a stored code into words: "bank_transfer" -> "Bank transfer", "upi" -> "UPI". */
export function codeLabel(code: string | null | undefined): string {
  if (!code) return '-';
  if (/^(upi|tds|neft|rtgs)$/i.test(code)) return code.toUpperCase();
  const words = code.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
