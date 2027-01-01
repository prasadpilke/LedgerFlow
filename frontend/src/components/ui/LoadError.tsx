import { Button } from './Button';

/** Shown when something could not be fetched, so nobody mistakes a failure for a zero. */
export function LoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="p-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-status-errorBorder bg-status-errorBg text-sm text-status-errorText"
    >
      Some of this page could not be loaded.
      <Button size="sm" variant="secondary" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
