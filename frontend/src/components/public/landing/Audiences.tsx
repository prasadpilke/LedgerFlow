import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AUDIENCES, HOME_INDUSTRIES } from './content';
import { Reveal } from './motion';
import { Photo } from './Photo';
import { ArrowLink, SectionHeading, TabPanel, Tabs } from './ui';

export function Audiences() {
  const [active, setActive] = useState(AUDIENCES[0].id);
  return (
    <>
      <SectionHeading eyebrow="Industries We Serve" title="Built For Indian Businesses">
        GST, godowns, credit customers and staff at the counter: the daily work of a trading business, in one place.
      </SectionHeading>

      <Reveal>
        <Tabs idPrefix="audience" label="Business types" variant="underline" items={AUDIENCES} value={active} onChange={setActive} />
        <div className="grid pt-8">
          {AUDIENCES.map(({ id, label, line, workflow, highlights, photo, alt, to, icon }) => (
            <TabPanel key={id} idPrefix="audience" id={id} active={active === id} collapse>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
                <Photo
                  id={photo}
                  alt={alt}
                  fallbackIcon={icon}
                  sizes="(min-width: 1024px) 480px, 100vw"
                  className="lg:col-span-5 aspect-[3/2] lg:aspect-auto lg:min-h-[380px] rounded-md"
                />
                <div className="lg:col-span-7">
                  <h3 className="text-xl sm:text-2xl font-semibold text-ink tracking-tight">{line}</h3>
                  <ol className="mt-6 border-t border-line">
                    {workflow.map((step, i) => (
                      <li key={step} className="flex gap-5 py-3.5 border-b border-line text-sm sm:text-base text-ink">
                        <span className="font-mono text-sm text-ink-secondary tabular-nums">{i + 1}</span>
                        {step}
                      </li>
                    ))}
                  </ol>
                  <div className="mt-6 flex flex-wrap items-center justify-between gap-4">
                    <p className="text-sm text-ink-secondary">{highlights.join(' · ')}</p>
                    <ArrowLink to={to}>LedgerFlow for {label}</ArrowLink>
                  </div>
                </div>
              </div>
            </TabPanel>
          ))}
        </div>
      </Reveal>

      <div className="mt-16 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
        <Reveal className="lg:col-span-4">
          <h3 className="text-xl font-semibold text-ink">Built for Inventory-Driven Teams</h3>
          <p className="mt-2 text-sm sm:text-base text-ink-secondary leading-relaxed">
            Clean operational tools adaptable across retail shops, wholesale distributors, warehouses, and trading
            businesses.
          </p>
          <ArrowLink to="/industries" className="mt-4">
            Explore all industries
          </ArrowLink>
        </Reveal>
        <Reveal className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 sm:gap-x-8 border-t border-line">
          {HOME_INDUSTRIES.map(({ name, desc, to }) => (
            <div key={name} className="border-b border-line">
              <Link
                to={to}
                className="lf-accent group h-full flex items-center justify-between gap-4 px-4 py-3.5 hover:bg-surface-bg transition-colors focus:outline-none focus-visible:bg-surface-bg"
              >
                <span>
                  <span className="block text-sm font-semibold text-ink group-hover:text-brand transition-colors">{name}</span>
                  <span className="block mt-0.5 text-xs text-ink-secondary leading-relaxed">{desc}</span>
                </span>
                <ArrowRight className="lf-arrow h-4 w-4 shrink-0 text-ink-muted group-hover:text-brand" strokeWidth={1.75} />
              </Link>
            </div>
          ))}
        </Reveal>
      </div>
    </>
  );
}
