import { ArrowRight } from 'lucide-react';
import { useState } from 'react';
import { WORKFLOW_NODES } from './content';
import { Reveal } from './motion';
import { SectionHeading } from './ui';

export function WorkflowStepper() {
  const [active, setActive] = useState(0);
  const node = WORKFLOW_NODES[active];
  const next = WORKFLOW_NODES[active + 1];
  return (
    <>
      <SectionHeading eyebrow="Workflow Architecture" title="One Connected Business Workflow.">
        Transactions flow across procurement, warehousing, sales billing, payments, and reporting on one shared
        organization ledger.
      </SectionHeading>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
        <Reveal className="lg:col-span-7 border-t border-line">
          {WORKFLOW_NODES.map(({ label, note, icon: Icon }, i) => (
            <div key={label} className="border-b border-line">
              <button
                type="button"
                aria-current={i === active ? 'step' : undefined}
                onClick={() => setActive(i)}
                className={`lf-accent w-full flex items-center gap-4 px-4 py-3.5 text-left transition-colors focus:outline-none ${
                  i === active ? 'bg-brand-light' : 'hover:bg-surface-bg'
                }`}
              >
                <Icon className="h-5 w-5 shrink-0 text-brand" strokeWidth={1.75} />
                <span className="flex-1 sm:flex sm:items-baseline sm:justify-between gap-4">
                  <span className="block text-sm sm:text-base font-semibold text-ink">{label}</span>
                  <span className="block text-xs sm:text-sm text-ink-secondary">{note}</span>
                </span>
              </button>
            </div>
          ))}
        </Reveal>
        <div className="lg:col-span-5 lg:self-center border-l-2 border-brand pl-6 min-h-[170px]">
          <div key={active} aria-live="polite" className="lf-swap">
            <h3 className="text-xl font-semibold text-ink">{node.label}</h3>
            <p className="mt-2 text-base text-ink-secondary leading-relaxed">{node.detail}</p>
          </div>
          <button
            type="button"
            onClick={() => setActive(next ? active + 1 : 0)}
            className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline"
          >
            {next ? `Next step: ${next.label}` : 'Back to the start'}
            <ArrowRight className="lf-arrow h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>
    </>
  );
}
