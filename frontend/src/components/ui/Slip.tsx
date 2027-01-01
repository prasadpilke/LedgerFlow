import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef, type ReactNode, type Ref } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'react-router-dom';

/** Where AppLayout puts an open slip. While there is one, styles/index.css hides the page it came from. */
export const SLIP_SLOT = 'slip-slot';

const WIDTHS = { normal: 'lg:max-w-[56rem]', wide: 'lg:max-w-[70rem]', full: '' };

const FIRST_FIELD = 'input:not([type="hidden"]):not([type="file"]):not([tabindex="-1"]), textarea, [role="combobox"]';

/** An open slip is one step in the browser's history, so Back closes it and stays on the page. */
function historyStep(): number {
  return (window.history.state as { slip?: number } | null)?.slip ?? 0;
}

function historyKey(): string | undefined {
  return (window.history.state as { key?: string } | null)?.key;
}

/** The step back of a slip that has just closed. The next slip takes the step over when it opens at once. */
let stepBack = 0;

interface SlipSheetProps {
  title: string;
  /** One line on what the form is for, or what it needs. */
  hint?: string;
  /** What goes on the counterfoil. An empty value shows as a blank line to be filled in. */
  facts?: Array<{ label: string; value: ReactNode }>;
  /** A saved record, not a form: its facts are shown on phones too. */
  reading?: boolean;
  width?: keyof typeof WIDTHS;
  onBack?: () => void;
  ref?: Ref<HTMLElement>;
  children: ReactNode;
}

/**
 * A white form with a navy counterfoil, which keeps the title and writes down the main facts, like the stub
 * of a cheque book. A page that is one long form uses it directly.
 */
export function SlipSheet({
  title,
  hint,
  facts = [],
  reading = false,
  width = 'normal',
  onBack,
  ref,
  children,
}: SlipSheetProps) {
  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={title}
      className={`-mx-4 sm:-mx-6 -mt-5 sm:-mt-6 lg:mx-auto lg:mt-0 ${WIDTHS[width]} lg:flex outline-none no-print lf-page-in`}
    >
      <div className="shrink-0 lg:w-72 px-4 sm:px-6 pt-3 pb-5 lg:pt-5 lg:pb-8 bg-bar text-bar-on lg:rounded-l-lg">
        <div className="lg:sticky lg:top-36">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="h-10 -ml-2 px-2 inline-flex items-center gap-1.5 rounded-md text-sm font-semibold text-bar-muted hover:text-bar-on focus-visible:outline-current transition-colors"
            >
              <ArrowLeft className="h-4 w-4" strokeWidth={2} />
              Back
            </button>
          )}
          <h1 className="mt-1 text-2xl font-bold text-bar-on break-words">{title}</h1>
          {hint && <p className="mt-1.5 text-sm text-bar-muted">{hint}</p>}
          {facts.length > 0 && (
            <dl className={`mt-6 space-y-4 ${reading ? '' : 'hidden lg:block'}`}>
              {facts.map((f) => (
                <div key={f.label} className="border-b border-bar-muted/40 pb-1.5">
                  <dt className="text-xs text-bar-muted">{f.label}</dt>
                  <dd className="min-h-6 text-base font-semibold break-words">{f.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>
      <div className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 bg-surface lg:border lg:border-l-0 lg:border-line lg:rounded-r-lg shadow-card">
        {children}
      </div>
    </section>
  );
}

/**
 * Every form, and every record that has no page of its own. It takes the place of the page, so it never
 * covers anything.
 */
export function Slip({
  open,
  onClose,
  children,
  ...sheetProps
}: Omit<SlipSheetProps, 'onBack' | 'ref'> & { open: boolean; onClose: () => void }) {
  const { key } = useLocation();
  const sheet = useRef<HTMLElement>(null);
  const openedAt = useRef<string | undefined>(undefined);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const pressed = document.activeElement as HTMLElement | null;
    const { pathname } = window.location;
    const { scrollY } = window;
    window.scrollTo(0, 0);
    // A phone would open its keyboard over the form, so there only the title is read out.
    const field = window.matchMedia?.('(pointer: fine)').matches
      ? sheet.current?.querySelector<HTMLElement>(FIRST_FIELD)
      : null;
    (field ?? sheet.current)?.focus({ preventScroll: true });

    const takesOver = stepBack !== 0 && historyStep() > 0;
    window.clearTimeout(stepBack);
    stepBack = 0;
    const step = takesOver ? historyStep() : historyStep() + 1;
    openedAt.current = historyKey();
    if (!takesOver) window.history.pushState({ ...window.history.state, slip: step }, '');
    const onPop = () => {
      if (historyStep() < step) close.current();
    };
    window.addEventListener('popstate', onPop);

    return () => {
      window.removeEventListener('popstate', onPop);
      stepBack = window.setTimeout(() => {
        stepBack = 0;
        // Closed with a button. A form that went on to another page has already left this step.
        if (historyStep() === step) window.history.back();
        window.requestAnimationFrame(() => {
          if (window.location.pathname !== pathname) return;
          window.scrollTo(0, scrollY);
          pressed?.focus({ preventScroll: true });
        });
      });
    };
  }, [open]);

  // Pressing the page's own link in the menu means "back to the page".
  useEffect(() => {
    if (open && historyKey() !== openedAt.current) close.current();
  }, [open, key]);

  if (!open) return null;

  return createPortal(
    <SlipSheet ref={sheet} onBack={onClose} {...sheetProps}>
      {children}
    </SlipSheet>,
    document.getElementById(SLIP_SLOT) ?? document.body,
  );
}

/** Cancel and save. They stay in view while a long form is scrolled. Place it last inside the form. */
export function SlipFooter({ children }: { children: ReactNode }) {
  return (
    <div className="lf-slip-foot sticky bottom-0 z-10 !mt-7 -mx-4 sm:-mx-6 lg:-mx-8 !-mb-4 sm:!-mb-6 lg:!-mb-8 px-4 sm:px-6 lg:px-8 py-4 bg-surface border-t border-line lg:rounded-br-md flex flex-wrap justify-end gap-2">
      {children}
    </div>
  );
}
