import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDismiss } from '../../hooks/useDismiss';
import { useAuth } from '../../providers/AuthProvider';
import { apiClient } from '../../services/apiClient';
import { formatCurrency, formatSellingPrice } from '../../utils/format';

interface GlobalSearchResult {
  products: Array<{ id: string; name: string; sku: string; selling_price: string }>;
  customers: Array<{ id: string; name: string; phone: string | null }>;
  suppliers: Array<{ id: string; name: string; phone: string | null }>;
  invoices: Array<{ id: string; invoice_number: string; customer_name_snapshot: string; grand_total: string }>;
  purchases: Array<{ id: string; purchase_number: string; supplier_name_snapshot: string; grand_total: string }>;
}

/** Header search. Keeps its own typing state so keystrokes never re-render the page around it. */
export function GlobalSearch() {
  const { activeOrg } = useAuth();
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLDivElement>(null);
  useDismiss(searchRef, searchOpen, () => setSearchOpen(false));

  // 250ms debounce avoids a request per keystroke
  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedSearch(searchQuery.trim()), 250);
    return () => window.clearTimeout(t);
  }, [searchQuery]);

  const searchResults = useQuery({
    queryKey: ['global-search', activeOrg?.organizationId, debouncedSearch],
    queryFn: () =>
      apiClient.get<GlobalSearchResult>(`/dashboard/search?q=${encodeURIComponent(debouncedSearch)}`),
    enabled: debouncedSearch.length >= 2,
    staleTime: 10_000,
  });

  return (
  <div ref={searchRef} className="relative hidden md:block flex-1 max-w-sm">
    <Search
      className="h-3.5 w-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
      strokeWidth={1.75}
    />
    <input
      type="text"
      value={searchQuery}
      onFocus={() => setSearchOpen(true)}
      onChange={(e) => {
        setSearchQuery(e.target.value);
        setSearchOpen(true);
      }}
      placeholder="Search products, invoices, parties..."
      className="w-full h-8 pl-8 pr-3 rounded-md border border-line-strong bg-surface-bg text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
    />
    {searchOpen && searchQuery.trim().length >= 2 && (
      <div className="absolute left-0 right-0 mt-1 bg-surface border border-line rounded-lg shadow-modal max-h-80 overflow-y-auto z-50 p-2 text-xs">
        {searchResults.isLoading ? (
          <p className="p-2 text-ink-secondary">Searching...</p>
        ) : !searchResults.data ||
          (searchResults.data.products.length === 0 &&
            searchResults.data.customers.length === 0 &&
            searchResults.data.invoices.length === 0 &&
            searchResults.data.suppliers.length === 0 &&
            searchResults.data.purchases.length === 0) ? (
          <p className="p-2 text-ink-secondary">No matching records</p>
        ) : (
          <div className="space-y-2">
            {searchResults.data.products.length > 0 && (
              <div>
                <p className="px-2 py-0.5 text-[10px] font-semibold uppercase text-ink-muted">
                  Products
                </p>
                {searchResults.data.products.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setSearchOpen(false);
                      navigate(`/inventory/products/${p.id}`);
                    }}
                    className="w-full text-left px-2 py-1.5 rounded hover:bg-surface-subtle flex justify-between"
                  >
                    <span className="font-medium text-ink truncate">
                      {p.name} ({p.sku})
                    </span>
                    <span className="text-ink-secondary">
                      {formatSellingPrice(p.selling_price, activeOrg?.currency || 'INR')}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {searchResults.data.invoices.length > 0 && (
              <div>
                <p className="px-2 py-0.5 text-[10px] font-semibold uppercase text-ink-muted">
                  Invoices
                </p>
                {searchResults.data.invoices.map((i) => (
                  <button
                    key={i.id}
                    type="button"
                    onClick={() => {
                      setSearchOpen(false);
                      navigate(`/sales/invoices/${i.id}`);
                    }}
                    className="w-full text-left px-2 py-1.5 rounded hover:bg-surface-subtle flex justify-between"
                  >
                    <span className="font-medium text-ink truncate">
                      {i.invoice_number} | {i.customer_name_snapshot}
                    </span>
                    <span className="text-ink-secondary">
                      {formatCurrency(i.grand_total)}
                    </span>
                  </button>
                ))}
              </div>
            )}
            {searchResults.data.customers.length > 0 && (
              <div>
                <p className="px-2 py-0.5 text-[10px] font-semibold uppercase text-ink-muted">
                  Customers
                </p>
                {searchResults.data.customers.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => {
                      setSearchOpen(false);
                      navigate(`/contacts/customers/${c.id}`);
                    }}
                    className="w-full text-left px-2 py-1.5 rounded hover:bg-surface-subtle flex justify-between"
                  >
                    <span className="font-medium text-ink">{c.name}</span>
                    <span className="text-ink-secondary">{c.phone}</span>
                  </button>
                ))}
              </div>
            )}
            {searchResults.data.suppliers.length > 0 && (
              <div>
                <p className="px-2 py-0.5 text-[10px] font-semibold uppercase text-ink-muted">
                  Suppliers
                </p>
                {searchResults.data.suppliers.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setSearchOpen(false);
                      navigate(`/contacts/suppliers/${s.id}`);
                    }}
                    className="w-full text-left px-2 py-1.5 rounded hover:bg-surface-subtle flex justify-between"
                  >
                    <span className="font-medium text-ink">{s.name}</span>
                    <span className="text-ink-secondary">{s.phone}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    )}
  </div>
  );
}
