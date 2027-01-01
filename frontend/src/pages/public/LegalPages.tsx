/** Privacy policy and terms. */

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { PAGE_WIDTH, PageIntro } from '../../components/public/ui';
import { usePageSeo } from '../../utils/seo';

function LegalText({ sections, children }: { sections: Array<{ title: string; text: string }>; children: ReactNode }) {
  return (
    <div className={`${PAGE_WIDTH} pb-16 lg:pb-24`}>
      <div className="border-t border-line-strong">
        {sections.map((s) => (
          <section
            key={s.title}
            className="py-6 border-b border-line grid lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] gap-x-10 gap-y-2"
          >
            <h2 className="text-xl font-bold">{s.title}</h2>
            <p className="text-base text-ink-secondary max-w-[68ch]">{s.text}</p>
          </section>
        ))}
      </div>
      <p className="mt-6 text-base">{children}</p>
    </div>
  );
}

const linkClass = 'font-semibold text-brand underline underline-offset-4 hover:no-underline';

export function PrivacyPage() {
  usePageSeo({
    title: 'Privacy | LedgerFlow',
    description: 'How LedgerFlow protects your business records, your sign-in and what you send us.',
    canonicalPath: '/privacy',
  });

  return (
    <>
      <PageIntro title="Privacy policy">Last updated: December 2026</PageIntro>
      <LegalText
        sections={[
          {
            title: 'Your business records',
            text: 'All business records, including products, stock balances, invoices, purchase bills, party ledgers and staff memberships, belong to your business. They are kept separate from every other business on LedgerFlow.',
          },
          {
            title: 'Signing in',
            text: 'You sign in with a mobile number and a one-time password. We store only a hash of the one-time password, and it expires after 5 minutes. Older email accounts are checked through Supabase Authentication. Your session is kept in HttpOnly cookies. Passwords are never stored as plain text in our databases or logs.',
          },
          {
            title: 'What you send us',
            text: 'We use the details from the partner form only to review and answer the enquiry you sent.',
          },
        ]}
      >
        <Link to="/partners" className={linkClass}>
          Ask us about your data
        </Link>
      </LegalText>
    </>
  );
}

export function TermsPage() {
  usePageSeo({
    title: 'Terms | LedgerFlow',
    description: 'The terms of use for business owners and their staff on LedgerFlow.',
    canonicalPath: '/terms',
  });

  return (
    <>
      <PageIntro title="Terms of service">Last updated: December 2026</PageIntro>
      <LegalText
        sections={[
          {
            title: 'Who may use an account',
            text: 'The business owner controls the settings of the business, who is added as staff, what each person may do, and when an account is switched off. Staff must use their own login, and only for work their business has allowed.',
          },
          {
            title: 'Tax and accounts',
            text: 'LedgerFlow works out GST (CGST, SGST and IGST) and stock value from the rates and product details you enter. Your business remains responsible for checking its registrations, tax rates and final filings.',
          },
        ]}
      >
        <Link to="/register" className={linkClass}>
          Open your LedgerFlow account
        </Link>
      </LegalText>
    </>
  );
}
