import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useDismiss } from '../../hooks/useDismiss';
import { alertLink } from '../../lib/alertLinks';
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

/** The bell in the top bar with the number of unread alerts. */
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
  const qc = useQueryClient();
  const readMutation = useMutation({
    mutationFn: (id: string) => apiClient.post(`/notifications/${id}/read`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['notifications-bell'] });
      void qc.invalidateQueries({ queryKey: ['notifications-page'] });
    },
  });
  const unreadCount = notificationsQuery.data?.unreadCount ?? 0;

  return (
    <div ref={notifRef} className="relative">
      <button
        type="button"
        onClick={() => setNotifOpen((o) => !o)}
        aria-label="Notifications"
        className="relative h-10 w-10 inline-flex items-center justify-center rounded-md text-bar-on hover:bg-bar-raised transition-colors shrink-0"
      >
        <Bell className="h-5 w-5" strokeWidth={1.75} />
        {unreadCount > 0 && (
          <span className="absolute top-0.5 right-0 min-w-[18px] h-[18px] px-1 rounded bg-[#C81E1E] text-[#FFFFFF] text-xs font-bold flex items-center justify-center">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>
      {notifOpen && (
        <div className="fixed inset-x-3 top-16 sm:absolute sm:inset-x-auto sm:top-auto sm:right-0 sm:mt-2 sm:w-96 bg-surface border border-line rounded-md shadow-modal z-50 overflow-hidden lf-pop-in">
          <div className="px-4 py-3 border-b border-line flex items-center justify-between">
            <span className="text-base font-semibold text-ink">Notifications</span>
            <Link
              to="/notifications"
              onClick={() => setNotifOpen(false)}
              className="text-sm text-brand hover:underline font-medium"
            >
              View all
            </Link>
          </div>
          <div className="max-h-72 overflow-y-auto divide-y divide-line">
            {(notificationsQuery.data?.items ?? []).length === 0 ? (
              <p className="px-4 py-5 text-sm text-ink-secondary">Nothing needs your attention.</p>
            ) : (
              notificationsQuery.data?.items.slice(0, 6).map((n) => (
                <Link
                  key={n.id}
                  to={alertLink(n) ?? '/notifications'}
                  onClick={() => {
                    setNotifOpen(false);
                    if (!n.isRead) readMutation.mutate(n.id);
                  }}
                  className={`block px-4 py-3 text-sm hover:bg-surface-subtle ${n.isRead ? 'opacity-70' : 'bg-brand-light/50'}`}
                >
                  <p className="font-semibold text-ink">{n.title}</p>
                  <p className="text-ink-secondary mt-0.5 line-clamp-2">{n.message}</p>
                </Link>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
