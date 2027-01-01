import { useNavigate } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { AuthLayout } from '../../layouts/AuthLayout';
import { useAuth } from '../../providers/AuthProvider';
import type { AuthMeData } from '../../types/api';

/** For somebody who is logged in, but whose only business is closed to them now. */
export function AccessClosedPage({ reason }: { reason: NonNullable<AuthMeData['closedAccess']> }) {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const isStaff = reason === 'staff_off';
  return (
    <AuthLayout
      title={isStaff ? 'Your access was switched off' : 'This business is on hold'}
      subtitle={
        isStaff
          ? 'The owner of the business can switch it on again under Setup, Staff.'
          : 'Nothing was deleted. Contact LedgerFlow to open it again.'
      }
    >
      <div className="space-y-3">
        <Button className="w-full" onClick={() => void logout().finally(() => navigate('/login'))}>
          Log out
        </Button>
        {isStaff && (
          <Button variant="secondary" className="w-full" onClick={() => navigate('/onboarding')}>
            Start my own business
          </Button>
        )}
      </div>
    </AuthLayout>
  );
}
