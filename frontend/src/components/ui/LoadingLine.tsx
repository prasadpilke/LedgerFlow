import { useIsFetching } from '@tanstack/react-query';
import { usePageLoading } from '../../lib/pageLoading';

/** A thin line at the top of the screen while a page or its first numbers are on their way. */
export function LoadingLine() {
  const pageLoading = usePageLoading();
  // Refreshing something that is already on screen happens quietly.
  const firstLoads = useIsFetching({ predicate: (query) => query.state.data === undefined });
  if (!pageLoading && firstLoads === 0) return null;
  return (
    <div
      role="progressbar"
      aria-label="Loading"
      className="lf-loading-line fixed inset-x-0 top-0 z-[200] h-[3px] overflow-hidden pointer-events-none no-print"
    />
  );
}
