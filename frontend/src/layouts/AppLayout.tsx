import { FilePlus2, Menu, Moon, Sun, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, Outlet } from 'react-router-dom';
import { CompanySwitcher } from '../components/layout/CompanySwitcher';
import { GlobalSearch } from '../components/layout/GlobalSearch';
import { NotificationsBell } from '../components/layout/NotificationsBell';
import { ProfileMenu } from '../components/layout/ProfileMenu';
import { QuickCreateMenu } from '../components/layout/QuickCreateMenu';
import { Sidebar } from '../components/layout/Sidebar';
import { LogoutConfirmModal } from '../components/ui/LogoutConfirmModal';
import { lockBodyScroll } from '../components/ui/Modal';
import { useRealtimeSync } from '../hooks/useRealtimeSync';
import { useAuth } from '../providers/AuthProvider';
import { useTheme } from '../providers/ThemeProvider';

export function AppLayout() {
  const { activeOrg, hasPermission } = useAuth();
  const { theme, setTheme } = useTheme();

  useRealtimeSync(activeOrg?.organizationId, Boolean(activeOrg?.organizationId));

  const [mobileOpen, setMobileOpen] = useState(false);
  // Always starts collapsed: only the user's own click on the toggle expands it.
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);

  useEffect(() => {
    if (!mobileOpen) return undefined;
    return lockBodyScroll();
  }, [mobileOpen]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Stable callbacks keep the memoised sidebar from re-rendering with the page
  const toggleSidebar = useCallback(() => setSidebarExpanded((e) => !e), []);
  const openLogout = useCallback(() => setLogoutOpen(true), []);
  const closeMobile = useCallback(() => setMobileOpen(false), []);
  const logoutFromMobile = useCallback(() => {
    setMobileOpen(false);
    setLogoutOpen(true);
  }, []);

  const toggleTheme = () => {
    setTheme(theme === 'dark' ? 'light' : 'dark');
  };

  const ThemeIcon = theme === 'dark' ? Sun : Moon;
  const themeLabel = theme === 'dark' ? 'Light' : 'Dark';

  return (
    <div className="min-h-screen bg-surface-bg flex">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden lg:block shrink-0 transition-[width] duration-200 no-print z-20 ${
          sidebarExpanded ? 'w-60' : 'w-16'
        }`}
      >
        <div className="sticky top-0 h-screen">
          <Sidebar
            expanded={sidebarExpanded}
            onToggle={toggleSidebar}
            onLogout={openLogout}
          />
        </div>
      </aside>

      {/* Mobile Sidebar Drawer rendered via Portal */}
      {mobileOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[100] lg:hidden flex no-print">
            <div className="fixed inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
            <div className="relative w-[268px] max-w-full h-full z-10">
              <Sidebar
                mobile
                expanded
                onToggle={closeMobile}
                onNavigate={closeMobile}
                onLogout={logoutFromMobile}
              />
            </div>
          </div>,
          document.body,
        )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-surface border-b border-line px-4 sm:px-6 flex items-center justify-between gap-3 sticky top-0 z-30 no-print">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-1.5 rounded-md text-ink-secondary hover:bg-surface-subtle"
              aria-label="Open menu"
            >
              <Menu className="h-5 w-5" />
            </button>

            {hasPermission('dashboard:view') && <GlobalSearch />}
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Theme Toggle (Light / Dark only) */}
            <button
              type="button"
              onClick={toggleTheme}
              title={`Switch to ${themeLabel} mode`}
              aria-label={`Switch to ${themeLabel} mode`}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md border border-line text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink whitespace-nowrap shrink-0"
            >
              <ThemeIcon className="h-4 w-4" strokeWidth={1.75} />
              <span className="hidden xl:inline">{themeLabel}</span>
            </button>

            <NotificationsBell />

            {hasPermission('invoices:create') && (
              <Link
                to="/sales/new"
                className="hidden xl:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-md bg-brand text-brand-on text-xs sm:text-sm font-medium hover:bg-brand-hover whitespace-nowrap shrink-0"
              >
                <FilePlus2 className="h-4 w-4" strokeWidth={1.75} />
                New Invoice
              </Link>
            )}

            <QuickCreateMenu />

            <CompanySwitcher />

            <ProfileMenu onLogout={openLogout} />
          </div>
        </header>

        {!isOnline && (
          <div className="bg-status-warningBg border-b border-status-warningBorder px-4 py-2 text-xs text-status-warningText flex items-center justify-between no-print">
            <span className="flex items-center gap-2">
              <WifiOff className="h-3.5 w-3.5" />
              You are currently offline. Some operations may fail until reconnected.
            </span>
            <Link to="/offline" className="underline font-medium">
              Offline details
            </Link>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          <Outlet />
        </main>
      </div>

      <LogoutConfirmModal open={logoutOpen} onClose={() => setLogoutOpen(false)} />
    </div>
  );
}
