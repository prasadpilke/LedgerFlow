import { useSyncExternalStore } from 'react';

/**
 * Knows whether the code of a page is being fetched. Each page is its own file, and the router keeps the old
 * page on screen until the new one is there, so without this a slow connection would look like a dead button.
 */
let waiting = 0;
const listeners = new Set<() => void>();

function change(by: 1 | -1) {
  waiting += by;
  listeners.forEach((listener) => listener());
}

export function trackPageLoading<T>(work: Promise<T>): Promise<T> {
  change(1);
  return work.finally(() => change(-1));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export const usePageLoading = () => useSyncExternalStore(subscribe, () => waiting > 0);
