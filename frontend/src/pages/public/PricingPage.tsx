import { ButtonLink, PAGE_WIDTH, PageIntro } from '../../components/public/ui';
import { usePageSeo } from '../../utils/seo';

const START_STEPS = [
  { name: 'Your mobile number', text: 'We send a one-time password. There is nothing to remember.' },
  { name: 'The name of your business', text: 'Add the GSTIN if you have one. It sets your state and turns on GST.' },
  { name: 'Your first product', text: 'Type it in while you make the bill, or bring your list from a CSV file.' },
];

const ASK_REASONS = [
  'You have several branches or a large team',
  'You want help moving your data',
  'You are an accountant or a reseller with many clients',
];

/** The price page. */
export function PricingPage() {
  usePageSeo({
    title: 'Pricing | LedgerFlow',
    description: 'Start free with a mobile number. Write to us for a price for several branches, a large team or resellers.',
    canonicalPath: '/pricing',
  });

  return (
    <>
      <PageIntro title="Start free. Ask us when you need more.">
        Open your business and make real bills today. If your case is bigger, tell us about it and we will send you a price.
      </PageIntro>

      <div className={`${PAGE_WIDTH} pb-16 lg:pb-24 grid lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] gap-4 items-start`}>
        <section className="bg-surface border border-line-strong p-6 sm:p-8">
          <h2 className="text-2xl font-bold">Start by yourself</h2>
          <p className="mt-1 text-base text-ink-secondary">It takes three things.</p>
          <ol className="mt-5 border-t border-line">
            {START_STEPS.map((s, i) => (
              <li key={s.name} className="py-3.5 border-b border-line grid grid-cols-[2rem_minmax(0,1fr)]">
                <span className="font-display text-lg font-bold text-brand">{i + 1}</span>
                <span>
                  <span className="block text-base font-semibold text-ink">{s.name}</span>
                  <span className="block text-base text-ink-secondary">{s.text}</span>
                </span>
              </li>
            ))}
          </ol>
          <ButtonLink to="/register" className="mt-6">
            Start free
          </ButtonLink>
        </section>

        <section className="bg-bar text-bar-on p-6 sm:p-8">
          <h2 className="text-2xl font-bold text-bar-on">Ask for a price</h2>
          <p className="mt-1 text-base">Write to us if</p>
          <ul className="mt-3 space-y-1.5 list-disc pl-5 text-base">
            {ASK_REASONS.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <ButtonLink to="/partners" secondary className="mt-6">
            Write to us
          </ButtonLink>
        </section>
      </div>
    </>
  );
}
