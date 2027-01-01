import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useWorkAreas } from '../../hooks/useWorkAreas';
import { salesDocName } from '../../lib/salesDocs';
import { useAuth } from '../../providers/AuthProvider';
import { apiClient } from '../../services/apiClient';
import { formatCurrency, formatSellingPrice } from '../../utils/format';
import { useOverlayLayer } from '../ui/Modal';

interface GlobalSearchResult {
  products: Array<{ id: string; name: string; sku: string; selling_price: string }>;
  customers: Array<{ id: string; name: string; phone: string | null }>;
  suppliers: Array<{ id: string; name: string; phone: string | null }>;
  invoices: Array<{
    id: string;
    doc_type: string;
    invoice_number: string;
    customer_name_snapshot: string;
    grand_total: string;
    currency_code: string | null;
  }>;
  quotations: Array<{ id: string; quotation_number: string; customer_name_snapshot: string; grand_total: string }>;
  salesOrders: Array<{ id: string; order_number: string; customer_name_snapshot: string; grand_total: string }>;
  purchases: Array<{ id: string; purchase_number: string; supplier_name_snapshot: string; grand_total: string }>;
  purchaseOrders: Array<{ id: string; po_number: string; supplier_name_snapshot: string; grand_total: string }>;
}

interface Row {
  to: string;
  label: string;
  detail: string;
}

