import { Building2, MessageCircle, ReceiptIndianRupee, ShieldCheck, Warehouse } from 'lucide-react';
import { useState } from 'react';
import { BusinessSwitcherPreview, GodownPreview, GstPreview, StaffAccessPreview, WhatsAppPreview } from './previews';
import { Reveal } from './motion';
import { SectionHeading, TabPanel, Tabs } from './ui';

const FEATURES = [
  {
    id: 'businesses',
    label: 'Multi-Business Isolation',
    icon: Building2,
    title: 'Every business keeps its own books',
    text: 'Switch between your firms from the top of the screen. Products, customers, invoices and staff change with it.',
    points: ['One login for all your businesses', 'Separate invoice numbers, stock and reports'],
    Preview: BusinessSwitcherPreview,
  },
  {
    id: 'godowns',
    label: 'Multi-Warehouse Stock',
    icon: Warehouse,
    title: 'Know what is lying in which godown',
    text: 'Move stock between locations in two steps, dispatch and receive, so nothing goes missing on the way.',
    points: ['Balance for each warehouse and branch', 'Cancel a transfer and the stock returns'],
    Preview: GodownPreview,
  },
  {
    id: 'gst',
    label: 'Fast GST Billing',
    icon: ReceiptIndianRupee,
    title: 'Pick the customer and item. The tax is done.',
    text: 'Place of supply decides CGST and SGST or IGST. HSN code and rate come from the product.',
    points: ['Prices with or without tax', 'GST and non-GST bills'],
    Preview: GstPreview,
  },
  {
    id: 'staff',
    label: 'Granular Staff RBAC',
    icon: ShieldCheck,
    title: 'Staff see their work, not your margins',
    text: 'Start from a ready role, then switch any single permission on or off for each person.',
    points: ['Separate view, create, edit and delete', 'Different access in each business'],
    Preview: StaffAccessPreview,
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp PDF Share',
    icon: MessageCircle,
    title: 'Send the bill before the customer leaves',
    text: 'The message, amount and PDF link are filled in for you. Customers open it without an account.',
    points: ['Private link for each document', 'Invoices, quotations, receipts and more'],
    Preview: WhatsAppPreview,
  },
];

export function FeatureTabs() {
  const [active, setActive] = useState(FEATURES[0].id);
  return (
    <>
      <SectionHeading eyebrow="Try It Here" title="See How Each Part Works">
        These are small working models with sample data. Change something and watch what happens.
      </SectionHeading>
      <Reveal className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
        <div className="lg:col-span-4">
          <Tabs idPrefix="feature" label="LedgerFlow features" variant="rail" items={FEATURES} value={active} onChange={setActive} />
        </div>
        <div className="lg:col-span-8 grid">
          {FEATURES.map(({ id, title, text, points, Preview }) => (
            <TabPanel key={id} idPrefix="feature" id={id} active={active === id} collapse>
              <h3 className="text-xl sm:text-2xl font-semibold text-ink tracking-tight">{title}</h3>
              <p className="mt-2 text-sm sm:text-base text-ink-secondary leading-relaxed max-w-xl">{text}</p>
              <p className="mt-2 mb-6 text-sm text-ink">{points.join(' · ')}</p>
              <div className="rounded-md border border-line bg-surface p-4 sm:p-6">
                <Preview />
              </div>
            </TabPanel>
          ))}
        </div>
      </Reveal>
    </>
  );
}
