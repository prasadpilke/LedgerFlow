import type { ComponentProps, ReactNode } from 'react';
import { Link } from 'react-router-dom';

export const PAGE_WIDTH = 'max-w-[1200px] mx-auto px-4 sm:px-6';

export function ButtonLink({
  secondary = false,
  className = '',
  ...props
}: ComponentProps<typeof Link> & { secondary?: boolean }) {
  return (
    <Link
      {...props}
      className={`inline-flex items-center justify-center h-12 px-6 rounded-md text-base font-semibold shadow-button transition-colors ${
        secondary
          ? 'bg-surface text-ink border border-line-strong !shadow-none hover:border-brand hover:text-brand'
          : 'bg-brand text-brand-on hover:bg-brand-hover'
      } ${className}`}
    />
  );
}

export function PageIntro({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={`${PAGE_WIDTH} pt-10 lg:pt-16 pb-8 lg:pb-12`}>
      <h1 className="lf-display">{title}</h1>
      <p className="mt-4 text-lg text-ink-secondary max-w-[58ch]">{children}</p>
    </div>
  );
}

/** Closing row of each public page. */
export function StartRow() {
  return (
    <section className={`${PAGE_WIDTH} py-14 lg:py-20 flex flex-col sm:flex-row sm:items-center justify-between gap-6`}>
      <div>
        <h2 className="text-3xl font-bold">Make your first bill today</h2>
        <p className="mt-2 text-base text-ink-secondary max-w-[56ch]">
          You need a mobile number and the name of your business. Address, logo and GST details can wait.
        </p>
      </div>
      <ButtonLink to="/register" className="shrink-0">
        Start free
      </ButtonLink>
    </section>
  );
}
