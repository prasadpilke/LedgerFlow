import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { AuthLayout } from '../../layouts/AuthLayout';

/** Shown when the login has run out. */
export function SessionExpiredPage() {
  const navigate = useNavigate();
  const { state } = useLocation();
  return (
    <AuthLayout title="Please log in again" subtitle="Your login timed out, to keep your account safe.">
      <Button className="w-full" onClick={() => navigate('/login', { state })}>
        Log in
      </Button>
    </AuthLayout>
  );
}
