import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Warehouse } from '../../types/api';
import { invalidateEntityQueries } from '../../utils/queryInvalidation';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { Textarea } from '../ui/Textarea';

interface QuickAddWarehouseModalProps {
  open: boolean;
  onClose: () => void;
  initialName?: string;
  onCreated?: (warehouse: Warehouse) => void;
}

function suggestWarehouseCode(name: string): string {
  const cleaned = name
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s-]/g, '')
    .replace(/\s+/g, '-');
  return cleaned.slice(0, 12);
}

/** Adds a warehouse. */
export function QuickAddWarehouseModal({
  open,
  onClose,
  initialName = '',
  onCreated,
}: QuickAddWarehouseModalProps) {
  const qc = useQueryClient();
  const { showToast } = useToast();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [codeEdited, setCodeEdited] = useState(false);
  const [address, setAddress] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [isDefault, setIsDefault] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(initialName);
    setCode(initialName ? suggestWarehouseCode(initialName) : '');
    setCodeEdited(false);
    setAddress('');
    setContactPerson('');
    setPhone('');
    setIsDefault(false);
  }, [open, initialName]);

  const saveMutation = useMutation({
    mutationFn: () =>
      apiClient.post<Warehouse>('/warehouses', {
        name: name.trim(),
        code: code.trim().toUpperCase(),
        address: address.trim() || null,
        contactPerson: contactPerson.trim() || null,
        phone: phone.trim() || null,
        isDefault,
      }),
    onSuccess: (created) => {
      invalidateEntityQueries(qc, 'warehouses');
      showToast('success', 'Warehouse saved');
      onCreated?.(created);
      onClose();
    },
    onError: (err) => {
      showToast('error', 'The warehouse was not saved', apiErrorMessage(err));
    },
  });

  return (
    <Modal open={open} onClose={onClose} title="New warehouse" maxWidth="max-w-lg">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!name.trim() || !code.trim()) return;
          saveMutation.mutate();
        }}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Warehouse name"
            required
            placeholder="City godown"
            value={name}
            onChange={(e) => {
              const v = e.target.value;
              setName(v);
              if (!codeEdited) {
                setCode(suggestWarehouseCode(v));
              }
            }}
            autoFocus
          />
          <Input
            label="Short code"
            required
            placeholder="CITY"
            value={code}
            onChange={(e) => {
              setCodeEdited(true);
              setCode(e.target.value.toUpperCase());
            }}
          />
          <Input
            label="Who runs it"
            value={contactPerson}
            onChange={(e) => setContactPerson(e.target.value)}
          />
          <Input
            label="Their phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </div>
        <Textarea
          label="Address"
          rows={2}
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <label className="flex items-center gap-2 text-sm text-ink cursor-pointer">
          <input
            type="checkbox"
            checked={isDefault}
            onChange={(e) => setIsDefault(e.target.checked)}
          />
          Use this one first for stock
        </label>
        <div className="flex justify-end gap-2 pt-3 border-t border-line">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            isLoading={saveMutation.isPending}
            disabled={!name.trim() || !code.trim()}
          >
            Save warehouse
          </Button>
        </div>
      </form>
    </Modal>
  );
}
