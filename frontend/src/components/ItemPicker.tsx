import { useState } from 'react';
import { toSellableItems, type SellableItem } from '../hooks/useSellableItems';
import { useAuth } from '../providers/AuthProvider';
import { QuickAddProductModal } from './quick-add';
import { Select } from './ui/Select';

/** Chooses a product, or one variant of it, for a line of a form. A missing product can be added from here. */
export function ItemPicker({
  items,
  value,
  onChange,
  label,
  ariaLabel,
  required,
  placeholder = 'Choose a product',
  describe = (item) => `${item.name} (${item.sku})`,
}: {
  items: SellableItem[];
  value: SellableItem | null;
  onChange: (item: SellableItem | null) => void;
  label?: string;
  ariaLabel?: string;
  required?: boolean;
  placeholder?: string;
  describe?: (item: SellableItem) => string;
}) {
  const { hasPermission } = useAuth();
  const [newName, setNewName] = useState<string | null>(null);
  const known = value && !items.some((i) => i.key === value.key) ? [value, ...items] : items;

  return (
    <>
      <Select
        searchable
        label={label}
        aria-label={ariaLabel}
        required={required}
        value={value?.key ?? ''}
        onChange={(e) => onChange(known.find((i) => i.key === e.target.value) ?? null)}
        addNewLabel="New product"
        onAddNew={hasPermission('products:create') ? setNewName : undefined}
      >
        <option value="">{placeholder}</option>
        {known.map((item) => (
          <option key={item.key} value={item.key}>
            {describe(item)}
          </option>
        ))}
      </Select>
      <QuickAddProductModal
        open={newName !== null}
        onClose={() => setNewName(null)}
        initialName={newName ?? ''}
        onCreated={(product) => onChange(toSellableItems(product)[0])}
      />
    </>
  );
}
