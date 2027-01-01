import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router-dom';
import { z } from 'zod';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { AuthLayout } from '../../layouts/AuthLayout';
import { apiClient, apiErrorMessage } from '../../services/apiClient';

const schema = z.object({
  email: z.string().trim().email('Enter a valid email address'),
});

/** Asks for a link to set a new password. */
export function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<{ email: string }>({ resolver: zodResolver(schema) });

  const onSubmit = async (values: { email: string }) => {
    try {
      await apiClient.post('/auth/forgot-password', values);
      setSent(true);
    } catch (err) {
      setError('root', {
        message: apiErrorMessage(err) ?? 'Unable to send reset link',
      });
    }
  };

  return (
    <AuthLayout title="Reset your password" subtitle="We will send a link to your email">
      {sent ? (
        <div className="space-y-4">
          <div className="p-3.5 rounded-md bg-status-successBg border border-status-successBorder text-sm text-status-successText">
            If there is an account with that email, the link is on its way.
          </div>
          <Link to="/login/email" className="block text-center text-sm font-medium text-brand hover:underline">
            Back to login
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
          {errors.root?.message && (
            <div className="p-3 rounded-md bg-status-errorBg border border-status-errorBorder text-sm text-status-errorText">
              {errors.root.message}
            </div>
          )}
          <Input
            label="Email"
            type="email"
            required
            placeholder="owner@yourbusiness.in"
            error={errors.email?.message}
            {...register('email')}
          />
          <Button type="submit" className="w-full" isLoading={isSubmitting}>
            Send link
          </Button>
          <p className="text-center text-sm">
            <Link to="/login/email" className="font-medium text-brand hover:underline">
              Back to login
            </Link>
          </p>
        </form>
      )}
    </AuthLayout>
  );
}
