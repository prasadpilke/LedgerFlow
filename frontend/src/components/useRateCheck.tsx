import { useState } from 'react';
import { useToast } from '../providers/ToastProvider';
import { ConfirmDialog } from './ui/Modal';

/** Before a bill is saved: every line needs a rate, and a rate of 0 is asked about first. */
export function useRateCheck(question = 'Give this free?') {
  const { showToast } = useToast();
  const [free, setFree] = useState<{ names: string; save: () => void } | null>(null);

  const checkRates = (lines: Array<{ name: string; unitPrice: string }>, save: () => void) => {
    const missing = lines.find((l) => l.unitPrice.trim() === '');
    if (missing) {
      showToast('error', `Enter a rate for ${missing.name}`);
      return;
    }
    const names = lines.filter((l) => Number(l.unitPrice) === 0).map((l) => l.name);
    if (names.length > 0) setFree({ names: names.join(', '), save });
    else save();
  };

  const freeItemsDialog = (
    <ConfirmDialog
      open={Boolean(free)}
      onClose={() => setFree(null)}
      onConfirm={() => {
        free?.save();
        setFree(null);
      }}
      title={question}
      message={`The rate is 0 for: ${free?.names ?? ''}.`}
      confirmLabel="Yes, it is free"
      variant="primary"
    />
  );

  return { checkRates, freeItemsDialog };
}
