import { useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';
import { prefersReducedMotion } from '../lib/motion';

/**
 * Lets every page arrive softly and at its top. Put the returned ref on the element that holds the page.
 * The page is not mounted again for it, so nothing that was typed is lost.
 */
export function usePageArrival<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const { pathname } = useLocation();
  // Going back in the browser returns to the place on the page where you were.
  const isBack = useNavigationType() === 'POP';

  useLayoutEffect(() => {
    if (!isBack) window.scrollTo(0, 0);
    if (prefersReducedMotion()) return;
    ref.current?.animate(
      [
        { opacity: 0, transform: 'translateY(8px)' },
        { opacity: 1, transform: 'none' },
      ],
      { duration: 240, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only another page counts, not how it was reached
  }, [pathname]);

  return ref;
}
