/** Switches between views of the same page. */
export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  className = '',
}: {
  label: string;
  tabs: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div role="tablist" aria-label={label} className={`flex flex-wrap gap-x-1 border-b border-line ${className}`}>
      {tabs.map((t) => {
        const selected = t.id === value;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(t.id)}
            className={`h-11 px-4 border-b-2 text-sm font-semibold whitespace-nowrap transition-colors focus-visible:outline-offset-[-3px] ${
              selected
                ? 'border-brand text-brand'
                : 'border-transparent text-ink-secondary hover:text-brand hover:border-line-strong'
            }`}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

/** A small set of either/or choices shown side by side, such as Cash / UPI / Card. */
export function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
  className = '',
}: {
  label: string;
  options: ReadonlyArray<{ id: T; label: string }>;
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={`flex rounded-md border border-line-strong overflow-hidden ${className}`}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          onClick={() => onChange(o.id)}
          className={`flex-1 h-10 px-3 text-sm font-semibold whitespace-nowrap border-l border-line-strong first:border-l-0 transition-colors focus-visible:outline-offset-[-2px] ${
            o.id === value ? 'bg-brand text-brand-on shadow-button' : 'bg-surface text-ink hover:bg-brand-light'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
