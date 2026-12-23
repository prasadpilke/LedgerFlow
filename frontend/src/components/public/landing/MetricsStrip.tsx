import { useRef } from 'react';
import { METRICS } from './content';
import { AnimatedNumber, Reveal, useInView } from './motion';

export function MetricsStrip() {
  const ref = useRef<HTMLDivElement>(null);
  const visible = useInView(ref);
  return (
    <section aria-label="LedgerFlow at a glance" className="bg-surface border-b border-line">
      <div ref={ref} className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <Reveal className="grid grid-cols-2 lg:grid-cols-4">
          {METRICS.map(({ label, note, ...metric }, i) => (
            <div
              key={label}
              className={`py-7 lg:py-9 pr-4 border-line ${i % 2 ? 'border-l pl-5' : ''} ${i > 1 ? 'border-t lg:border-t-0' : ''} ${
                i === 2 ? 'lg:border-l lg:pl-5' : ''
              }`}
            >
              <p className="text-3xl lg:text-4xl font-semibold text-brand tracking-tight">
                {metric.value === undefined ? (
                  metric.text
                ) : (
                  <AnimatedNumber
                    value={metric.value}
                    play={visible}
                    format={(n) => `${metric.prefix ?? ''}${Math.round(n)}${metric.suffix ?? ''}`}
                  />
                )}
              </p>
              <p className="mt-1.5 text-sm font-semibold text-ink">{label}</p>
              <p className="text-xs sm:text-sm text-ink-secondary">{note}</p>
            </div>
          ))}
        </Reveal>
      </div>
    </section>
  );
}
