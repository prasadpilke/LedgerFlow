import { useEffect, useState } from 'react';
import { Input } from './Input';

/**
 * Keeps what is being typed to itself, and passes on only whole dates: while the year is typed, the
 * box holds years such as 0002.
 */
function DateBox({
  label,
  value,
  canBeEmpty,
  onChange,
}: {
  label: string;
  value: string;
  canBeEmpty: boolean;
  onChange: (value: string) => void;
}) {
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);

  return (
    <Input
      type="date"
      aria-label={label}
      value={typed}
      onChange={(e) => {
        const next = e.target.value;
        setTyped(next);
        if (next >= '1900' || (next === '' && canBeEmpty)) onChange(next);
      }}
      onBlur={() => setTyped(value)}
    />
  );
}

/** From and to dates, side by side. When one passes the other, the other one moves along. */
export function DateRange({
  from,
  to,
  onChange,
  canBeEmpty = false,
}: {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  /** An empty box means "no limit on this side". */
  canBeEmpty?: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <DateBox
        label="From"
        value={from}
        canBeEmpty={canBeEmpty}
        onChange={(next) => onChange(next, to && next > to ? next : to)}
      />
      <span className="text-sm text-ink-secondary">to</span>
      <DateBox
        label="To"
        value={to}
        canBeEmpty={canBeEmpty}
        onChange={(next) => onChange(next && from > next ? next : from, next)}
      />
    </div>
  );
}
