import { CalendarClock } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { formatDate, todayIso } from '../utils/format';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { Modal } from './ui/Modal';

/** What stands on the packs of goods that expire. */
export interface PackDates {
  expiryDate: string;
  batchNumber: string;
  manufacturingDate: string;
}

export const NO_DATES: PackDates = { expiryDate: '', batchNumber: '', manufacturingDate: '' };

/** The dates as the server takes them: what was left blank is left out. */
export const packPayload = (d: PackDates) => ({
  expiryDate: d.expiryDate || undefined,
  batchNumber: d.batchNumber || undefined,
  manufacturingDate: d.manufacturingDate || undefined,
});

function packProblem(d: PackDates, dateNeeded: boolean): Partial<Record<keyof PackDates, string>> {
  return {
    ...(!d.expiryDate && dateNeeded && { expiryDate: 'Enter the date printed on the pack' }),
    ...(d.expiryDate &&
      (d.expiryDate < '2000-01-01' || d.expiryDate > '2100-12-31') && { expiryDate: 'Check the year' }),
    ...(d.manufacturingDate && d.manufacturingDate > todayIso() && { manufacturingDate: 'This day is still to come' }),
    ...(d.manufacturingDate &&
      d.expiryDate &&
      d.manufacturingDate > d.expiryDate && { manufacturingDate: 'After the day it expires' }),
  };
}

/** Asks for the expiry date of goods that come in, with the batch no. and the day they were made. */
export function ExpiryPopup({
  open,
  onClose,
  onSave,
  product,
  about,
  value,
  title = 'When does it expire?',
  dateNeeded = true,
  saveLabel = 'Save date',
  isSaving = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  onSave: (dates: PackDates) => void;
  product: string;
  /** The quantity, or anything else that says which goods are meant. */
  about?: string;
  value: PackDates;
  title?: string;
  dateNeeded?: boolean;
  saveLabel?: string;
  isSaving?: boolean;
  /** Questions that belong to the same goods, above the dates. */
  children?: ReactNode;
}) {
  const [dates, setDates] = useState(value);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDates(value);
    setTried(false);
  }, [open, product]);

  const problem = packProblem(dates, dateNeeded);
  const shown = tried ? problem : {};
  const expired = Boolean(dates.expiryDate) && !problem.expiryDate && dates.expiryDate < todayIso();
  const set = (change: Partial<PackDates>) => setDates((d) => ({ ...d, ...change }));

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          // The popup can stand on another form, which must not be sent as well.
          e.stopPropagation();
          setTried(true);
          if (Object.keys(problem).length === 0) onSave(dates);
        }}
      >
        <p className="text-sm text-ink-secondary">
          <span className="font-semibold text-ink">{product}</span>
          {about && `, ${about}`}
        </p>
        {children}
        <Input
          label={dateNeeded ? 'Expires on' : 'Expires on (optional)'}
          type="date"
          required={dateNeeded}
          value={dates.expiryDate}
          error={shown.expiryDate}
          onChange={(e) => set({ expiryDate: e.target.value })}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Batch no. (optional)"
            maxLength={100}
            placeholder="As printed on the pack"
            value={dates.batchNumber}
            onChange={(e) => set({ batchNumber: e.target.value })}
          />
          <Input
            label="Made on (optional)"
            type="date"
            max={todayIso()}
            value={dates.manufacturingDate}
            error={shown.manufacturingDate}
            onChange={(e) => set({ manufacturingDate: e.target.value })}
          />
        </div>
        {expired && (
          <p
            role="alert"
            className="rounded-md border border-status-warningBorder bg-status-warningBg px-3 py-2 text-sm text-status-warningText"
          >
            This date has passed, so look at the pack again. Expired goods are kept out of sales.
          </p>
        )}
        <div className="flex justify-end gap-2.5 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" isLoading={isSaving}>
            {saveLabel}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Shows the dates of a line, or that they are missing, and opens the popup. */
export function ExpiryMark({
  value,
  product,
  missing = 'Expiry date needed',
  onOpen,
}: {
  value: PackDates;
  product: string;
  /** What to say while there is no date. */
  missing?: string;
  onOpen: () => void;
}) {
  const expired = value.expiryDate && value.expiryDate < todayIso();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span
        className={`inline-flex items-center gap-1.5 ${
          expired || !value.expiryDate ? 'font-medium text-status-warningText' : 'text-ink'
        }`}
      >
        <CalendarClock className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden />
        {value.expiryDate
          ? `${expired ? 'Expired' : 'Expires'} ${formatDate(value.expiryDate)}${
              value.batchNumber ? `, batch ${value.batchNumber}` : ''
            }`
          : missing}
      </span>
      <Button
        type="button"
        size="sm"
        variant={value.expiryDate ? 'ghost' : 'secondary'}
        onClick={onOpen}
        aria-label={`${value.expiryDate ? 'Change' : 'Enter'} the expiry date of ${product}`}
      >
        {value.expiryDate ? 'Change' : 'Enter date'}
      </Button>
    </div>
  );
}
