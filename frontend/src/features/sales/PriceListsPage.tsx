import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { QuickAddCustomerModal, QuickAddProductModal } from '../../components/quick-add';
import { StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { PageHeader } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { Line, LineField, Lines } from '../../components/ui/Lines';
import { Select } from '../../components/ui/Select';
import { Slip, SlipFooter } from '../../components/ui/Slip';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Customer, Product } from '../../types/api';
import { formatSellingPrice } from '../../utils/format';
import { mergeCreated } from '../../utils/queryInvalidation';

interface PriceListSummary {
  id: string;
  name: string;
  customerId: string | null;
  customerName: string | null;
  isActive: boolean;
  itemCount: number;
}

interface PriceListDetail {
  priceList: PriceListSummary;
  items: Array<{
    id: string;
    productId: string;
    productName: string;
    sku: string;
    standardPrice: string;
    minQuantity: string;
    customPrice: string | null;
    discountPercent: string;
  }>;
}

interface RuleDraft {
  productId: string;
  customPrice: string;
  /** No bill uses these two yet, so the form keeps what is saved without showing it. */
  minQuantity: string;
  discountPercent: string;
}

const EMPTY_RULE: RuleDraft = { productId: '', customPrice: '', minQuantity: '1', discountPercent: '0' };

