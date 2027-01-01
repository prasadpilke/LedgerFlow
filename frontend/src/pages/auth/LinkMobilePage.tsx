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
    showToast('success', 'Mobile number added', 'Use it with an OTP the next time you log in.');
    navigate('/dashboard', { replace: true });
  };

  return (
    <AuthLayout
      title="Add your mobile number"
      subtitle="From now on you can log in with an OTP and no password."
    >
      <MobileOtpForm onVerify={handleVerify} submitLabel="Add number" />
      <Link to="/dashboard" className="block text-center text-sm font-semibold text-brand hover:underline mt-5">
        Not now
      </Link>
    </AuthLayout>
  );
}
