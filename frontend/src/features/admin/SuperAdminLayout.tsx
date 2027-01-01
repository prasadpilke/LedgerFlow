import { LogOut } from 'lucide-react';
import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { LedgerFlowLogo } from '../../components/ui/Logo';
import { LogoutConfirmModal } from '../../components/ui/LogoutConfirmModal';
import { ThemeToggle } from '../../components/ui/ThemeToggle';
import { usePageArrival } from '../../hooks/usePageArrival';

const ADMIN_NAV = [
  { label: 'Businesses', to: '/admin', end: true },
  { label: 'Profits', to: '/admin/profit-share', end: false },
  { label: 'New customers', to: '/admin/new-customers', end: false },
  { label: 'Activity', to: '/admin/activity', end: false },
];

const barButton =
  'h-10 px-2.5 inline-flex items-center gap-2 rounded-md text-sm text-bar-on hover:bg-bar-raised transition-colors';

/** The frame of the Super Admin panel, apart from the app that businesses use. */
export function SuperAdminLayout() {
  const pageRef = usePageArrival<HTMLElement>();
  const [logoutOpen, setLogoutOpen] = useState(false);

  return (
    <div className="min-h-screen bg-surface-bg flex flex-col">
      <header className="sticky top-0 z-30 bg-bar text-bar-on">
        <div className="max-w-[1440px] mx-auto px-3 sm:px-6 flex flex-wrap lg:flex-nowrap items-center gap-x-6">
          <LedgerFlowLogo showText subtitle="Super Admin" onBar className="h-16 lg:h-[72px]" />
          <nav
            aria-label="Platform admin"
            className="order-last lg:order-none w-full lg:w-auto flex lg:self-stretch items-stretch gap-1 overflow-x-auto [scrollbar-width:none]"
          >
            {ADMIN_NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `h-11 lg:h-auto px-3 sm:px-4 inline-flex items-center border-b-[3px] text-sm lg:text-base font-semibold whitespace-nowrap transition-colors focus-visible:outline-offset-[-3px] ${
                    isActive ? 'border-bar-on text-bar-on' : 'border-transparent text-bar-muted hover:text-bar-on hover:border-bar-muted/50'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <ThemeToggle label="wide" className={barButton} />
            <button type="button" onClick={() => setLogoutOpen(true)} className={barButton}>
              <LogOut className="h-5 w-5" strokeWidth={1.75} />
              <span className="sr-only sm:not-sr-only">Log out</span>
            </button>
          </div>
        </div>
      </header>

      <main ref={pageRef} className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 py-6">
        <Outlet />
      </main>

      <LogoutConfirmModal open={logoutOpen} onClose={() => setLogoutOpen(false)} />
    </div>
  );
}
