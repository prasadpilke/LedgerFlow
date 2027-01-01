import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { Button } from './Button';

let activeModalCount = 0;
let previousOverflow = '';
let previousPaddingRight = '';
const modalStack: symbol[] = [];

export function lockBodyScroll(): () => void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return () => undefined;
  }

  if (activeModalCount === 0) {
    previousOverflow = document.body.style.overflow;
    previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }
  }
  activeModalCount += 1;

  return () => {
    activeModalCount = Math.max(0, activeModalCount - 1);
    if (activeModalCount === 0) {
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
    }
  };
}

/**
 * Shared behaviour for anything layered over the page: scroll lock, Escape closes only the
 * top-most layer, and later layers stack above earlier ones. Returns the layer's z-index.
 */
export function useOverlayLayer(open: boolean, onClose: () => void): number {
  const [stackIndex, setStackIndex] = useState(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const token = Symbol('overlay');
    modalStack.push(token);
    setStackIndex(modalStack.length - 1);
    const unlock = lockBodyScroll();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && modalStack[modalStack.length - 1] === token) {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      const idx = modalStack.lastIndexOf(token);
      if (idx >= 0) modalStack.splice(idx, 1);
      window.removeEventListener('keydown', onKeyDown);
      unlock();
    };
  }, [open]);

  return 100 + stackIndex * 10;
}

/** A popup over the page. Escape and a click outside close it. */
export function Modal({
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

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <div
      style={zIndex > 100 ? { zIndex } : undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0F2030]/60 p-4 sm:p-6 overflow-y-auto lf-fade-in"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${maxWidth} bg-surface-elevated border border-line border-t-[3px] border-t-brand rounded-lg shadow-modal my-auto max-h-[calc(100vh-2rem)] sm:max-h-[calc(100vh-3rem)] flex flex-col overflow-hidden lf-pop-in`}
      >
        <div className="flex items-center justify-between px-5 sm:px-7 pt-5 shrink-0">
          <h2 className="text-xl font-bold pr-3 text-ink">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 -mr-2 rounded-md text-ink hover:bg-surface-subtle transition-colors"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" strokeWidth={1.75} />
          </button>
        </div>
        <div className="px-5 sm:px-7 pt-3 pb-5 sm:pb-7 overflow-y-auto">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirm',
  variant = 'danger',
  isLoading = false,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  variant?: 'danger' | 'primary';
  isLoading?: boolean;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth="max-w-md">
      <p className="text-sm text-ink-secondary leading-relaxed">{message}</p>
      <div className="flex justify-end gap-2.5 mt-6">
        <Button type="button" variant="secondary" onClick={onClose} disabled={isLoading}>
          Cancel
        </Button>
        <Button type="button" variant={variant} onClick={onConfirm} isLoading={isLoading}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}
