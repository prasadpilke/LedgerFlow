import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AuthLayout } from '../../layouts/AuthLayout';
import { useAuth } from '../../providers/AuthProvider';
import { useToast } from '../../providers/ToastProvider';
import { apiClient } from '../../services/apiClient';
import { MobileOtpForm } from './MobileOtpForm';

/** Lets an older email account add the mobile number it will sign in with from now on. */
export function LinkMobilePage() {
  const { data, refreshSession } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  if (data?.user.mobileNumber) return <Navigate to="/dashboard" replace />;

  const handleVerify = async (mobileNumber: string, otp: string) => {
    await apiClient.post('/auth/link-mobile', { mobileNumber, otp });
    await refreshSession();
    showToast('success', 'Mobile number linked', 'Use it with an OTP the next time you sign in.');
    navigate('/dashboard', { replace: true });
  };

  return (
    <AuthLayout
      title="Link your mobile number"
      subtitle="LedgerFlow now signs in with a mobile OTP. Link your number once to use it from now on."
    >
      <MobileOtpForm onVerify={handleVerify} submitLabel="Verify & Link" />
      <Link to="/dashboard" className="block text-center text-xs font-medium text-ink-secondary hover:text-ink mt-5">
        Skip for now
      </Link>
    </AuthLayout>
  );
}
