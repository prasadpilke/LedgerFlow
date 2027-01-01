import { PAGE_WIDTH, PageIntro, StartRow } from '../../components/public/ui';
import { usePageSeo } from '../../utils/seo';

/** `pages` are labels from the app's menu. */
const TRADES: Array<{ id: string; name: string; text: string; pages: string[] }> = [
  {
    id: 'retail',
    name: 'Shops',
    text: 'Scan the item, take the money, print the bill. Every cashier has a login of their own.',
    pages: ['Counter sale', 'Sales returns', 'Stock in hand'],
  },
  {
    id: 'wholesale',
    name: 'Wholesalers',
    text: 'Give each customer their own price. See who has not paid, and for how long.',
    pages: ['Price lists', 'Sales orders', 'Dues'],
  },
  {
    id: 'distributors',
    name: 'Distributors',
    text: 'Goods in several godowns and on the road, and orders that leave in parts.',
    pages: ['Transfers', 'Delivery challans', 'E-way bills'],
  },
  {
    id: 'manufacturing',
    name: 'Small factories',
    text: 'Order raw material, check it in, and keep track of what is out for job work.',
    pages: ['Purchase orders', 'Goods received', 'Job work'],
  },
  {
    id: 'hardware',
    name: 'Hardware and sanitary',
    text: 'Thousands of small items, sold by the piece, the box, the kilo or the metre.',
    pages: ['Categories and units', 'Suppliers', 'Import data'],
  },
  {
    id: 'electronics',
    name: 'Electronics and appliances',
    text: 'Costly goods, where one missing piece matters. Count often and trace every movement.',
    pages: ['Stock count', 'Stock history', 'Sales returns'],
  },
  {
    id: 'garments',
    name: 'Clothing and textiles',
    text: 'One design in many sizes and colours, each with its own stock.',
    pages: ['Products', 'Price lists', 'Stock count'],
  },
  {
    id: 'furniture',
    name: 'Furniture showrooms',
    text: 'Quote first. When the customer agrees, the quotation becomes an order, and then a bill.',
    pages: ['Quotations', 'Sales orders', 'Delivery challans'],
  },
  {
    id: 'mobile',
    name: 'Mobile phone shops',
    text: 'Quick bills at the counter, and a request to you when someone gives a big discount.',
    pages: ['Counter sale', 'Approvals', 'Payments'],
  },
  {
    id: 'pharma-general',
    name: 'Medicine and general stores',
    text: 'A warning 30 days before a batch expires. You can also stop expired stock from being sold.',
    pages: ['Batches and expiry', 'Goods received', 'Business rules'],
  },
  {
    id: 'other',
    name: 'Anything else you buy and sell',
    text: 'Set your own categories and units, and decide what each person on your staff may do.',
    pages: ['Categories and units', 'Staff', 'Import data'],
  },
];


export function IndustriesPage() {
  usePageSeo({
    title: 'Your trade | LedgerFlow',
    description:
      'How shops, wholesalers, distributors, small factories, hardware, clothing, furniture, medicine and mobile phone stores use LedgerFlow.',
    canonicalPath: '/industries',
  });

  return (
    <>
      <PageIntro title="Find your trade">
        The app is the same for everyone. These are the pages each trade opens most, so you know where to begin.
      </PageIntro>

      <div className={PAGE_WIDTH}>
        <ul className="border-t border-line-strong">
          {TRADES.map((t) => (
            <li
              key={t.id}
              id={t.id}
              className="scroll-mt-24 py-5 border-b border-line grid lg:grid-cols-[minmax(0,4fr)_minmax(0,5fr)_minmax(0,3fr)] gap-x-8 gap-y-2"
            >
              <h2 className="text-xl font-bold">{t.name}</h2>
              <p className="text-base text-ink-secondary max-w-[52ch]">{t.text}</p>
              <ul aria-label={`Pages for ${t.name}`} className="flex flex-wrap content-start gap-1.5">
                {t.pages.map((page) => (
                  <li key={page} className="px-2.5 py-0.5 rounded border border-line-strong text-brand text-sm font-semibold">
                    {page}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </div>

      <StartRow />
    </>
  );
}
