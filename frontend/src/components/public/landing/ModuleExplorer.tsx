import { useState } from 'react';
import { FEATURE_SECTIONS } from './content';
import { Reveal } from './motion';
import { ArrowLink, SectionLabel, TabPanel, Tabs } from './ui';

/** All feature groups. Every panel stays in the page, so search engines still read the full list. */
export function ModuleExplorer() {
  const [active, setActive] = useState(FEATURE_SECTIONS[0].id);
  return (
    <Reveal>
      <Tabs idPrefix="module" label="LedgerFlow modules" variant="underline" items={FEATURE_SECTIONS} value={active} onChange={setActive} />
      <div className="grid pt-10">
        {FEATURE_SECTIONS.map((sec) => (
          <TabPanel key={sec.id} idPrefix="module" id={sec.id} active={active === sec.id} collapse>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
              <div className="lg:col-span-4">
                <SectionLabel>{sec.eyebrow}</SectionLabel>
                <h2 className="mt-2.5 text-2xl sm:text-3xl font-semibold text-ink tracking-tight">{sec.title}</h2>
                <p className="mt-2.5 text-sm sm:text-base text-ink-secondary leading-relaxed">{sec.subtitle}</p>
                <ArrowLink to="/features" className="mt-4">
                  View module details
                </ArrowLink>
              </div>
              <ul className="lg:col-span-8 border-t border-line">
                {sec.cards.map(({ title, description, icon: Icon }) => (
                  <li
                    key={title}
                    className="lf-accent grid grid-cols-[auto_1fr] sm:grid-cols-[auto_13rem_1fr] gap-x-4 gap-y-1 px-4 py-3.5 border-b border-line hover:bg-surface transition-colors"
                  >
                    <Icon className="h-5 w-5 mt-0.5 text-brand" strokeWidth={1.75} />
                    <h3 className="text-sm sm:text-base font-semibold text-ink">{title}</h3>
                    <p className="col-start-2 sm:col-start-3 text-sm text-ink-secondary leading-relaxed">{description}</p>
                  </li>
                ))}
              </ul>
            </div>
          </TabPanel>
        ))}
      </div>
    </Reveal>
  );
}
