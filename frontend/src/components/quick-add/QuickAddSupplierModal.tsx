import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Supplier } from '../../types/api';
import { invalidateEntityQueries } from '../../utils/queryInvalidation';
import { gstinField, TaxPlaceFields } from '../TaxPlaceFields';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { MoreFields } from '../ui/MoreFields';
import { Slip, SlipFooter } from '../ui/Slip';
import { Textarea } from '../ui/Textarea';

export const supplierFormSchema = z.object({
  name: z.string().trim().min(1, 'Supplier name is required'),
  contactPerson: z.string().trim().optional(),
  phone: z.string().trim().optional(),
  email: z.string().trim().email('Check this email address').optional().or(z.literal('')),
  address: z.string().trim().optional(),
  gstin: gstinField,
  state: z.string().trim().optional(),
  pinCode: z.string().trim().optional(),
  openingBalance: z.coerce.number().min(0).default(0),
  creditLimit: z.coerce.number().min(0).default(0),
  paymentTerms: z.string().trim().optional(),
  notes: z.string().trim().optional(),
});

export type SupplierFormValues = z.infer<typeof supplierFormSchema>;

interface QuickAddSupplierModalProps {
  open: boolean;
  onClose: () => void;
  initialName?: string;
  editing?: Supplier | null;
  onCreated?: (supplier: Supplier) => void;
}

/** Adds or edits a supplier. */
export function QuickAddSupplierModal({
  open,
  onClose,
  initialName = '',
  editing = null,
  onCreated,
}: QuickAddSupplierModalProps) {
  const { activeOrg } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();

  const form = useForm<SupplierFormValues>({
    resolver: zodResolver(supplierFormSchema),
    defaultValues: { openingBalance: 0, creditLimit: 0, paymentTerms: 'Due on Receipt' },
  });

  useEffect(() => {
    if (!open) return;
    if (editing) {
      form.reset({
        name: editing.name,
        contactPerson: editing.contactPerson || '',
        phone: editing.phone || '',
        email: editing.email || '',
        address: editing.address || '',
        gstin: editing.gstin || '',
        state: editing.state || '',
        pinCode: editing.pinCode || '',
        openingBalance: Number(editing.openingBalance),
        creditLimit: Number(editing.creditLimit ?? 0),
        paymentTerms: editing.paymentTerms || 'Due on Receipt',
        notes: editing.notes || '',
      });
    } else {
      form.reset({
        name: initialName,
        contactPerson: '',
        phone: '',
        email: '',
        address: '',
        gstin: '',
        state: activeOrg?.state || '',
        pinCode: '',
        openingBalance: 0,
        creditLimit: 0,
        paymentTerms: 'Due on Receipt',
        notes: '',
      });
    }
  }, [open, editing, initialName, activeOrg?.state, form]);

  const saveMutation = useMutation({
    mutationFn: (vals: SupplierFormValues) =>
      editing
        ? apiClient.put<Supplier>(`/suppliers/${editing.id}`, vals)
        : apiClient.post<Supplier>('/suppliers', vals),
    onSuccess: (saved) => {
      invalidateEntityQueries(qc, 'suppliers');
      showToast('success', 'Supplier saved');
      onCreated?.(saved);
      onClose();
    },
    onError: (err) => {
      showToast('error', 'The supplier was not saved', apiErrorMessage(err));
    },
  });

  const { errors } = form.formState;
  const [name, phone, gstin, state] = form.watch(['name', 'phone', 'gstin', 'state']);

  return (
    <Slip
      open={open}
      onClose={onClose}
      title={editing ? 'Edit supplier' : 'New supplier'}
      hint="Only the name is needed. The rest can wait."
      width="wide"
      facts={[
        { label: 'Name', value: name },
        { label: 'Phone', value: phone },
        { label: 'GSTIN', value: gstin?.toUpperCase() },
        { label: 'State', value: state },
      ]}
    >
      <form
        onSubmit={(e) => {
          e.stopPropagation();
          void form.handleSubmit((vals) => saveMutation.mutate(vals))(e);
        }}
        className="space-y-4"
        noValidate
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Input label="Supplier name" required error={errors.name?.message} {...form.register('name')} />
          <Input label="Phone" type="tel" {...form.register('phone')} />
          <TaxPlaceFields form={form} />
        </div>
        <Textarea label="Address" {...form.register('address')} />
        <MoreFields
          startOpen={Boolean(editing)}
          hasError={Boolean(errors.email || errors.openingBalance || errors.creditLimit)}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Whom to ask for" {...form.register('contactPerson')} />
            <Input label="Email" type="email" error={errors.email?.message} {...form.register('email')} />
            <Input label="PIN code" inputMode="numeric" maxLength={6} {...form.register('pinCode')} />
            <Input label="Payment terms" placeholder="Due in 30 days" {...form.register('paymentTerms')} />
            <Input
              label="You already owe them"
              type="number"
              step="0.01"
              error={errors.openingBalance?.message}
              {...form.register('openingBalance')}
            />
            <Input
              label="Credit limit they give you"
              description="0 means no limit"
              type="number"
              step="0.01"
              error={errors.creditLimit?.message}
              {...form.register('creditLimit')}
            />
          </div>
          <Textarea label="Notes" {...form.register('notes')} />
        </MoreFields>
        <SlipFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" isLoading={saveMutation.isPending}>
            Save supplier
          </Button>
        </SlipFooter>
      </form>
    </Slip>
  );
}
