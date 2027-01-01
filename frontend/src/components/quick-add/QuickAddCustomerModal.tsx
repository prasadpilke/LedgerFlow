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
import { codeLabel } from '../../utils/format';
import { resolveImageUrl } from '../../utils/imageUrl';
import { invalidateEntityQueries } from '../../utils/queryInvalidation';
import { gstinField, TaxPlaceFields } from '../TaxPlaceFields';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { MoreFields } from '../ui/MoreFields';
import { Slip, SlipFooter } from '../ui/Slip';
import { Select } from '../ui/Select';
import { Textarea } from '../ui/Textarea';

export const customerFormSchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  customerType: z.enum(['retail', 'wholesale', 'business', 'walk_in']).default('retail'),
  phone: z.string().trim().optional(),
  email: z.string().trim().email('Check this email address').optional().or(z.literal('')),
  billingAddress: z.string().trim().optional(),
  shippingAddress: z.string().trim().optional(),
  gstin: gstinField,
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
  customer: 'customer',
  pos: 'buyer',
  company: 'company',
};

interface QuickAddCustomerModalProps {
  open: boolean;
  onClose: () => void;
  variant?: CustomerFormVariant;
  initialName?: string;
  editing?: Customer | null;
  onCreated?: (customer: Customer) => void;
}

/** Adds or edits a customer. The counter sale shows a shorter version. */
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
      showToast('success', `${codeLabel(noun)} saved`);
      onCreated?.(saved);
      onClose();
    },
    onError: (err) => {
      showToast('error', `The ${noun} was not saved`, apiErrorMessage(err));
    },
  });

  const logoMutation = useMutation({
    mutationFn: (file: File) => uploadBusinessImage('company_logo', file, file.name),
    onSuccess: (image) => setLogoUrl(image.url),
    onError: (err) => showToast('error', 'The logo was not uploaded', apiErrorMessage(err)),
  });

  const { errors } = form.formState;
  const [name, phone, gstin, state] = form.watch(['name', 'phone', 'gstin', 'state']);

  const nameField = (
    <Input
      label={variant === 'pos' ? 'Name' : `${codeLabel(noun)} name`}
      required
      error={errors.name?.message}
      {...form.register('name')}
    />
  );
  const mobileField = <Input label="Mobile no." type="tel" {...form.register('phone')} />;
  const emailField = (
    <Input
      label="Email"
      type="email"
      error={errors.email?.message}
      {...form.register('email')}
    />
  );
  const logoField = (
    <div>
      <span className="block text-sm font-medium text-ink mb-1">Logo</span>
      <div className="flex items-center gap-3">
        <div className="h-16 w-16 shrink-0 flex items-center justify-center rounded-md border border-line bg-white p-1">
          {logoUrl ? (
            <img
              src={resolveImageUrl(logoUrl)}
              alt="Logo preview"
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <span className="text-xs text-[#465564]">No logo</span>
          )}
        </div>
        <div className="space-y-1">
          <input
            type="file"
            accept={IMAGE_ACCEPT}
            aria-label="Choose a logo"
            className="text-sm text-ink max-w-full"
            disabled={logoMutation.isPending}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) logoMutation.mutate(file);
            }}
          />
          <p className="text-xs text-ink-secondary">PNG, JPG or WebP, up to 1 MB</p>
          {logoUrl && (
            <button
              type="button"
              onClick={() => setLogoUrl(null)}
              className="text-sm text-status-errorText hover:underline"
            >
              Remove logo
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <Slip
      open={open}
      onClose={onClose}
      title={editing ? `Edit ${noun}` : `New ${noun}`}
      hint="Only the name is needed. The rest can wait."
      width={variant === 'pos' ? 'normal' : 'wide'}
      facts={[
        { label: 'Name', value: name },
        { label: 'Mobile no.', value: phone },
        ...(variant === 'pos'
          ? []
          : [
              { label: 'GSTIN', value: gstin?.toUpperCase() },
              { label: 'State', value: state },
            ]),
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
              {mobileField}
              <TaxPlaceFields form={form} />
              {emailField}
              <Input label="PIN code" inputMode="numeric" maxLength={6} {...form.register('pinCode')} />
            </div>
            <Textarea label="Address" {...form.register('billingAddress')} />
          </>
        )}
        {variant === 'customer' && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {nameField}
              {mobileField}
              <TaxPlaceFields form={form} />
            </div>
            <Textarea label="Billing address" {...form.register('billingAddress')} />
            <MoreFields startOpen={Boolean(editing)} hasError={Boolean(errors.email || errors.creditLimit)}>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Select label="Kind of customer" searchable={false} {...form.register('customerType')}>
                  <option value="retail">Retail</option>
                  <option value="wholesale">Wholesale</option>
                  <option value="business">Business</option>
                  <option value="walk_in">Walk-in</option>
                </Select>
                {emailField}
                <Input label="PIN code" inputMode="numeric" maxLength={6} {...form.register('pinCode')} />
                <Input
                  label="Credit limit"
                  description="0 means no limit"
                  type="number"
                  min="0"
                  step="0.01"
                  error={errors.creditLimit?.message}
                  {...form.register('creditLimit')}
                />
              </div>
              <Textarea label="Delivery address, if different" {...form.register('shippingAddress')} />
              {logoField}
              <Textarea label="Notes" {...form.register('notes')} />
            </MoreFields>
          </>
        )}
        <SlipFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" isLoading={saveMutation.isPending} disabled={logoMutation.isPending}>
            {`Save ${noun}`}
          </Button>
        </SlipFooter>
      </form>
    </Slip>
  );
}
