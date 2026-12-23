import { ArrowRight, Plus } from 'lucide-react';
import {
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ElementType,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { Link } from 'react-router-dom';
import { Reveal } from './motion';

const TONES = { white: 'bg-surface', light: 'bg-surface-bg', subtle: 'bg-surface-subtle' };

export function Section({
  tone,
  width = 'max-w-7xl',
  children,
}: {
  tone: keyof typeof TONES;
  width?: string;
  children: ReactNode;
}) {
  return (
    <section className={`py-16 lg:py-20 border-b border-line ${TONES[tone]}`}>
      <div className={`${width} mx-auto px-4 sm:px-6 lg:px-8`}>{children}</div>
    </section>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <p className="border-l-2 border-brand pl-3 text-xs font-mono uppercase tracking-[0.14em] text-ink-secondary">
      {children}
    </p>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  children,
  action,
}: {
  eyebrow: string;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <Reveal className="max-w-2xl mb-10">
      <SectionLabel>{eyebrow}</SectionLabel>
      <h2 className="mt-2.5 text-2xl sm:text-3xl font-semibold text-ink tracking-tight">{title}</h2>
      {children && <p className="mt-2.5 text-sm sm:text-base text-ink-secondary leading-relaxed">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </Reveal>
  );
}

/** Text link whose arrow slides forward on hover. */
export function ArrowLink({ children, className = '', ...props }: ComponentProps<typeof Link>) {
  return (
    <Link {...props} className={`inline-flex items-center gap-1.5 text-sm font-medium text-brand hover:underline ${className}`}>
      {children}
      <ArrowRight className="lf-arrow h-4 w-4" strokeWidth={1.75} />
    </Link>
  );
}

export interface TabItem {
  id: string;
  label: string;
  icon?: ElementType;
}

/**
 * Keyboard-friendly tabs (arrow keys, Home, End) with one navy bar that slides to the selected tab:
 * along the bottom for `underline`, down the left edge for `rail`.
 */
export function Tabs({
  idPrefix,
  label,
  items,
  value,
  onChange,
  variant,
  className = '',
}: {
  idPrefix: string;
  label: string;
  items: ReadonlyArray<TabItem>;
  value: string;
  onChange: (id: string) => void;
  variant: 'underline' | 'rail';
  className?: string;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [bar, setBar] = useState('');
  const rail = variant === 'rail';

  useLayoutEffect(() => {
    const list = listRef.current;
    const measure = () => {
      const tab = list?.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!list || !tab) return;
      const { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = tab;
      // The bar is 100px long before scaling: a 1px bar gets rounded on 125% displays and ends up too short.
      setBar(rail ? `translate(${x}px, ${y}px) scaleY(${h / 100})` : `translate(${x}px, ${y + h - 2}px) scaleX(${w / 100})`);
      // On a phone the row scrolls sideways: keep the selected tab in sight
      if (!rail && (x < list.scrollLeft || x + w > list.scrollLeft + list.clientWidth)) list.scrollLeft = x - 16;
    };
    measure();
    if (!list || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    list.querySelectorAll('[role="tab"]').forEach((tab) => observer.observe(tab));
    return () => observer.disconnect();
  }, [value, rail]);

  const onKeyDown = (e: KeyboardEvent) => {
    const index = items.findIndex((i) => i.id === value);
    const last = items.length - 1;
    const next = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowDown: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowUp: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    onChange(items[next].id);
    listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={`relative ${
        rail ? '' : 'flex gap-6 sm:gap-8 overflow-x-auto overflow-y-hidden border-b border-line [scrollbar-width:none]'
      } ${className}`}
    >
      {items.map(({ id, label: text, icon: Icon }) => {
        const selected = id === value;
        return (
          <button
            key={id}
            id={`${idPrefix}-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(id)}
            className={`flex items-center gap-2.5 text-sm text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40 ${
              rail ? 'w-full border-l-2 border-line pl-4 pr-3 py-3' : 'shrink-0 whitespace-nowrap py-3'
            } ${selected ? 'font-semibold text-brand' : 'font-medium text-ink-secondary hover:text-ink'}`}
          >
            {Icon && <Icon className="h-4 w-4 shrink-0" strokeWidth={1.75} />}
            {/* The hidden bold copy reserves its width, so selecting a tab never nudges the others */}
            <span className="grid">
              <span className="[grid-area:1/1]">{text}</span>
              <span aria-hidden="true" data-label={text} className="[grid-area:1/1] invisible h-0 overflow-hidden font-semibold before:content-[attr(data-label)]" />
            </span>
          </button>
        );
      })}
      <span
        aria-hidden="true"
        className={`lf-indicator absolute left-0 top-0 origin-top-left bg-brand pointer-events-none ${rail ? 'w-0.5 h-[100px]' : 'w-[100px] h-0.5'}`}
        style={{ transform: bar || 'scale(0)' }}
      />
    </div>
  );
}

/** Put panels in a `grid` parent: they share one cell, which keeps the height of the tallest. */
export function TabPanel({
  idPrefix,
  id,
  active,
  children,
  collapse = false,
  className = '',
}: {
  idPrefix: string;
  id: string;
  active: boolean;
  children: ReactNode;
  /** On small screens drop hidden panels, where the tallest would leave a large gap. */
  collapse?: boolean;
  className?: string;
}) {
  return (
    <div
      role="tabpanel"
      id={`${idPrefix}-panel-${id}`}
      aria-labelledby={`${idPrefix}-tab-${id}`}
      data-active={active}
      style={{ visibility: active ? 'visible' : 'hidden' }}
      className={`lf-panel [grid-area:1/1] min-w-0 ${collapse && !active ? 'max-lg:hidden' : ''} ${className}`}
    >
      {children}
    </div>
  );
}

/** Full-width rows with one open at a time. */
export function Accordion<T>({
  idPrefix,
  items,
  renderTitle,
  renderBody,
  tone = 'light',
}: {
  idPrefix: string;
  items: ReadonlyArray<T>;
  renderTitle: (item: T) => ReactNode;
  renderBody: (item: T) => ReactNode;
  tone?: 'light' | 'navy';
}) {
  const [open, setOpen] = useState<number | null>(0);
  const navy = tone === 'navy';
  const line = navy ? 'border-[#223A52]' : 'border-line';
  return (
    <Reveal className={`border-t ${line}`}>
      {items.map((item, i) => {
        const expanded = open === i;
        return (
          <div key={i} className={`border-b ${line}`}>
            <h3>
              <button
                type="button"
                id={`${idPrefix}-q-${i}`}
                aria-expanded={expanded}
                aria-controls={`${idPrefix}-a-${i}`}
                onClick={() => setOpen(expanded ? null : i)}
                className={`w-full flex items-center justify-between gap-6 py-5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset ${
                  navy
                    ? 'text-[#EDF2F6] hover:text-[#FFFFFF] focus-visible:ring-[#8FB5CF]'
                    : 'lf-accent px-4 -mx-4 w-[calc(100%+2rem)] text-ink hover:text-brand focus-visible:ring-brand/40'
                }`}
              >
                {renderTitle(item)}
                <Plus
                  className={`h-5 w-5 shrink-0 transition-transform duration-200 motion-reduce:transition-none ${
                    expanded ? 'rotate-45' : ''
                  } ${navy ? 'text-[#8FB5CF]' : 'text-ink-secondary'}`}
                  strokeWidth={1.75}
                />
              </button>
            </h3>
            <div className="lf-disclosure" data-open={expanded}>
              <div
                id={`${idPrefix}-a-${i}`}
                role="region"
                aria-labelledby={`${idPrefix}-q-${i}`}
                style={{ visibility: expanded ? 'visible' : 'hidden', opacity: expanded ? 1 : 0 }}
                className="min-h-0 overflow-hidden"
              >
                {renderBody(item)}
              </div>
            </div>
          </div>
        );
      })}
    </Reveal>
  );
}

/** One choice out of a few, inside a preview. */
export function Choice<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-ink-secondary">{label}</p>
      <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={o.value === value}
            onClick={() => onChange(o.value)}
            className={`h-9 px-3 rounded border text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${
              o.value === value
                ? 'border-brand bg-brand-light text-brand font-medium'
                : 'border-line bg-surface text-ink-secondary hover:border-line-strong hover:text-ink'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Stepper({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
}) {
  const button =
    'h-9 w-9 text-lg leading-none text-ink hover:bg-surface-subtle disabled:opacity-40 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand/40';
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex items-center rounded border border-line-strong bg-surface overflow-hidden"
    >
      <button type="button" aria-label={`Decrease ${label}`} disabled={value - step < min} onClick={() => onChange(value - step)} className={button}>
        −
      </button>
      <output className="w-10 text-center text-sm font-semibold text-ink tabular-nums">{value}</output>
      <button type="button" aria-label={`Increase ${label}`} disabled={value + step > max} onClick={() => onChange(value + step)} className={button}>
        +
      </button>
    </div>
  );
}
