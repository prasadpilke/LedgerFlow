import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Select } from '../../components/ui/Select';
import { AuthLayout } from '../../layouts/AuthLayout';
import { queryKeys } from '../../lib/queryKeys';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage, setApiOrganizationId } from '../../services/apiClient';
import { BUSINESS_TYPES } from '../../utils/businessTypes';

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
/** Name the server gives an account created by its first OTP sign-in. */
const PLACEHOLDER_NAME = 'New User';

const schema = z.object({
  businessName: z.string().trim().min(2, 'Enter your business name'),
  businessType: z.string().min(2),
  gstin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(GSTIN_REGEX, 'Enter a valid 15-character GSTIN')
    .or(z.literal('')),
  ownerFullName: z.string().trim(),
});

type SetupForm = z.infer<typeof schema>;

export function OnboardingPage() {
  const { data, activeOrg, refreshSession, logout } = useAuth();
  const { showToast } = useToast();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const isAdditional = Boolean(data?.memberships.length);
  const [sharedIds, setSharedIds] = useState<string[]>([]);

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<SetupForm>({
    resolver: zodResolver(schema),
    defaultValues: {
      businessName: '',
      businessType: 'retail',
      gstin: '',
      ownerFullName: data?.user.fullName === PLACEHOLDER_NAME ? '' : (data?.user.fullName ?? ''),
    },
  });

  const ownerPoolQ = useQuery({
    queryKey: queryKeys.warehouses.pool(activeOrg?.organizationId),
    queryFn: () =>
      apiClient.get<{ inventories: Array<{ id: string; name: string; ownerBusinessName: string }> }>(
        '/warehouses/owner-pool',
      ),
    enabled: Boolean(activeOrg?.isOwner),
  });
  const ownerInventories = ownerPoolQ.data?.inventories ?? [];

  const onSubmit = async (values: SetupForm) => {
    try {
      const created = await apiClient.post<{ organization: { id: string } }>('/auth/onboarding/complete', {
        ...values,
        ...(sharedIds.length > 0 ? { sharedInventoryIds: sharedIds } : {}),
      });
      // The new business becomes the active one: nothing cached for the previous one may remain
      qc.clear();
      setApiOrganizationId(created.organization.id);
      await refreshSession();
      showToast('success', 'Your business is ready');
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError('root', {
        message: apiErrorMessage(err) ?? 'We could not create the business. Please try again.',
      });
    }
  };

  return (
    <AuthLayout
      title={isAdditional ? 'Add another business' : 'Set up your business'}
      subtitle="Only the name is needed now. You can add the rest later."
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {errors.root?.message && (
          <div
            role="alert"
            className="p-3 rounded-md bg-status-errorBg border border-status-errorBorder text-sm text-status-errorText"
          >
            {errors.root.message}
          </div>
        )}
        <Input
          label="Business name"
          required
          autoFocus
          placeholder="Rao Hardware"
          error={errors.businessName?.message}
          {...register('businessName')}
        />
        <Select label="What kind of business is it?" required {...register('businessType')}>
          {BUSINESS_TYPES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </Select>
        <Input
          label="GSTIN (if you have one)"
          placeholder="29ABCDE1234F1Z5"
          maxLength={15}
          className="uppercase placeholder:normal-case"
          description="Turns on GST and fills in your state"
          error={errors.gstin?.message}
          {...register('gstin')}
        />
        {!isAdditional && (
          <Input label="Your name (optional)" autoComplete="name" {...register('ownerFullName')} />
        )}

        {ownerInventories.length > 0 && (
          <fieldset>
            <legend className="text-sm font-medium text-ink mb-1.5">Share a warehouse you already have (optional)</legend>
            <div className="divide-y divide-line border border-line rounded-md">
              {ownerInventories.map((inv) => (
                <label key={inv.id} className="flex items-center gap-2.5 px-3 py-2.5 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sharedIds.includes(inv.id)}
                    onChange={() =>
                      setSharedIds((prev) =>
                        prev.includes(inv.id) ? prev.filter((x) => x !== inv.id) : [...prev, inv.id],
                      )
                    }
                    className="h-4 w-4"
                  />
                  <span className="font-medium text-ink">{inv.name}</span>
                  <span className="ml-auto text-xs text-ink-secondary">{inv.ownerBusinessName}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        <Button type="submit" className="w-full h-11" isLoading={isSubmitting}>
          Create business
        </Button>
        {isAdditional ? (
          <Link to="/dashboard" className="block text-center text-sm font-semibold text-brand hover:underline">
            Go back
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => void logout().finally(() => navigate('/login'))}
            className="block mx-auto text-sm font-semibold text-brand hover:underline"
          >
            Use a different number
          </button>
        )}
      </form>
    </AuthLayout>
  );
}
