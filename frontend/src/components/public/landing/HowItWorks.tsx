import { CheckCircle2, MessageCircle } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { Reveal, useInView } from './motion';
import { SectionHeading } from './ui';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-ink-secondary mb-1">{label}</p>
      <p className="h-10 px-3 flex items-center rounded-md border border-line bg-surface text-sm text-ink">{value}</p>
    </div>
  );
}

const STEPS: Array<{ title: string; text: string; visual: ReactNode }> = [
  {
    title: 'Log in with your mobile',
    text: 'Enter your number and the one-time password. There is no form to fill and no password to remember.',
    visual: (
      <>
        <Row label="Mobile number" value="+91 98765 43210" />
        <div>
          <p className="text-xs text-ink-secondary mb-1">One-time password</p>
          <div className="grid grid-cols-6 gap-2">
            {[...'482913'].map((digit, i) => (
              <span
                key={i}
                className="h-11 flex items-center justify-center rounded border border-line-strong bg-surface text-lg font-semibold text-ink tabular-nums"
              >
                {digit}
              </span>
            ))}
          </div>
        </div>
      </>
    ),
  },
  {
    title: 'Set up your business',
    text: 'Add the business name and type. Put in your GSTIN if you have one; your state is read from it.',
    visual: (
      <>
        <Row label="Business name" value="Shree Hardware" />
        <div className="grid grid-cols-2 gap-3">
          <Row label="Business type" value="Wholesale" />
          <Row label="State" value="Maharashtra" />
        </div>
        <Row label="GSTIN (optional)" value="27ABCDE1234F1Z5" />
      </>
    ),
  },
  {
    title: 'Bill and share',
    text: 'Add items, finalize the invoice and send it on WhatsApp. Stock and the customer balance update with it.',
    visual: (
      <div className="rounded-md border border-line bg-surface divide-y divide-line text-sm">
        <div className="p-3.5 flex justify-between gap-3">
          <span className="font-semibold text-ink">INV-2026-0142</span>
          <span className="inline-flex items-center gap-1.5 text-status-successText font-medium">
            <CheckCircle2 className="h-4 w-4" strokeWidth={1.75} />
            Finalized
          </span>
        </div>
        <div className="p-3.5 flex justify-between gap-3 text-ink-secondary">
          <span>Wireless Mouse × 24</span>
          <span className="font-semibold text-ink tabular-nums">₹21,240.00</span>
        </div>
        <div className="p-3.5 flex items-center gap-2 font-medium text-brand">
          <MessageCircle className="h-4 w-4" strokeWidth={1.75} />
          Sent to customer on WhatsApp
        </div>
      </div>
    ),
  },
];

/** Moves on by itself every 4 seconds while on screen, until the visitor picks a step. */
export function HowItWorks() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, false);
  const [active, setActive] = useState(0);
  const [auto, setAuto] = useState(true);
  const [hovered, setHovered] = useState(false);

  return (
    <>
      <SectionHeading eyebrow="Getting Started" title="How LedgerFlow Works">
        Three steps from your phone number to your first bill.
      </SectionHeading>
      <div ref={ref} onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
        <Reveal>
          <ol className="grid grid-cols-3">
            {STEPS.map(({ title }, i) => {
              const state = i < active ? 'done' : i > active ? 'waiting' : auto ? 'running' : 'held';
              return (
                <li key={title}>
                  <div className="h-0.5 bg-line-strong">
                    <div
                      data-testid={`step-progress-${i + 1}`}
                      data-state={state}
                      data-paused={hovered || !inView}
                      onAnimationEnd={() => setActive((i + 1) % STEPS.length)}
                      className="lf-progress h-full bg-brand"
                    />
                  </div>
                  <button
                    type="button"
                    aria-current={i === active ? 'step' : undefined}
                    onClick={() => {
                      setActive(i);
                      setAuto(false);
                    }}
                    className={`w-full h-full flex flex-col items-start pt-4 pb-2 pr-3 sm:pr-6 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40 ${
                      i === active ? 'text-brand' : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    <span className="block font-mono text-sm tabular-nums">0{i + 1}</span>
                    <span className="block mt-1 text-sm sm:text-lg font-semibold leading-snug">{title}</span>
                  </button>
                </li>
              );
            })}
          </ol>

          <div className="mt-10 grid">
            {STEPS.map(({ title, text, visual }, i) => (
              <div
                key={title}
                data-active={i === active}
                style={{ visibility: i === active ? 'visible' : 'hidden' }}
                className="lf-panel [grid-area:1/1] grid grid-cols-1 md:grid-cols-2 rounded-md border border-line bg-surface overflow-hidden"
              >
                <p className="p-6 sm:p-10 self-center text-lg sm:text-xl text-ink leading-relaxed">{text}</p>
                <div
                  aria-hidden="true"
                  className="p-6 sm:p-10 bg-brand-light border-t md:border-t-0 md:border-l border-line flex items-center justify-center"
                >
                  <div className="w-full max-w-sm space-y-4">{visual}</div>
                </div>
              </div>
            ))}
          </div>
        </Reveal>
      </div>
    </>
  );
}
