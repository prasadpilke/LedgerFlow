import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthLayout } from '../../layouts/AuthLayout';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient } from '../../services/apiClient';
import { MobileOtpForm } from './MobileOtpForm';

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { refreshSession } = useAuth();
  const { showToast } = useToast();
  const fromPath = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;

  const handleVerify = async (mobileNumber: string, otp: string) => {
    const res = await apiClient.post<{ requiresOnboarding: boolean }>('/auth/verify-otp', { mobileNumber, otp });
    await refreshSession();
    showToast('success', 'Signed in successfully');
    const target = fromPath && !fromPath.startsWith('/admin') ? fromPath : '/dashboard';
    navigate(res.requiresOnboarding ? '/onboarding' : target, { replace: true });
  };

  return (
    <AuthLayout
      title="Login or start free"
      subtitle="Enter your mobile number. Owners and staff sign in the same way, no password needed."
    >
      <MobileOtpForm onVerify={handleVerify} />
      <p className="text-center text-xs text-ink-secondary mt-6 pt-4 border-t border-line">
        Have an older email account?{' '}
        <Link to="/login/email" className="font-medium text-brand hover:underline">
          Sign in with email
        </Link>
      </p>
    </AuthLayout>
  );
}
