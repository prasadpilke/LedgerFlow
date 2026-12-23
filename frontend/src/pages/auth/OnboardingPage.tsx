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
import { apiClient, apiErrorMessage } from '../../services/apiClient';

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
      await apiClient.post('/auth/onboarding/complete', {
        ...values,
        ...(sharedIds.length > 0 ? { sharedInventoryIds: sharedIds } : {}),
      });
      // The new business becomes the active one: nothing cached for the previous one may remain
      qc.clear();
      await refreshSession();
      showToast('success', 'Your business is ready');
      navigate('/dashboard', { replace: true });
    } catch (err) {
      setError('root', {
        message: apiErrorMessage(err) ?? 'Unable to create the business. Please try again.',
      });
    }
  };

  return (
    <AuthLayout
      title={isAdditional ? 'Add another business' : 'Set up your business'}
      subtitle="One quick step. Address, logo and invoice settings can be added later."
    >
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {errors.root?.message && (
          <div
            role="alert"
            className="p-3 rounded-md bg-status-errorBg border border-status-errorBorder text-xs text-status-errorText"
          >
            {errors.root.message}
          </div>
        )}
        <Input
          label="Business Name"
          required
          autoFocus
          placeholder="Sharma Trading Co."
          error={errors.businessName?.message}
          {...register('businessName')}
        />
        <Select label="Business Type" required {...register('businessType')}>
          <option value="retail">Retail Store</option>
          <option value="wholesale">Wholesale / Distribution</option>
          <option value="manufacturing">Manufacturing</option>
          <option value="services">Services</option>
          <option value="general_trade">General Trade</option>
        </Select>
        <Input
          label="GSTIN (Optional)"
          placeholder="29ABCDE1234F1Z5"
          maxLength={15}
          className="uppercase placeholder:normal-case"
          description="Turns on GST billing and sets your state automatically"
          error={errors.gstin?.message}
          {...register('gstin')}
        />
        {!isAdditional && (
          <Input label="Your Name (Optional)" autoComplete="name" {...register('ownerFullName')} />
        )}

        {ownerInventories.length > 0 && (
          <fieldset>
            <legend className="text-[13px] font-medium text-ink mb-1.5">Share existing warehouses (Optional)</legend>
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
          Create Business
        </Button>
        {isAdditional ? (
          <Link to="/dashboard" className="block text-center text-xs font-medium text-ink-secondary hover:text-ink">
            Back to workspace
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => void logout().finally(() => navigate('/login'))}
            className="block mx-auto text-xs font-medium text-ink-secondary hover:text-ink"
          >
            Use a different number
          </button>
        )}
      </form>
    </AuthLayout>
  );
}
