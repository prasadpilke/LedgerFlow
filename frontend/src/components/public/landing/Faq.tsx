import { FAQS } from './content';
import { Reveal } from './motion';
import { Accordion, SectionLabel } from './ui';

export function Faq() {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
      <Reveal className="lg:col-span-4">
        <SectionLabel>Questions</SectionLabel>
        <h2 className="mt-2.5 text-2xl sm:text-3xl font-semibold text-ink tracking-tight">Common Questions</h2>
        <p className="mt-2.5 text-sm sm:text-base text-ink-secondary leading-relaxed">
          What shop owners usually ask before they start.
        </p>
      </Reveal>
      <div className="lg:col-span-8">
        <Accordion
          idPrefix="faq"
          items={FAQS}
          renderTitle={({ q }) => <span className="text-base font-medium">{q}</span>}
          renderBody={({ a }) => (
            <p className="pb-6 pr-11 text-sm sm:text-base text-ink-secondary leading-relaxed max-w-2xl">{a}</p>
          )}
        />
      </div>
    </div>
  );
}
