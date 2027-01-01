import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthLayout } from '../../layouts/AuthLayout';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient } from '../../services/apiClient';
import { MobileOtpForm } from './MobileOtpForm';

/** Login with a mobile number, for owners and staff. */
export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { refreshSession } = useAuth();
  const { showToast } = useToast();
  const fromPath = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;

  const handleVerify = async (mobileNumber: string, otp: string) => {
    const res = await apiClient.post<{ requiresOnboarding: boolean }>('/auth/verify-otp', { mobileNumber, otp });
    await refreshSession();
    showToast('success', 'You are logged in');
    const target = fromPath && !fromPath.startsWith('/admin') ? fromPath : '/dashboard';
    navigate(res.requiresOnboarding ? '/onboarding' : target, { replace: true });
  };

  return (
    <AuthLayout
      title="Log in or start free"
      subtitle="Owners and staff use the same page. There is no password."
    >
      <MobileOtpForm onVerify={handleVerify} />
      <p className="text-sm text-ink-secondary mt-6 pt-4 border-t border-line">
        Your account has an email and password?{' '}
        <Link to="/login/email" className="font-semibold text-brand hover:underline">
          Log in with email
        </Link>
      </p>
    </AuthLayout>
  );
}
