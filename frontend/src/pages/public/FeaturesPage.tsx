import { PAGE_WIDTH, PageIntro, StartRow } from '../../components/public/ui';
import { WORK_AREAS, type AreaId } from '../../config/appNavigation';
import { usePageSeo } from '../../utils/seo';

/** Anchor and opening line of each area. The pages themselves come from the app's own menu. */
const AREAS: Record<AreaId, { anchor: string; line: string }> = {
  today: { anchor: 'today', line: 'What needs you, and how the business is doing.' },
  sell: { anchor: 'billing', line: 'From the first price you give to the last rupee you collect.' },
  buy: { anchor: 'purchases', line: 'Orders, deliveries and bills from your suppliers.' },
  stock: { anchor: 'inventory', line: 'What you have, where it is, and what is about to run out.' },
  money: { anchor: 'money', line: 'Payments, expenses and the books behind them.' },
  reports: { anchor: 'reports', line: 'GST, profit and stock value, ready to print or save as a file.' },
  setup: { anchor: 'team', line: 'Your business, your staff and how your bills look.' },
};

const EVERYWHERE = [
  { name: 'One search', text: 'Press Ctrl and K. Find a page, a bill, a product or a customer.' },
  { name: 'Send on WhatsApp', text: 'Bills, quotations, orders and receipts go out as a private link that works for 30 days.' },
  { name: 'Scan a barcode', text: 'With a scanner at the counter, or with the camera of your phone.' },
  { name: 'Always up to date', text: 'When one person saves, every open screen in the business shows the new numbers.' },
  { name: 'Any paper', text: 'Print on A4, A5 or an 80 mm receipt roll.' },
  { name: 'Light or dark', text: 'Each person picks the screen that is easier on their eyes.' },
];

export function FeaturesPage() {
  usePageSeo({
    title: 'What’s inside | LedgerFlow',
    description:
      'Every page in LedgerFlow, by kind of work: sell, buy, stock, money, reports and setup. Invoices, purchase orders, warehouses, payments, GST reports and staff access.',
    canonicalPath: '/features',
  });

  return (
    <>
      <PageIntro title="Every page, under seven tabs">
        This is the menu of the app, word for word. Each colour is one kind of work, on this page and inside the app.
      </PageIntro>

      <div className={`${PAGE_WIDTH} pb-6 space-y-4`}>
        {WORK_AREAS.map((area) => (
          <section
            key={area.id}
            id={AREAS[area.id].anchor}
            className="scroll-mt-24 bg-surface border border-line grid lg:grid-cols-[minmax(0,3fr)_minmax(0,9fr)]"
          >
            <div className="bg-bar text-bar-on p-5 lg:p-6">
              <h2 className="text-2xl font-bold text-bar-on">{area.label}</h2>
              <p className="mt-1.5 text-base max-w-[30ch]">{AREAS[area.id].line}</p>
            </div>
            <dl className="p-5 lg:p-6 grid sm:grid-cols-2 xl:grid-cols-3 gap-x-8 gap-y-4">
              {area.links.map((l) => (
                <div key={l.to} id={l.to === '/inventory/warehouses' ? 'warehouses' : undefined} className="scroll-mt-24">
                  <dt className="text-base font-semibold text-ink">{l.label}</dt>
                  <dd className="text-sm text-ink-secondary">{l.hint}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>

      <section className={`${PAGE_WIDTH} pt-10 lg:pt-14`}>
        <h2 className="text-3xl font-bold">On every page</h2>
        <dl className="mt-6 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-10 border-t border-line">
          {EVERYWHERE.map((item) => (
            <div key={item.name} className="py-4 border-b border-line">
              <dt className="text-base font-semibold text-ink">{item.name}</dt>
              <dd className="text-base text-ink-secondary">{item.text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <StartRow />
    </>
  );
}
