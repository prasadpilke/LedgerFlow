import { useQuery } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDismiss } from '../../hooks/useDismiss';
import { useAuth } from '../../providers/AuthProvider';
import { apiClient } from '../../services/apiClient';

interface NotificationListResponse {
  unreadCount: number;
  items: Array<{
    id: string;
    eventType: string;
    title: string;
    message: string;
    entityType: string | null;
    entityId: string | null;
    isRead: boolean;
    createdAt: string;
  }>;
}

export function NotificationsBell() {
  const { activeOrg } = useAuth();
  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  useDismiss(notifRef, notifOpen, () => setNotifOpen(false));

  const notificationsQuery = useQuery({
    queryKey: ['notifications-bell', activeOrg?.organizationId],
    queryFn: () => apiClient.get<NotificationListResponse>('/notifications?limit=8'),
    enabled: Boolean(activeOrg?.organizationId),
    refetchInterval: 60_000,
  });
  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;

  return (
    <div ref={notifRef} className="relative">
      <button
        type="button"
        onClick={() => setNotifOpen((o) => !o)}
        aria-label="Notifications"
        className="relative h-9 w-9 inline-flex items-center justify-center rounded-md border border-line text-ink-secondary hover:bg-surface-subtle hover:text-ink shrink-0"
      >
        <Bell className="h-4 w-4" strokeWidth={1.75} />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#DC2626] text-[#FFFFFF] text-[10px] font-semibold flex items-center justify-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>
      {notifOpen && (
        <div className="absolute right-0 mt-1.5 w-80 bg-surface border border-line rounded-lg shadow-modal z-50 overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-line flex items-center justify-between">
            <span className="text-xs font-semibold text-ink">Notifications</span>
            <Link
              to="/notifications"
              onClick={() => setNotifOpen(false)}
              className="text-xs text-brand hover:underline font-medium"
            >
              View all
            </Link>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-line">
            {(notificationsQuery.data?.items ?? []).length === 0 ? (
              <p className="p-4 text-xs text-ink-secondary text-center">No alerts right now</p>
            ) : (
              notificationsQuery.data?.items.slice(0, 6).map((n) => (
                <div
                  key={n.id}
                  className={`p-3 text-xs ${n.isRead ? 'opacity-70' : 'bg-brand-light/30'}`}
                >
                  <p className="font-medium text-ink">{n.title}</p>
                  <p className="text-ink-secondary mt-0.5 line-clamp-2">{n.message}</p>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
