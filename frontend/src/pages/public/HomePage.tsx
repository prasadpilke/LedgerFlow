import { Plus } from 'lucide-react';
import { BillBook } from '../../components/public/BillBook';
import { RoleView } from '../../components/public/RoleView';
import { ButtonLink, PAGE_WIDTH, StartRow } from '../../components/public/ui';
import { usePageSeo } from '../../utils/seo';

const DAY: Array<{ time: string; who: string; what: string; page: string }> = [
  {
    time: '9:15',
    who: 'Stock manager',
    what: 'The delivery is here. Counts it in, notes two broken tiles, and the good ones are in stock.',
    page: 'Goods received',
  },
  {
    time: '11:00',
    who: 'Cashier',
    what: 'A walk-in customer. Scans the items, takes UPI, hands over the printed bill.',
    page: 'Counter sale',
  },
  {
    time: '1:30',
    who: 'Manager',
    what: 'A bill went out with a bigger discount than usual. Opens the request on the phone and answers it.',
    page: 'Approvals',
  },
  {
    time: '4:00',
    who: 'Stock manager',
    what: 'The shop is short of cement. Sends ten bags from the godown and sees them arrive.',
    page: 'Transfers',
  },
  {
    time: '6:30',
    who: 'Accountant',
    what: 'A builder pays by cheque. Enters it against the invoice, and the amount owed comes down.',
    page: 'Payments',
  },
  {
    time: '8:45',
    who: 'Owner',
    what: 'Home by now. Checks what was sold, what came in, and what to buy tomorrow.',
    page: 'Overview',
  },
];

const QUESTIONS = [
  {
    q: 'Do I need a password?',
    a: 'No. You and your staff log in with a mobile number and a one-time password. If you have an older email account it still works, and you can add your mobile number to it.',
  },
  {
    q: 'I am not registered for GST. Can I use it?',
    a: 'Yes. Leave the GSTIN empty and your bills are made without GST. Stock, payments and customer accounts work the same way.',
  },
  {
    q: 'How does it choose between CGST, SGST and IGST?',
    a: 'It compares your state with the place of supply on the bill. The same state gives CGST and SGST, another state gives IGST. The rate comes from the product, and GST is added on top of your price.',
  },
  {
    q: 'How does the customer get the bill?',
    a: 'Print it, or press the WhatsApp button. WhatsApp opens with a message and a private link, and you press send. Your customer can read and save the bill without an account. The link works for 30 days.',
  },
  {
    q: 'Does it make e-invoices and e-way bills?',
    a: 'It checks the bill and makes the file for the government portal. You upload the file there, then save the number you get back on the bill.',
  },
  {
    q: 'I have two businesses. Do I need two logins?',
    a: 'One login is enough. Add the second business and switch between them at the top of the screen. Customers, bills, staff and reports stay separate. You can share a warehouse between them if you want to.',
  },
  {
    q: 'Can I bring my existing lists?',
    a: 'Yes. Products, customers, suppliers and opening stock can come from a CSV file. You see any mistakes before anything is saved.',
  },
];

/** The front page of the website. */
export function HomePage() {
  usePageSeo({
    title: 'LedgerFlow | Billing, stock and accounts for Indian businesses',
    description:
      'Write the bill once and stock, GST and customer dues are filled in. Billing, purchases, stock, payments and staff logins for shops, wholesalers and small factories.',
    canonicalPath: '/',
  });

  return (
    <>
      <section className={`${PAGE_WIDTH} pt-10 lg:pt-16 pb-14 lg:pb-20 grid lg:grid-cols-[minmax(0,10fr)_minmax(0,13fr)] gap-10 lg:gap-14 items-center`}>
        <div>
          <h1 className="lf-display">Write the bill once. Stock, GST and dues fill in themselves.</h1>
          <p className="mt-5 text-lg text-ink-secondary max-w-[46ch]">
            LedgerFlow keeps the billing, stock and accounts of a shop, a wholesaler or a small factory in one book.
            Everyone on your staff logs in with their own mobile number and sees only their own work.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <ButtonLink to="/register">Start free</ButtonLink>
            <ButtonLink to="/why-ledgerflow" secondary>
              See how it works
            </ButtonLink>
          </div>
        </div>
        <BillBook />
      </section>

      <section className="bg-surface border-y border-line">
        <div className={`${PAGE_WIDTH} py-14 lg:py-20`}>
          <h2 className="text-3xl font-bold">One day in the shop</h2>
          <p className="mt-2 text-base text-ink-secondary max-w-[60ch]">
            Five people, one set of numbers. Whatever one of them saves, the others see at once.
          </p>
          <ol className="mt-8 border-t border-line">
            {DAY.map((d) => (
              <li
                key={d.time}
                className="grid grid-cols-[76px_minmax(0,1fr)] lg:grid-cols-[104px_170px_minmax(0,1fr)_170px] border-b border-line"
              >
                <span className="row-span-3 lg:row-span-1 pr-3 py-4 font-display text-xl font-bold text-brand">{d.time}</span>
                <span className="px-4 pt-4 lg:py-4 text-base font-semibold">{d.who}</span>
                <span className="px-4 lg:py-4 text-base text-ink-secondary">{d.what}</span>
                <span className="px-4 pb-4 lg:py-4 text-sm lg:text-base font-semibold text-brand lg:text-right">{d.page}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className={`${PAGE_WIDTH} py-14 lg:py-20`}>
        <h2 className="text-3xl font-bold">Everyone gets a smaller app</h2>
        <p className="mt-2 mb-6 text-base text-ink-secondary max-w-[62ch]">
          Pick a job to see the menu that person gets. You can change it for each person, page by page.
        </p>
        <RoleView />
      </section>

      <section className="bg-surface border-y border-line">
        <div className={`${PAGE_WIDTH} py-14 lg:py-20 grid lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] gap-x-14 gap-y-6`}>
          <h2 className="text-3xl font-bold">Before you start</h2>
          <div className="border-t border-line">
            {QUESTIONS.map((item) => (
              <details key={item.q} className="group border-b border-line">
                <summary className="py-4 flex items-center justify-between gap-6 cursor-pointer text-lg font-semibold list-none [&::-webkit-details-marker]:hidden hover:text-brand">
                  {item.q}
                  <Plus className="h-5 w-5 shrink-0 text-ink-secondary group-open:rotate-45 transition-transform" strokeWidth={1.75} />
                </summary>
                <p className="pb-5 pr-10 text-base text-ink-secondary max-w-[68ch]">{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <StartRow />
    </>
  );
}
