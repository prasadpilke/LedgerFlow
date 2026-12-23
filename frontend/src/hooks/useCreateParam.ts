import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';

/** Runs `open` when the page is reached through a quick-create link (`?new=1`), then drops the flag. */
export function useCreateParam(open: () => void): void {
  const [params, setParams] = useSearchParams();
  const openRef = useRef(open);
  openRef.current = open;
  const requested = params.get('new') === '1';

  useEffect(() => {
    if (!requested) return;
    openRef.current();
    setParams(
      (prev) => {
        prev.delete('new');
        return prev;
      },
      { replace: true },
    );
  }, [requested, setParams]);
}