export function PriceListsPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const canCreate = hasPermission('price_lists:create');
  const canManage = hasPermission('price_lists:edit');
  const currency = activeOrg?.currency || 'INR';

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [rules, setRules] = useState<RuleDraft[]>([EMPTY_RULE]);
  const [custQuickOpen, setCustQuickOpen] = useState(false);
  const [custInitialName, setCustInitialName] = useState('');
  const [prodQuickOpen, setProdQuickOpen] = useState(false);
  const [prodInitialName, setProdInitialName] = useState('');
  const [pendingRuleIdx, setPendingRuleIdx] = useState<number | null>(null);
  const [extraCustomers, setExtraCustomers] = useState<Customer[]>([]);
  const [extraProducts, setExtraProducts] = useState<Product[]>([]);

  const listQ = useQuery({
    queryKey: ['price-lists'],
    queryFn: () => apiClient.get<PriceListSummary[]>('/price-lists'),
  });

  const customersQ = useQuery({
    queryKey: ['customers-lookup-pl'],
    enabled: modalOpen,
    queryFn: () => apiClient.getAll<Customer>('/customers?status=active'),
  });

  const productsQ = useQuery({
    queryKey: ['products-lookup-pl'],
    enabled: modalOpen,
    queryFn: () => apiClient.getAll<Product>('/products?status=active'),
  });

  const switchMutation = useMutation({
    mutationFn: (p: PriceListSummary) => apiClient.put(`/price-lists/${p.id}`, { isActive: !p.isActive }),
    onSuccess: (_, p) => {
      qc.invalidateQueries({ queryKey: ['price-lists'] });
      showToast('success', p.isActive ? 'Switched off. Usual prices count again' : 'Switched on');
    },
    onError: (err) => showToast('error', 'The price list was not changed', apiErrorMessage(err)),
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name,
        customerId,
        items: rules
          .filter((r) => r.productId)
          .map((r) => ({
            productId: r.productId,
            minQuantity: Number(r.minQuantity || 1),
            customPrice: Number(r.customPrice),
            discountPercent: Number(r.discountPercent || 0),
          })),
      };
      return editingId
        ? apiClient.put(`/price-lists/${editingId}`, payload)
        : apiClient.post('/price-lists', payload);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['price-lists'] });
      setModalOpen(false);
      showToast('success', 'Price list saved');
    },
    onError: (err) => {
      showToast('error', 'The price list was not saved', apiErrorMessage(err));
    },
  });

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setCustomerId('');
    setRules([EMPTY_RULE]);
    setModalOpen(true);
  };

  const openEdit = async (id: string) => {
    try {
      const detail = await apiClient.get<PriceListDetail>(`/price-lists/${id}`);
      setEditingId(id);
      setName(detail.priceList.name);
      setCustomerId(detail.priceList.customerId ?? '');
      setRules(
        detail.items.length > 0
          ? detail.items.map((it) => ({
              productId: it.productId,
              minQuantity: it.minQuantity,
              customPrice: it.customPrice ?? '',
              discountPercent: it.discountPercent,
            }))
          : [EMPTY_RULE],
      );
      setModalOpen(true);
    } catch (err) {
      showToast('error', 'The price list did not open', apiErrorMessage(err));
    }
  };

  const columns: ColumnDef<PriceListSummary>[] = [
    { key: 'name', header: 'Price list', render: (p) => <span className="font-semibold">{p.name}</span> },
    {
      key: 'customerName',
      header: 'For',
      render: (p) => p.customerName || <span className="text-ink-secondary">No customer, so it is not used</span>,
    },
    { key: 'itemCount', header: 'Products', align: 'right', render: (p) => String(p.itemCount) },
    {
      key: 'isActive',
      header: 'Status',
      render: (p) => <StatusBadge status={p.isActive ? 'active' : 'inactive'} />,
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (p) =>
        canManage && (
          <RowActions>
            <Button size="sm" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => openEdit(p.id)}>
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Switch ${p.name} ${p.isActive ? 'off' : 'on'}`}
              onClick={() => switchMutation.mutate(p)}
            >
              {p.isActive ? 'Switch off' : 'Switch on'}
            </Button>
          </RowActions>
        ),
    },
  ];

  const customers = mergeCreated(customersQ.data?.items, extraCustomers);
  const products = mergeCreated(productsQ.data?.items, extraProducts);
  const unitOf = (productId: string) => products.find((p) => p.id === productId)?.unitShortName;
  const updateRule = (idx: number, patch: Partial<RuleDraft>) =>
    setRules((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));

  return (
    <div className="space-y-5">
      <PageHeader
        title="Price lists"
        subtitle="Special rates for one customer. They are filled in by themselves when you make a bill, a quotation or an order for them."
        actions={
          canCreate ? (
            <Button onClick={openCreate}>
              <Plus className="h-4 w-4" />
              New price list
            </Button>
          ) : undefined
        }
      />

      <DataTable
        columns={columns}
        data={listQ.data ?? []}
        rowKey={(p) => p.id}
        isLoading={listQ.isLoading}
        error={listQ.isError ? apiErrorMessage(listQ.error) : null}
        emptyTitle="No price lists yet"
        emptyMessage="Make one when a customer has agreed rates of their own."
      />

      <Slip
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Edit price list' : 'New price list'}
        hint="Special rates for a customer who does not pay the usual price."
        width="wide"
        facts={[
          { label: 'Name of the list', value: name },
          { label: 'Customer', value: customers.find((c) => c.id === customerId)?.name },
          { label: 'Products', value: rules.filter((r) => r.productId).length },
        ]}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Name of the list"
              required
              placeholder="Dealer rates"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Select
              label="For which customer?"
              required
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              addNewLabel="New customer"
              onAddNew={
                hasPermission('customers:create')
                  ? (q) => {
                      setCustInitialName(q);
                      setCustQuickOpen(true);
                    }
                  : undefined
              }
            >
              <option value="">Choose a customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>

          <Lines title="Their rates" addLabel="Add another product" onAdd={() => setRules((p) => [...p, EMPTY_RULE])}>
            {rules.map((r, idx) => (
              <Line
                key={idx}
                number={idx + 1}
                onRemove={rules.length > 1 ? () => setRules((p) => p.filter((_, i) => i !== idx)) : undefined}
              >
                <LineField size="wide">
                  <Select
                    label="Product and usual price"
                    required
                    value={r.productId}
                    onChange={(e) => updateRule(idx, { productId: e.target.value })}
                    addNewLabel="New product"
                    onAddNew={
                      hasPermission('products:create')
                        ? (q) => {
                            setProdInitialName(q);
                            setPendingRuleIdx(idx);
                            setProdQuickOpen(true);
                          }
                        : undefined
                    }
                  >
                    <option value="">Choose a product</option>
                    {products.map((pr) => (
                      <option key={pr.id} value={pr.id}>
                        {pr.name} ({formatSellingPrice(pr.sellingPrice, currency)})
                      </option>
                    ))}
                  </Select>
                </LineField>
                <LineField size="money">
                  <Input
                    label={unitOf(r.productId) ? `Rate for one ${unitOf(r.productId)}` : 'Their rate'}
                    type="number"
                    required
                    min="0.01"
                    step="0.01"
                    value={r.customPrice}
                    onChange={(e) => updateRule(idx, { customPrice: e.target.value })}
                  />
                </LineField>
              </Line>
            ))}
          </Lines>

          <SlipFooter>
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" isLoading={saveMutation.isPending}>
              Save price list
            </Button>
          </SlipFooter>
        </form>
      </Slip>

      <QuickAddCustomerModal
        open={custQuickOpen}
        onClose={() => setCustQuickOpen(false)}
        initialName={custInitialName}
        onCreated={(cust) => {
          setExtraCustomers((p) => [...p, cust]);
          setCustomerId(cust.id);
        }}
      />
      <QuickAddProductModal
        open={prodQuickOpen}
        onClose={() => {
          setProdQuickOpen(false);
          setPendingRuleIdx(null);
        }}
        initialName={prodInitialName}
        onCreated={(prod) => {
          setExtraProducts((p) => [...p, prod]);
          if (pendingRuleIdx !== null) updateRule(pendingRuleIdx, { productId: prod.id });
          setPendingRuleIdx(null);
        }}
      />
    </div>
  );
}
