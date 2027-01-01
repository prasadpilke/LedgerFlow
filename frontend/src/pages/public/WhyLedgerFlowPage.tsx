import { PAGE_WIDTH, PageIntro, StartRow } from '../../components/public/ui';
import { usePageSeo } from '../../utils/seo';

const CHAINS: Array<{ title: string; steps: Array<{ name: string; text: string }> }> = [
  {
    title: 'When you sell',
    steps: [
      { name: 'Quotation', text: 'Give a price. The customer has not said yes.' },
      { name: 'Sales order', text: 'They said yes. Send it all, or in parts.' },
      { name: 'Delivery challan', text: 'Goods leave now, the bill comes later.' },
      { name: 'Invoice', text: 'The bill, with GST worked out.' },
      { name: 'Payment', text: 'Cash, UPI, card, bank or cheque.' },
    ],
  },
  {
    title: 'When you buy',
    steps: [
      { name: 'Purchase order', text: 'Tell the supplier what you want.' },
      { name: 'Goods received', text: 'Count the delivery and note any damage.' },
      { name: 'Purchase bill', text: 'Enter what the supplier charged.' },
      { name: 'Payment', text: 'Pay in full or in parts.' },
    ],
  },
];

const NONE = 'No change';
/** Checked against the backend services: what each saved document really moves. */
const EFFECTS: Array<{ paper: string; stock: string; dues: string; gst: string }> = [
  { paper: 'Quotation, order or proforma', stock: NONE, dues: NONE, gst: NONE },
  { paper: 'Delivery challan', stock: 'Goes down', dues: NONE, gst: NONE },
  { paper: 'Invoice or counter bill', stock: 'Goes down, unless a challan already did it', dues: 'The customer owes you', gst: 'CGST and SGST, or IGST' },
  { paper: 'Payment from a customer', stock: NONE, dues: 'The customer owes you less', gst: NONE },
  { paper: 'Sales return', stock: 'Good pieces come back, damaged ones do not', dues: 'A credit note for the customer', gst: 'Goes down' },
  { paper: 'Goods received', stock: 'Goes up, without the damaged pieces', dues: NONE, gst: NONE },
  { paper: 'Purchase bill', stock: 'Goes up, unless the goods were already received', dues: 'You owe the supplier', gst: 'Adds to the GST you paid' },
  { paper: 'Payment to a supplier', stock: NONE, dues: 'You owe the supplier less', gst: NONE },
  { paper: 'Purchase return', stock: 'Goes down', dues: 'A debit note on the supplier', gst: 'Goes down' },
  { paper: 'Transfer', stock: 'Leaves one place, then arrives at the other', dues: NONE, gst: NONE },
  { paper: 'Stock count', stock: 'Corrected once the count is approved', dues: NONE, gst: NONE },
];

const SAFETY = [
  { name: 'Your business stays yours', text: 'Every record belongs to one business. On each request the server checks that you are a member of it.' },
  { name: 'A login for each person', text: 'A mobile number and a one-time password. It works for 5 minutes and stops after 5 wrong tries.' },
  { name: 'Access is checked every time', text: 'Hiding a button is not enough, so the server checks the permission again whenever someone reads or saves.' },
  { name: 'Stock changes are on record', text: 'Every change in stock is kept with its date and the paper it came from.' },
  { name: 'Closed months stay closed', text: 'Set a lock date. No bill, purchase, payment or journal entry can then be added or deleted up to that day.' },
  { name: 'Mistakes can be undone', text: 'Drafts, cancelled bills and vouchers you delete go to Trash. Bring one back when you need it.' },
];

export function WhyLedgerFlowPage() {
  usePageSeo({
    title: 'How it works | LedgerFlow',
    description:
      'Follow a sale and a purchase through LedgerFlow, and see what each document changes in your stock, dues and GST.',
    canonicalPath: '/why-ledgerflow',
  });

  return (
    <>
      <PageIntro title="You fill one paper at a time. The rest follows.">
        Work the way you do now. Each paper is made from the one before it, so nothing is typed twice. Start anywhere: many
        shops begin at the invoice.
      </PageIntro>

      <div className={`${PAGE_WIDTH} pb-14 lg:pb-20 space-y-8`}>
        {CHAINS.map((chain) => (
          <section key={chain.title}>
            <h2 className="mb-3 text-xl font-bold">{chain.title}</h2>
            <ol className="flex flex-col lg:flex-row bg-bar text-bar-on">
              {chain.steps.map((step) => (
                <li
                  key={step.name}
                  className="flex-1 px-5 py-4 border-bar-muted/60 max-lg:[&+&]:border-t-[1.5px] lg:[&+&]:border-l-[1.5px]"
                >
                  <h3 className="font-display text-base font-bold text-bar-on">{step.name}</h3>
                  <p className="mt-0.5 text-sm">{step.text}</p>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>

      <section className="bg-surface border-y border-line">
        <div className={`${PAGE_WIDTH} py-14 lg:py-20`}>
          <h2 className="text-3xl font-bold">What each paper changes</h2>
          <p className="mt-2 text-base text-ink-secondary max-w-[60ch]">
            If something in your numbers looks wrong, start here.
          </p>
          <div className="mt-6 border border-line-strong">
            <table className="lf-table w-full text-left border-collapse">
              <thead className="border-b border-line-strong text-sm">
                <tr>
                  {['You save', 'Stock', 'Who owes whom', 'GST'].map((h) => (
                    <th key={h} scope="col" className="px-4 py-3 font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {EFFECTS.map((e) => (
                  <tr key={e.paper}>
                    <td className="px-4 py-3 text-base font-semibold text-brand">{e.paper}</td>
                    {[
                      ['Stock', e.stock],
                      ['Who owes whom', e.dues],
                      ['GST', e.gst],
                    ].map(([label, text]) => (
                      <td key={label} data-label={label} className={`px-4 py-3 text-base ${text === NONE ? 'text-ink-muted' : 'text-ink'}`}>
                        {text}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section id="security" className={`${PAGE_WIDTH} scroll-mt-24 pt-14 lg:pt-20`}>
        <h2 className="text-3xl font-bold">How your books are kept safe</h2>
        <dl className="mt-6 grid sm:grid-cols-2 lg:grid-cols-3 gap-x-10 border-t border-line">
          {SAFETY.map((s) => (
            <div key={s.name} className="py-4 border-b border-line">
              <dt className="text-base font-semibold text-ink">{s.name}</dt>
              <dd className="text-base text-ink-secondary">{s.text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <StartRow />
    </>
  );
}
