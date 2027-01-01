import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../providers/AuthProvider';
import { formatMobile } from '../../utils/format';
import { Button } from './Button';
import { Modal } from './Modal';

/** Asks before logging out. */
export function LogoutConfirmModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, activeOrg, isSuperAdmin, logout } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);

  const handleLogout = async () => {
    setBusy(true);
    try {
      await logout();
    } catch {
      // logout() always clears the local session, even when the server is unreachable
    }
    navigate(isSuperAdmin ? '/admin/login' : '/login', { replace: true });
  };

  const contact = formatMobile(data?.user.mobileNumber) || data?.user.email;

  return (
    <Modal open={open} onClose={onClose} title="Log out?" maxWidth="max-w-sm">
      <div className="rounded-lg border border-line bg-surface-bg px-4 py-3 text-sm">
        <p className="font-semibold text-ink">{data?.user.fullName}</p>
        {contact && <p className="text-ink-secondary">{contact}</p>}
        {activeOrg && (
          <p className="text-xs text-ink-secondary mt-1.5">
            Active business: <span className="font-medium text-ink">{activeOrg.organizationName}</span>
          </p>
        )}
      </div>
      <p className="text-sm text-ink-secondary mt-4">You will have to log in again on this device.</p>
      <div className="flex justify-end gap-2.5 mt-5">
        <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
          Stay logged in
        </Button>
        <Button type="button" variant="danger" onClick={handleLogout} isLoading={busy}>
          {!busy && <LogOut className="h-4 w-4" strokeWidth={1.75} />}
          Log out
        </Button>
      </div>
    </Modal>
  );
}
