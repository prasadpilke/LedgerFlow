import type React from 'react';
import { Plus } from 'lucide-react';
import { Button } from './Button';

/** The rows of a form that can hold any number of items, such as an order. */
export function Lines({
  title = 'Items',
  addLabel = 'Add another item',
  onAdd,
  children,
}: {
  title?: string;
  addLabel?: string;
  onAdd: () => void;
  children: React.ReactNode;
}) {
  return (
    <section>
      <h3 className="mb-1 text-sm font-semibold text-ink">{title}</h3>
      <div className="border border-line rounded-md divide-y divide-line">{children}</div>
      <Button type="button" size="sm" variant="ghost" className="mt-1" onClick={onAdd}>
        <Plus className="h-4 w-4" />
        {addLabel}
      </Button>
    </section>
  );
}

/**
 * One row. On a wide screen the labels of the first row stand above the whole column, so later rows
 * only say them to screen readers. On a phone, and in rows too long for one line, every row shows
 * its own.
 */
export function Line({
  number,
  onRemove,
  long = false,
  children,
}: {
  number: number;
  /** Leave out while this is the only row. */
  onRemove?: () => void;
  long?: boolean;
  children: React.ReactNode;
}) {
  const labelled = long || number === 1;
  return (
    <div className={`p-3 flex flex-wrap items-start gap-x-2 gap-y-3 ${labelled ? '' : 'sm:[&_label]:sr-only'}`}>
      {children}
      {onRemove && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className={`mt-7 ${labelled ? '' : 'sm:mt-1'}`}
          aria-label={`Remove item ${number}`}
          onClick={onRemove}
        >
          Remove
        </Button>
      )}
    </div>
  );
}

/** A field of a row. The wide one, usually the product, takes the space the others leave. */
export function LineField({
  size = 'number',
  children,
}: {
  size?: 'wide' | 'number' | 'stock' | 'money' | 'date';
  children: React.ReactNode;
}) {
  const widths = {
    wide: 'w-full sm:w-auto sm:flex-1 sm:min-w-[13rem]',
    number: 'w-24',
    stock: 'w-52',
    money: 'w-32',
    date: 'w-40',
  };
  return <div className={widths[size]}>{children}</div>;
}
