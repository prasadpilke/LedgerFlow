import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useOverlayLayer } from './Modal';

const EXIT_MS = 220;

/** Right-hand slide-over panel used for every create/edit form. Full width on phones. */
export function SlideOverDrawer({
  open,
  onClose,
  title,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  const zIndex = useOverlayLayer(open, onClose);
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(false);

  // Parents usually clear their form state on close; keep the last content while sliding out.
  const last = useRef({ title, children });
  if (open) last.current = { title, children };

  useEffect(() => {
    if (open) {
      setMounted(true);
      const raf = window.requestAnimationFrame(() => setShown(true));
      return () => window.cancelAnimationFrame(raf);
    }
    setShown(false);
    const timer = window.setTimeout(() => setMounted(false), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  if ((!open && !mounted) || typeof document === 'undefined') return null;

  return createPortal(
    <div
      style={{ zIndex }}
      className={`fixed inset-0 z-[100] flex justify-end no-print ${open ? '' : 'pointer-events-none'}`}
    >
      <div
        aria-hidden="true"
        onMouseDown={onClose}
        className={`absolute inset-0 bg-black/45 transition-opacity duration-200 ${shown ? 'opacity-100' : 'opacity-0'}`}
      />
      <div
        role={open ? 'dialog' : undefined}
        aria-modal={open ? 'true' : undefined}
        aria-hidden={open ? undefined : 'true'}
        aria-label={last.current.title}
        className={`relative h-full w-full ${maxWidth} bg-surface border-l border-line shadow-modal flex flex-col transition-transform duration-200 ease-out ${
          shown ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-line shrink-0">
          <h2 className="text-base font-semibold text-ink truncate pr-3">{last.current.title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-surface-subtle transition-colors focus:outline-none focus:ring-2 focus:ring-brand/25"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
        <div className="slide-over-body flex-1 overflow-y-auto px-5 pt-5">{last.current.children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** Cancel / Save row. Place it last inside the form so the submit button still submits it. */
export function DrawerFooter({ children }: { children: React.ReactNode }) {
  return (
    <div className="slide-over-footer sticky bottom-0 z-10 -mx-5 px-5 py-3.5 bg-surface border-t border-line flex justify-end gap-2">
      {children}
    </div>
  );
}
