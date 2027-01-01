import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { AuthLayout } from '../../layouts/AuthLayout';
import { useToast } from '../../providers/ToastProvider';
import { apiClient, apiErrorMessage } from '../../services/apiClient';

const schema = z
  .object({
    newPassword: z.string().min(8, 'Password must be at least 8 characters'),
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    path: ['confirmPassword'],
    message: 'The two passwords are different',
  });

/** Sets a new password from the link in the email. */
export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { showToast } = useToast();

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema) });

  const onSubmit = async (values: z.infer<typeof schema>) => {
    try {
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const accessToken = params.get('access_token') || hashParams.get('access_token') || undefined;
      await apiClient.post('/auth/reset-password', {
        accessToken,
        newPassword: values.newPassword,
      });
      showToast('success', 'Password saved', 'Log in with your new password.');
      navigate('/login/email');
    } catch (err) {
      setError('root', {
        message: apiErrorMessage(err) ?? 'Unable to reset password',
      });
    }
  };

  return (
    <AuthLayout title="Set a new password" subtitle="Use at least 8 characters">
      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
        {errors.root?.message && (
          <div className="p-3 rounded-md bg-status-errorBg border border-status-errorBorder text-sm text-status-errorText">
            {errors.root.message}
          </div>
        )}
        <Input
          label="New password"
          type="password"
          required
          error={errors.newPassword?.message}
          {...register('newPassword')}
        />
        <Input
          label="Type it again"
          type="password"
          required
          error={errors.confirmPassword?.message}
          {...register('confirmPassword')}
        />
        <Button type="submit" className="w-full" isLoading={isSubmitting}>
          Save password
        </Button>
        <p className="text-center text-sm">
          <Link to="/login/email" className="font-medium text-brand hover:underline">
            Back to login
          </Link>
        </p>
      </form>
    </AuthLayout>
  );
}
