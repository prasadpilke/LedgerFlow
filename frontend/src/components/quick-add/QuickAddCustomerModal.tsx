import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { IMAGE_ACCEPT, uploadBusinessImage } from '../../hooks/useBusinessImages';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';
import type { Customer } from '../../types/api';
import { resolveImageUrl } from '../../utils/imageUrl';
import { invalidateEntityQueries } from '../../utils/queryInvalidation';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { DrawerFooter, SlideOverDrawer } from '../ui/SlideOverDrawer';
import { Select } from '../ui/Select';
import { Textarea } from '../ui/Textarea';

export const customerFormSchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  customerType: z.enum(['retail', 'wholesale', 'business', 'walk_in']).default('retail'),
  phone: z.string().trim().optional(),
  email: z.string().trim().email('Invalid email').optional().or(z.literal('')),
  billingAddress: z.string().trim().optional(),
  shippingAddress: z.string().trim().optional(),
  gstin: z.string().trim().toUpperCase().optional(),
  state: z.string().trim().optional(),
  pinCode: z.string().trim().optional(),
  creditLimit: z.coerce.number().min(0).default(0),
  notes: z.string().trim().optional(),
});

export type CustomerFormValues = z.infer<typeof customerFormSchema>;

/**
 * `customer`: the full form of the Customers page. `pos`: the three fields asked at the counter.
 * `company`: the buyer of an invoice, with a logo.
 */
export type CustomerFormVariant = 'customer' | 'pos' | 'company';

const NOUN: Record<CustomerFormVariant, string> = {
  customer: 'Customer',
  pos: 'Buyer',
  company: 'Company',
};

interface QuickAddCustomerModalProps {
  open: boolean;
  onClose: () => void;
  variant?: CustomerFormVariant;
  initialName?: string;
  editing?: Customer | null;
  onCreated?: (customer: Customer) => void;
}

