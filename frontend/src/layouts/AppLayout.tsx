import { Search, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { ErrorBoundary } from '../components/ui/ErrorBoundary';
import { AreaStrip } from '../components/layout/AreaStrip';
import { AreaTile } from '../components/layout/AreaTile';
import { CompanySwitcher } from '../components/layout/CompanySwitcher';
import { MobileNav } from '../components/layout/MobileNav';
import { NotificationsBell } from '../components/layout/NotificationsBell';
import { ProfileMenu } from '../components/layout/ProfileMenu';
import { QuickCreateMenu } from '../components/layout/QuickCreateMenu';
import { SearchDialog } from '../components/layout/SearchDialog';
import { LedgerFlowLogo } from '../components/ui/Logo';
import { LogoutConfirmModal } from '../components/ui/LogoutConfirmModal';
import { SLIP_SLOT } from '../components/ui/Slip';
import { ThemeToggle } from '../components/ui/ThemeToggle';
import { findPlace } from '../config/appNavigation';
import { usePageArrival } from '../hooks/usePageArrival';
import { useRealtimeSync } from '../hooks/useRealtimeSync';
import { useWorkAreas } from '../hooks/useWorkAreas';
import { useAuth } from '../providers/AuthProvider';

/**
 * The register: a navy bar of index tabs, one per kind of work. The open tab and the line under the bar have
 * the colour of that work, and the row below lists its pages.
 */
export function AppLayout() {
  const { activeOrg } = useAuth();
  const { pathname } = useLocation();
  const areas = useWorkAreas();
  const pageRef = usePageArrival<HTMLDivElement>();
  const currentArea = findPlace(pathname).area.id;

  // On the whole document, because dialogs are drawn outside this layout.
  useLayoutEffect(() => {
    document.documentElement.dataset.area = currentArea;
    return () => {
      delete document.documentElement.dataset.area;
    };
  }, [currentArea]);

  useRealtimeSync(activeOrg?.organizationId, Boolean(activeOrg?.organizationId));

  const [searchOpen, setSearchOpen] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(typeof navigator !== 'undefined' ? navigator.onLine : true);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const openLogout = useCallback(() => setLogoutOpen(true), []);
  const closeSearch = useCallback(() => setSearchOpen(false), []);

  return (
    <div className="min-h-screen bg-surface-bg flex flex-col">
      <header className="lg:sticky lg:top-0 z-30 no-print">
        <div className="bg-bar text-bar-on border-b-[3px] border-accent">
          <div className="max-w-[1440px] mx-auto h-14 lg:h-[68px] px-3 sm:px-6 flex items-center gap-2 sm:gap-3">
            <Link to={areas[0]?.links[0]?.to ?? '/notifications'} aria-label="LedgerFlow, go to Today" className="shrink-0">
              <LedgerFlowLogo onBar />
            </Link>
            <CompanySwitcher />

            <nav aria-label="Work areas" className="hidden lg:flex self-stretch items-end gap-0.5 xl:gap-0 2xl:gap-1 2xl:ml-2">
              {areas.map((a) => {
                const active = a.id === currentArea;
                return (
                  <Link
                    key={a.id}
                    to={a.links[0]!.to}
                    aria-current={active ? 'true' : undefined}
                    className={`h-[62px] xl:h-[54px] px-2 xl:px-[7px] 2xl:px-3 flex flex-col xl:flex-row items-center justify-center gap-0.5 xl:gap-1.5 2xl:gap-2 rounded-t-lg text-sm 2xl:text-base font-semibold transition-colors focus-visible:outline-current focus-visible:outline-offset-[-3px] ${
                      active ? 'bg-accent text-accent-on' : 'text-bar-on hover:bg-bar-raised'
                    }`}
                  >
                    <AreaTile area={a.id} inverted={active} />
                    {a.label}
                  </Link>
                );
              })}
            </nav>

            <div className="ml-auto flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                title="Search (Ctrl K)"
                className="h-10 min-w-10 px-2.5 inline-flex items-center justify-center gap-2 rounded-md text-sm text-bar-on hover:bg-bar-raised transition-colors"
              >
                <Search className="h-5 w-5" strokeWidth={1.75} />
                <span className="sr-only min-[1400px]:not-sr-only">Search</span>
              </button>
              <ThemeToggle className="h-10 w-10 inline-flex items-center justify-center rounded-md text-bar-on hover:bg-bar-raised transition-colors shrink-0" />
              <NotificationsBell />
              <QuickCreateMenu />
              <ProfileMenu onLogout={openLogout} />
            </div>
          </div>
        </div>
        <AreaStrip />
      </header>

      {!isOnline && (
        <div className="bg-status-warningBg border-b border-status-warningBorder px-4 sm:px-6 py-2 text-sm text-status-warningText flex items-center justify-between gap-3 no-print">
          <span className="flex items-center gap-2">
            <WifiOff className="h-4 w-4 shrink-0" />
            You are offline. Wait for the connection before you save anything.
          </span>
          <Link to="/offline" className="underline font-medium shrink-0">
            What to do
          </Link>
        </div>
      )}

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 pt-5 sm:pt-8 pb-24 lg:pb-12">
        <div id={SLIP_SLOT} />
        <div ref={pageRef} className="lf-page">
          <ErrorBoundary page={pathname}>
            <Outlet />
          </ErrorBoundary>
        </div>
      </main>

      <MobileNav onLogout={openLogout} />
      <SearchDialog open={searchOpen} onClose={closeSearch} />
      <LogoutConfirmModal open={logoutOpen} onClose={() => setLogoutOpen(false)} />
    </div>
  );
}
