import { Building2, LogOut, UserPen } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDismiss } from '../../hooks/useDismiss';
import { useAuth } from '../../providers/AuthProvider';
import { formatMobile } from '../../utils/format';
import { Avatar } from '../ui/Avatar';
import { EditProfileDrawer } from './EditProfileDrawer';

const itemClass =
  'w-full flex items-center gap-2.5 px-4 py-2.5 text-sm text-ink hover:bg-surface-subtle transition-colors focus:outline-none focus-visible:bg-surface-subtle';

/** Profile circle at the far right of the header. */
export function ProfileMenu({ onLogout }: { onLogout: () => void }) {
  const { data, activeOrg, hasPermission } = useAuth();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, open, () => setOpen(false));
  const closeEditor = useCallback(() => setEditing(false), []);

  if (!data) return null;
  const { user } = data;
  const role = activeOrg?.isOwner ? 'Business Owner' : data.roles[0]?.replace(/_/g, ' ') || 'Staff';
  const title = activeOrg?.designation || role;
  const contact = formatMobile(user.mobileNumber) || user.email;
  const avatar = { name: user.fullName, initials: user.avatarInitials, photo: user.avatarUrl };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Your profile"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex items-center gap-2.5 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:ring-offset-2"
      >
        <span className="text-right hidden xl:block max-w-[170px]">
          <span className="block text-xs font-medium text-ink leading-tight truncate">{user.fullName}</span>
          <span className="block text-[11px] text-ink-secondary leading-tight capitalize truncate">{title}</span>
        </span>
        <Avatar {...avatar} />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Profile"
          className="absolute right-0 mt-1.5 w-64 rounded-lg border border-line bg-surface-elevated shadow-modal z-50 overflow-hidden lf-pop-in"
        >
          <div className="flex items-center gap-3 px-4 py-3.5 border-b border-line">
            <Avatar {...avatar} size="md" />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-ink truncate">{user.fullName}</p>
              <p className="text-xs text-ink-secondary capitalize truncate">{role}</p>
              {contact && <p className="text-xs text-ink-secondary tabular-nums truncate">{contact}</p>}
            </div>
          </div>
          <div className="py-1">
            <button
              type="button"
              role="menuitem"
              className={itemClass}
              onClick={() => {
                setOpen(false);
                setEditing(true);
              }}
            >
              <UserPen className="h-4 w-4 text-ink-secondary" strokeWidth={1.75} />
              Edit Profile
            </button>
            {hasPermission('settings:view') && (
              <Link to="/settings/profile" role="menuitem" className={itemClass} onClick={() => setOpen(false)}>
                <Building2 className="h-4 w-4 text-ink-secondary" strokeWidth={1.75} />
                Business Settings
              </Link>
            )}
          </div>
          <div className="py-1 border-t border-line">
            <button
              type="button"
              role="menuitem"
              className={`${itemClass} text-status-errorText`}
              onClick={() => {
                setOpen(false);
                onLogout();
              }}
            >
              <LogOut className="h-4 w-4" strokeWidth={1.75} />
              Log Out
            </button>
          </div>
        </div>
      )}

      <EditProfileDrawer open={editing} onClose={closeEditor} />
    </div>
  );
}
