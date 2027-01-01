import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { PageHeader, Sheet } from '../../components/ui/Card';
import { DataTable, RowActions, type ColumnDef } from '../../components/ui/DataTable';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { syncEntity } from '../../lib/syncCache';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Category, Unit } from '../../types/api';

/** Categories and units of products. */
export function CategoriesUnitsPage() {
  const { activeOrg, hasPermission } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const [catModal, setCatModal] = useState(false);
  const [editingCat, setEditingCat] = useState<Category | null>(null);
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [archivingCat, setArchivingCat] = useState<Category | null>(null);

  const [unitModal, setUnitModal] = useState(false);
  const [unitName, setUnitName] = useState('');
  const [unitShort, setUnitShort] = useState('');

  const categoriesQ = useQuery({
    queryKey: ['categories', activeOrg?.organizationId],
    queryFn: () => apiClient.get<Category[]>('/categories'),
  });

  const unitsQ = useQuery({
    queryKey: ['units', activeOrg?.organizationId],
    queryFn: () => apiClient.get<Unit[]>('/units'),
  });

  const saveCat = useMutation({
    mutationFn: () =>
      editingCat
        ? apiClient.put(`/categories/${editingCat.id}`, { name: catName, description: catDesc })
        : apiClient.post('/categories', { name: catName, description: catDesc }),
    onSuccess: () => {
      syncEntity(qc, 'categories', { businessId: activeOrg?.organizationId });
      showToast('success', 'Category saved');
      setCatModal(false);
    },
    onError: (err) => {
      showToast('error', 'The category was not saved', apiErrorMessage(err));
    },
  });

  const archiveCat = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/categories/${id}`),
    onSuccess: () => {
      syncEntity(qc, 'categories', { businessId: activeOrg?.organizationId });
      showToast('success', 'Category archived');
      setArchivingCat(null);
    },
    onError: (err) => {
      showToast('error', 'The category was not archived', apiErrorMessage(err));
    },
  });

  const saveUnit = useMutation({
    mutationFn: () => apiClient.post('/units', { name: unitName, shortName: unitShort }),
    onSuccess: () => {
      syncEntity(qc, 'units', { businessId: activeOrg?.organizationId });
      showToast('success', 'Unit saved');
      setUnitModal(false);
      setUnitName('');
      setUnitShort('');
    },
    onError: (err) => {
      showToast('error', 'The unit was not saved', apiErrorMessage(err));
    },
  });

  const openCategory = (c: Category | null) => {
    setEditingCat(c);
    setCatName(c?.name ?? '');
    setCatDesc(c?.description || '');
    setCatModal(true);
  };

  const categoryColumns: ColumnDef<Category>[] = [
    {
      key: 'name',
      header: 'Category',
      render: (c) => (
        <>
          <span className="font-semibold">{c.name}</span>
          {c.description && <span className="block whitespace-normal text-ink-secondary">{c.description}</span>}
        </>
      ),
    },
    {
      key: 'actions',
      header: '',
      align: 'right',
      render: (c) =>
        hasPermission('products:edit') && (
          <RowActions>
            <Button size="sm" variant="ghost" onClick={() => openCategory(c)}>
              Edit
            </Button>
            {hasPermission('products:delete') && (
              <Button size="sm" variant="ghost" onClick={() => setArchivingCat(c)}>
                Archive
              </Button>
            )}
          </RowActions>
        ),
    },
  ];

  const unitColumns: ColumnDef<Unit>[] = [
    { key: 'name', header: 'Unit', render: (u) => <span className="font-semibold">{u.name}</span> },
    { key: 'shortName', header: 'On bills', render: (u) => u.shortName },
    { key: 'isSystem', header: 'Added by', render: (u) => (u.isSystem ? 'LedgerFlow' : 'You') },
  ];

  return (
    <div>
      <PageHeader
        title="Categories and units"
        subtitle="Groups for your products, and the units you count them in."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        <Sheet
          title="Categories"
          action={
            hasPermission('products:create') && (
              <Button size="sm" variant="secondary" onClick={() => openCategory(null)}>
                New category
              </Button>
            )
          }
        >
          <DataTable
            bare
            columns={categoryColumns}
            data={categoriesQ.data ?? []}
            rowKey={(c) => c.id}
            isLoading={categoriesQ.isLoading}
            error={categoriesQ.isError ? apiErrorMessage(categoriesQ.error) : null}
            emptyTitle="No categories yet"
            emptyMessage="Use them to group products, such as Fasteners or Paints."
          />
        </Sheet>

        <Sheet
          title="Units"
          action={
            hasPermission('products:create') && (
              <Button size="sm" variant="secondary" onClick={() => setUnitModal(true)}>
                New unit
              </Button>
            )
          }
        >
          <DataTable
            bare
            columns={unitColumns}
            data={unitsQ.data ?? []}
            rowKey={(u) => u.id}
            isLoading={unitsQ.isLoading}
            error={unitsQ.isError ? apiErrorMessage(unitsQ.error) : null}
            emptyTitle="No units yet"
            emptyMessage="Add the ones you sell in, such as Piece or Kilogram."
          />
        </Sheet>
      </div>

      <Modal
        open={catModal}
        onClose={() => setCatModal(false)}
        title={editingCat ? 'Edit category' : 'New category'}
      >
        <div className="space-y-4">
          <Input
            label="Name"
            required
            value={catName}
            onChange={(e) => setCatName(e.target.value)}
          />
          <Input
            label="What goes in it (optional)"
            value={catDesc}
            onChange={(e) => setCatDesc(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCatModal(false)}>
              Cancel
            </Button>
            <Button onClick={() => saveCat.mutate()} isLoading={saveCat.isPending}>
              Save category
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={unitModal} onClose={() => setUnitModal(false)} title="New unit">
        <div className="space-y-4">
          <Input
            label="Name"
            required
            placeholder="Carton"
            value={unitName}
            onChange={(e) => setUnitName(e.target.value)}
          />
          <Input
            label="Short form on bills"
            required
            placeholder="CTN"
            value={unitShort}
            onChange={(e) => setUnitShort(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setUnitModal(false)}>
              Cancel
            </Button>
            <Button onClick={() => saveUnit.mutate()} isLoading={saveUnit.isPending}>
              Save unit
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(archivingCat)}
        onClose={() => setArchivingCat(null)}
        onConfirm={() => archivingCat && archiveCat.mutate(archivingCat.id)}
        title="Archive this category?"
        message={`${archivingCat?.name} will no longer be offered for new products. Products already in it keep it.`}
        confirmLabel="Archive"
        isLoading={archiveCat.isPending}
      />
    </div>
  );
}
