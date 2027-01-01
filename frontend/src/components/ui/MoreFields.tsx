import { ChevronDown } from 'lucide-react';
import { useState } from 'react';

/** Fields most people can skip, behind one button. A mistake in one of them opens the lot. */
export function MoreFields({
  label,
  startOpen = false,
  hasError = false,
  children,
}: {
  /** What is inside, when a form has more than one of these. */
  label?: string;
  startOpen?: boolean;
  hasError?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(startOpen);
  const shown = open || hasError;
  return (
    <div className="border-t border-line pt-1">
      <button
        type="button"
        aria-expanded={shown}
        onClick={() => setOpen(!shown)}
        className="h-11 inline-flex items-center gap-1.5 text-sm font-semibold text-brand hover:underline underline-offset-4"
      >
        <ChevronDown className={`h-4 w-4 transition-transform ${shown ? 'rotate-180' : ''}`} strokeWidth={1.75} />
        {label ?? (shown ? 'Fewer details' : 'More details')}
      </button>
      {shown && <div className="pt-1 space-y-4">{children}</div>}
    </div>
  );
}
