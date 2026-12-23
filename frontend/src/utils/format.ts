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

export function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}
