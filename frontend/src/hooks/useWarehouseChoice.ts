/** The warehouses a person can pick from, with the main one chosen first. */

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useAuth } from '../providers/AuthProvider';
import { apiClient } from '../services/apiClient';
import type { Warehouse } from '../types/api';
import { mergeCreated } from '../utils/queryInvalidation';

export function warehouseLabel(w: Warehouse): string {
  return `${w.name}${w.isShared ? ' (shared)' : ''}`;
}

/** The Main Warehouse of the business, or its first own warehouse. */
export function findMainWarehouse(warehouses: Warehouse[]): Warehouse | undefined {
  const own = warehouses.filter((w) => !w.isShared);
  return own.find((w) => w.isDefault) ?? own[0] ?? warehouses.find((w) => w.isDefault) ?? warehouses[0];
}

/**
 * Warehouses linked to the active business. The warehouse of this person is preselected, or else the
 * Main Warehouse. Selling needs at
 * least sell access to a shared warehouse; changing its stock needs full access.
 */
export function useWarehouseChoice(use: 'sell' | 'stock', enabled = true, initialId = '') {
  const { activeOrg } = useAuth();
  const [chosen, setWarehouseId] = useState(initialId);
  const [created, setCreated] = useState<Warehouse[]>([]);

  const warehousesQ = useQuery({
    queryKey: ['warehouses-choice', activeOrg?.organizationId],
    queryFn: () => apiClient.get<Warehouse[]>('/warehouses'),
    enabled,
  });

  const warehouses = mergeCreated(warehousesQ.data, created).filter(
    (w) => !w.isShared || (use === 'sell' ? w.accessMode !== 'read_only' : w.accessMode === 'read_write'),
  );
  const selected =
    warehouses.find((w) => w.id === chosen) ??
    warehouses.find((w) => w.id === activeOrg?.assignedWarehouseId) ??
    findMainWarehouse(warehouses);

  return {
    warehouses,
    selectedWarehouse: selected,
    warehouseId: selected?.id ?? '',
    setWarehouseId,
    /** Selects a warehouse that was just created from a form. */
    addWarehouse: (w: Warehouse) => {
      setCreated((prev) => [...prev, w]);
      setWarehouseId(w.id);
    },
  };
}
