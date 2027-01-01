import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { PAGE_WIDTH } from '../components/public/ui';
import { LedgerFlowLogo } from '../components/ui/Logo';
import { ThemeToggle } from '../components/ui/ThemeToggle';
import { usePageArrival } from '../hooks/usePageArrival';
import { apiClient } from '../services/apiClient';

interface PublicConfig {
  contactEmail: string | null;
  contactPhone: string | null;
  contactLocation: string | null;
  pricingMode: string;
}

const PAGES = [
  { label: 'How it works', to: '/why-ledgerflow' },
  { label: 'What’s inside', to: '/features' },
  { label: 'Your trade', to: '/industries' },
  { label: 'Pricing', to: '/pricing' },
];

const COMPANY_PAGES = [
  { label: 'Partner with us', to: '/partners' },
  { label: 'Privacy', to: '/privacy' },
  { label: 'Terms', to: '/terms' },
];

/** The same dark strip and index tabs as inside the app, so the site and the product feel like one book. */
export function PublicLayout() {
  const { pathname, hash } = useLocation();
  const pageRef = usePageArrival<HTMLElement>();
  const { data: contact } = useQuery({
    queryKey: ['public-config'],
    queryFn: () => apiClient.get<PublicConfig>('/public/config'),
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    if (!hash) {
      window.scrollTo({ top: 0, behavior: 'auto' });
      return undefined;
    }
    // The page may still be loading, so give its sections a moment to appear.
    const timer = window.setTimeout(() => {
      document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [pathname, hash]);

  const contactLines = [contact?.contactPhone, contact?.contactEmail, contact?.contactLocation].filter(Boolean);

  return (
    <div className="min-h-screen flex flex-col bg-surface-bg text-ink">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:top-2 focus:left-2 focus:px-4 focus:py-2 focus:bg-surface focus:text-ink"
      >
        Skip to content
      </a>
      <header className="lg:sticky top-0 z-30 bg-bar text-bar-on">
        <div className={`${PAGE_WIDTH} flex flex-wrap lg:flex-nowrap items-center gap-x-2 lg:gap-x-8`}>
          <Link to="/" aria-label="LedgerFlow home" className="h-16 lg:h-[76px] inline-flex items-center">
            <LedgerFlowLogo showText onBar />
          </Link>
          <nav
            aria-label="Main"
            className="order-last lg:order-none w-full lg:w-auto lg:self-stretch flex items-stretch gap-0.5 sm:gap-1"
          >
            {PAGES.map((p) => (
              <NavLink
                key={p.to}
                to={p.to}
                className={({ isActive }) =>
                  `flex-1 lg:flex-none h-11 lg:h-auto px-1.5 sm:px-4 inline-flex items-center justify-center border-b-[3px] text-sm lg:text-base font-medium whitespace-nowrap transition-colors focus-visible:outline-offset-[-3px] ${
                    isActive ? 'border-bar-on text-bar-on' : 'border-transparent text-bar-muted hover:text-bar-on hover:border-bar-muted/50'
                  }`
                }
              >
                {p.label}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <Link to="/login" className="h-10 px-2 sm:px-3 inline-flex items-center rounded-md text-sm font-semibold whitespace-nowrap hover:bg-bar-raised">
              Log in
            </Link>
            <Link
              to="/register"
              className="h-10 px-3 sm:px-4 inline-flex items-center rounded-md text-sm font-semibold whitespace-nowrap bg-[#FFFFFF] text-[#183B56] hover:bg-bar-muted transition-colors"
            >
              Start free
            </Link>
          </div>
        </div>
      </header>

      <main id="content" ref={pageRef} className="flex-1">
        <Outlet />
      </main>

      <footer className="bg-bar text-bar-on">
        <div className={`${PAGE_WIDTH} py-10 flex flex-col lg:flex-row justify-between gap-8`}>
          <div className="max-w-sm">
            <LedgerFlowLogo showText onBar />
            <p className="mt-3 text-sm text-bar-muted">Billing, stock and accounts for Indian businesses.</p>
            {contactLines.map((line) => (
              <p key={line} className="mt-1 text-sm text-bar-muted">
                {line}
              </p>
            ))}
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-14 text-sm">
            {[PAGES, COMPANY_PAGES].map((group, i) => (
              <ul key={i}>
                {group.map((p) => (
                  <li key={p.to}>
                    <Link to={p.to} className="inline-block py-1.5 hover:underline">
                      {p.label}
                    </Link>
                  </li>
                ))}
              </ul>
            ))}
          </nav>
        </div>
        <div className="border-t border-bar-raised">
          <div className={`${PAGE_WIDTH} py-3 flex items-center justify-between gap-4 text-sm text-bar-muted`}>
            <span>© {new Date().getFullYear()} LedgerFlow</span>
            <ThemeToggle
              label="always"
              className="h-10 px-2.5 -mr-2.5 inline-flex items-center gap-2 rounded-md hover:bg-bar-raised hover:text-bar-on"
            />
          </div>
        </div>
      </footer>
    </div>
  );
}