export function QuickAddCustomerModal({
  open,
  onClose,
  variant = 'customer',
  initialName = '',
  editing = null,
  onCreated,
}: QuickAddCustomerModalProps) {
  const { activeOrg } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const noun = NOUN[variant];
  const [logoUrl, setLogoUrl] = useState<string | null>(null);

  const form = useForm<CustomerFormValues>({
    resolver: zodResolver(customerFormSchema),
    defaultValues: { customerType: 'retail', creditLimit: 0 },
  });

  useEffect(() => {
    if (!open) return;
    setLogoUrl(editing?.logoUrl ?? null);
    if (editing) {
      form.reset({
        name: editing.name,
        customerType: (editing.customerType as CustomerFormValues['customerType']) || 'retail',
        phone: editing.phone || '',
        email: editing.email || '',
        billingAddress: editing.billingAddress || '',
        shippingAddress: editing.shippingAddress || '',
        gstin: editing.gstin || '',
        state: editing.state || '',
        pinCode: editing.pinCode || '',
        creditLimit: Number(editing.creditLimit ?? 0),
        notes: editing.notes || '',
      });
    } else {
      form.reset({
        name: initialName,
        customerType: variant === 'company' ? 'business' : 'retail',
        phone: '',
        email: '',
        billingAddress: '',
        shippingAddress: '',
        gstin: '',
        state: activeOrg?.state || '',
        pinCode: '',
        creditLimit: 0,
        notes: '',
      });
    }
  }, [open, editing, initialName, variant, activeOrg?.state, form]);

  const saveMutation = useMutation({
    mutationFn: (vals: CustomerFormValues) => {
      const payload = { ...vals, logoUrl };
      return editing
        ? apiClient.put<Customer>(`/customers/${editing.id}`, payload)
        : apiClient.post<Customer>('/customers', payload);
    },
    onSuccess: (saved) => {
      invalidateEntityQueries(qc, 'customers');
      showToast('success', editing ? `${noun} updated` : `${noun} created`);
      onCreated?.(saved);
      onClose();
    },
    onError: (err) => {
      showToast('error', `Failed to save ${noun.toLowerCase()}`, apiErrorMessage(err));
    },
  });

  const logoMutation = useMutation({
    mutationFn: (file: File) => uploadBusinessImage('company_logo', file, file.name),
    onSuccess: (image) => setLogoUrl(image.url),
    onError: (err) => showToast('error', 'Logo upload failed', apiErrorMessage(err)),
  });

  const nameField = (
    <Input
      label={variant === 'pos' ? 'Name' : `${noun} Name`}
      required
      error={form.formState.errors.name?.message}
      {...form.register('name')}
    />
  );
  const mobileField = <Input label="Mobile No." type="tel" {...form.register('phone')} />;
  const emailField = (
    <Input
      label="Email"
      type="email"
      error={form.formState.errors.email?.message}
      {...form.register('email')}
    />
  );
  const gstinField = (
    <Input label="GSTIN (Optional)" placeholder="29ABCDE1234F1Z5" maxLength={15} {...form.register('gstin')} />
  );
  const logoField = (
    <div>
      <span className="block text-[13px] font-medium text-ink mb-1.5">Company Logo</span>
      <div className="flex items-center gap-3">
        <div className="h-16 w-16 shrink-0 flex items-center justify-center rounded-md border border-line bg-white p-1">
          {logoUrl ? (
            <img
              src={resolveImageUrl(logoUrl)}
              alt="Company logo preview"
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <span className="text-[11px] text-slate-500">No logo</span>
          )}
        </div>
        <div className="space-y-1">
          <input
            type="file"
            accept={IMAGE_ACCEPT}
            aria-label="Upload company logo"
            className="text-xs text-ink max-w-full"
            disabled={logoMutation.isPending}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) logoMutation.mutate(file);
            }}
          />
          <p className="text-[11px] text-ink-secondary">PNG, JPG or WebP, up to 1 MB</p>
          {logoUrl && (
            <button
              type="button"
              onClick={() => setLogoUrl(null)}
              className="text-xs text-status-errorText hover:underline"
            >
              Remove logo
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <SlideOverDrawer
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${noun}` : `Add New ${noun}`}
      maxWidth={variant === 'pos' ? 'max-w-md' : 'max-w-2xl'}
    >
      <form
        onSubmit={(e) => {
          e.stopPropagation();
          void form.handleSubmit((vals) => saveMutation.mutate(vals))(e);
        }}
        className="space-y-4"
        noValidate
      >
        {variant === 'pos' && (
          <>
            {nameField}
            {mobileField}
            {emailField}
          </>
        )}
        {variant === 'company' && (
          <>
            {logoField}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {nameField}
              {gstinField}
              {mobileField}
              {emailField}
              <Input label="State" {...form.register('state')} />
              <Input label="Pincode" inputMode="numeric" maxLength={6} {...form.register('pinCode')} />
            </div>
            <Textarea label="Address" {...form.register('billingAddress')} />
          </>
        )}
        {variant === 'customer' && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {nameField}
              <Select label="Customer Type" {...form.register('customerType')}>
                <option value="retail">Retail</option>
                <option value="wholesale">Wholesale</option>
                <option value="business">Business (B2B)</option>
                <option value="walk_in">Walk-in</option>
              </Select>
              {mobileField}
              {emailField}
              {gstinField}
              <Input label="State" {...form.register('state')} />
              <Input label="PIN Code" inputMode="numeric" maxLength={6} {...form.register('pinCode')} />
              <Input label="Credit Limit" type="number" min="0" step="0.01" {...form.register('creditLimit')} />
            </div>
            {logoField}
            <Textarea label="Billing Address" {...form.register('billingAddress')} />
            <Textarea label="Shipping Address" {...form.register('shippingAddress')} />
            <Textarea label="Notes" {...form.register('notes')} />
          </>
        )}
        <DrawerFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" isLoading={saveMutation.isPending} disabled={logoMutation.isPending}>
            {editing ? 'Save Changes' : `Create ${noun}`}
          </Button>
        </DrawerFooter>
      </form>
    </SlideOverDrawer>
  );
}