/** Finds a page by name, or a record by its number, name or SKU. */
export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { activeOrg } = useAuth();
  const areas = useWorkAreas();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  const [picked, setPicked] = useState(0);
  const zIndex = useOverlayLayer(open, onClose);
  const currency = activeOrg?.currency || 'INR';
  const query = text.trim().toLowerCase();

  useEffect(() => {
    if (!open) setText('');
  }, [open]);

  // 250ms debounce avoids a request per keystroke
  useEffect(() => {
    const t = window.setTimeout(() => setDebounced(text.trim()), 250);
    return () => window.clearTimeout(t);
  }, [text]);

  const records = useQuery({
    queryKey: ['global-search', activeOrg?.organizationId, debounced],
    queryFn: () => apiClient.get<GlobalSearchResult>(`/dashboard/search?q=${encodeURIComponent(debounced)}`),
    enabled: open && debounced.length >= 2,
    staleTime: 10_000,
  });

  if (!open) return null;

  const pages: Row[] = areas.flatMap((a) =>
    a.links
      .filter((l) => !query || `${l.label} ${l.hint}`.toLowerCase().includes(query))
      .map((l) => ({ to: l.to, label: l.label, detail: a.label })),
  );
  const found = debounced.length >= 2 && query.length >= 2 ? records.data : undefined;
  const groups: Array<{ heading: string; rows: Row[] }> = [
    { heading: 'Pages', rows: query ? pages.slice(0, 6) : pages.slice(0, 8) },
    {
      heading: 'Bills',
      rows: (found?.invoices ?? []).map((i) => ({
        to: `/sales/invoices/${i.id}`,
        label: `${i.invoice_number}, ${i.customer_name_snapshot}`,
        detail: `${salesDocName(i.doc_type)}, ${formatCurrency(i.grand_total, i.currency_code || currency)}`,
      })),
    },
    {
      heading: 'Quotations',
      rows: (found?.quotations ?? []).map((r) => ({
        to: `/sales/quotations?search=${encodeURIComponent(r.quotation_number)}`,
        label: `${r.quotation_number}, ${r.customer_name_snapshot}`,
        detail: formatCurrency(r.grand_total, currency),
      })),
    },
    {
      heading: 'Sales orders',
      rows: (found?.salesOrders ?? []).map((r) => ({
        to: `/sales/orders?search=${encodeURIComponent(r.order_number)}`,
        label: `${r.order_number}, ${r.customer_name_snapshot}`,
        detail: formatCurrency(r.grand_total, currency),
      })),
    },
    {
      heading: 'Products',
      rows: (found?.products ?? []).map((p) => ({
        to: `/inventory/products/${p.id}`,
        label: `${p.name} (${p.sku})`,
        detail: formatSellingPrice(p.selling_price, currency),
      })),
    },
    {
      heading: 'Customers',
      rows: (found?.customers ?? []).map((c) => ({ to: `/contacts/customers/${c.id}`, label: c.name, detail: c.phone ?? '' })),
    },
    {
      heading: 'Suppliers',
      rows: (found?.suppliers ?? []).map((s) => ({ to: `/contacts/suppliers/${s.id}`, label: s.name, detail: s.phone ?? '' })),
    },
    {
      heading: 'Purchase bills',
      rows: (found?.purchases ?? []).map((p) => ({
        to: `/purchases/${p.id}`,
        label: `${p.purchase_number}, ${p.supplier_name_snapshot}`,
        detail: formatCurrency(p.grand_total, currency),
      })),
    },
    {
      heading: 'Purchase orders',
      rows: (found?.purchaseOrders ?? []).map((r) => ({
        to: `/purchases/orders?search=${encodeURIComponent(r.po_number)}`,
        label: `${r.po_number}, ${r.supplier_name_snapshot}`,
        detail: formatCurrency(r.grand_total, currency),
      })),
    },
  ].filter((g) => g.rows.length > 0);
  const flat = groups.flatMap((g) => g.rows);
  const current = Math.min(picked, Math.max(0, flat.length - 1));

  const openRow = (row?: Row) => {
    if (!row) return;
    onClose();
    navigate(row.to);
  };

  return createPortal(
    <div
      style={{ zIndex }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 bg-black/55 px-3 pt-3 sm:pt-20 lf-fade-in"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="mx-auto w-full max-w-xl max-h-[calc(100dvh-1.5rem)] sm:max-h-[70vh] flex flex-col rounded-xl bg-surface border border-line shadow-modal overflow-hidden lf-pop-in"
      >
        <label className="flex items-center gap-3 px-4 border-b border-line shrink-0">
          <Search className="h-5 w-5 text-ink-muted shrink-0" strokeWidth={1.75} />
          <span className="sr-only">Search</span>
          <input
            autoFocus
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setPicked(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                const step = e.key === 'ArrowDown' ? 1 : -1;
                setPicked((current + step + flat.length) % Math.max(1, flat.length));
              } else if (e.key === 'Enter') {
                openRow(flat[current]);
              }
            }}
            placeholder="Page, bill number, product or name"
            className="flex-1 min-w-0 h-14 !bg-transparent text-base text-ink focus:outline-none"
          />
          <button type="button" onClick={onClose} className="text-sm font-medium text-brand px-1 py-2">
            Close
          </button>
        </label>
        <div className="overflow-y-auto py-2">
          {groups.map((g) => (
            <section key={g.heading} aria-label={g.heading} className="pb-2">
              <h2 className="px-4 py-1 text-xs font-medium text-ink-secondary">{g.heading}</h2>
              {g.rows.map((row) => {
                const isPicked = flat[current] === row;
                return (
                  <button
                    key={row.to}
                    type="button"
                    onMouseMove={() => setPicked(flat.indexOf(row))}
                    onClick={() => openRow(row)}
                    className={`w-full flex items-center justify-between gap-4 px-4 py-2 text-left text-sm ${
                      isPicked ? 'bg-brand-light' : ''
                    }`}
                  >
                    <span className="font-medium text-ink truncate">{row.label}</span>
                    <span className="text-ink-secondary shrink-0">{row.detail}</span>
                  </button>
                );
              })}
            </section>
          ))}
          {records.isFetching && query.length >= 2 && <p className="px-4 py-2 text-sm text-ink-secondary">Searching</p>}
          {flat.length === 0 && !records.isFetching && (
            <p className="px-4 py-4 text-sm text-ink-secondary">Nothing found for “{text.trim()}”.</p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
