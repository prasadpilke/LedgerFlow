import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router-dom';
import { z } from 'zod';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { AuthLayout } from '../../layouts/AuthLayout';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, ApiClientError } from '../../services/apiClient';

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, 'Enter your email address or Employee ID')
    .refine(
      (val) =>
        val.includes('@')
          ? z.string().email().safeParse(val).success
          : /^[A-Za-z0-9_-]{2,40}$/.test(val),
      'Enter a valid email address or Employee ID (e.g. EMP-0002)',
    ),
  organizationName: z.string().trim().optional(),
  password: z.string().min(1, 'Password is required'),
});

type LoginForm = z.infer<typeof loginSchema>;

/** Login with email and password, for accounts that have a password. The Super Admin has AdminLoginPage. */
export function EmailLoginPage() {
  const navigate = useNavigate();
  const { refreshSession } = useAuth();
  const { showToast } = useToast();

  const {
    register,
    handleSubmit,
    watch,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginForm>({
    resolver: zodResolver(loginSchema),
  });

  const identifierValue = watch('email') ?? '';
  const isEmployeeIdMode = identifierValue.trim().length > 0 && !identifierValue.includes('@');

  const onSubmit = async (values: LoginForm) => {
    try {
      const res = await apiClient.post<{
        role?: 'USER' | 'SUPER_ADMIN';
        user?: { role?: 'USER' | 'SUPER_ADMIN'; mobileNumber?: string | null };
        requiresOnboarding: boolean;
      }>('/auth/login', {
        email: values.email.trim(),
        organizationName: values.organizationName?.trim() || undefined,
        password: values.password,
      });
      await refreshSession();
      showToast('success', 'You are logged in');
      const role = res.role || res.user?.role;
      if (role === 'SUPER_ADMIN') {
        navigate('/admin', { replace: true });
        return;
      }
      // Accounts from before mobile sign-in are offered to link a number (they can skip it)
      navigate(res.requiresOnboarding ? '/onboarding' : res.user?.mobileNumber ? '/dashboard' : '/link-mobile', {
        replace: true,
      });
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.isNetworkError) {
          setError('root', {
            message: 'We cannot reach LedgerFlow. Check your internet connection and try again.',
          });
        } else if (err.status === 503) {
          setError('root', {
            message: err.message || 'LedgerFlow is not answering right now. Try again in a minute.',
          });
        } else {
          setError('root', { message: err.message });
        }
      } else {
        setError('root', { message: 'We could not log you in. Please try again.' });
      }
    }
  };

  return (
    <AuthLayout title="Log in with email" subtitle="For older accounts that have a password">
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
          label="Email or employee ID"
          type="text"
          required
          autoComplete="username"
          disabled={isSubmitting}
          error={errors.email?.message}
          {...register('email')}
        />

        {isEmployeeIdMode && (
          <Input
            label="Business name (optional)"
            type="text"
            autoComplete="organization"
            disabled={isSubmitting}
            description="Only if another business uses the same employee ID"
            error={errors.organizationName?.message}
            {...register('organizationName')}
          />
        )}

        <Input
          label="Password"
          type="password"
          required
          autoComplete="current-password"
          disabled={isSubmitting}
          error={errors.password?.message}
          {...register('password')}
        />

        <div className="flex items-center justify-end">
          <Link to="/forgot-password" className="text-sm font-semibold text-brand hover:underline">
            Forgot password?
          </Link>
        </div>

        <Button type="submit" className="w-full" isLoading={isSubmitting}>
          Log in
        </Button>

        <p className="text-center text-sm pt-2">
          <Link to="/login" className="font-semibold text-brand hover:underline">
            Use mobile number and OTP
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
