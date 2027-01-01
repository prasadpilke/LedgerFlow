import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { LedgerFlowLogo } from '../components/ui/Logo';
import { ThemeToggle } from '../components/ui/ThemeToggle';
import { usePageSeo } from '../utils/seo';

/** The frame around the login pages. */
export function AuthLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  usePageSeo({
    title: 'LedgerFlow',
    noindex: true,
  });

  return (
    <div className="min-h-screen bg-surface-bg flex flex-col">
      <header className="bg-bar text-bar-on">
        <div className="max-w-[1200px] mx-auto h-16 lg:h-[72px] px-4 sm:px-6 flex items-center justify-between">
          <Link to="/" aria-label="LedgerFlow home" className="inline-flex">
            <LedgerFlowLogo showText onBar />
          </Link>
          <ThemeToggle
            label="always"
            className="h-10 px-2.5 inline-flex items-center gap-2 rounded-md text-sm hover:bg-bar-raised transition-colors"
          />
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center sm:justify-center px-4 pt-8 pb-16">
        <div className="w-full max-w-[460px] lf-page-in bg-surface border border-line border-t-[3px] border-t-brand rounded-b-lg shadow-modal px-6 sm:px-10 pt-8 pb-9">
          <h1 className="text-2xl font-bold">{title}</h1>
          {subtitle && <p className="mt-1.5 text-base text-ink-secondary">{subtitle}</p>}
          <div className="mt-7">{children}</div>
        </div>
      </main>
    </div>
  );
}
