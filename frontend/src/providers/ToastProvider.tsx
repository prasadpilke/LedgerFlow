import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'info';

interface ToastItem {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
}

interface ToastContextValue {
  showToast: (type: ToastType, title: string, message?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

/** Short messages such as "Saved": at the top right on a computer, above the menu on a phone. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (type: ToastType, title: string, message?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [
        // Once it worked, the message about the attempt before it is out of date. The same news is shown once.
        ...prev.filter((t) => t.title !== title && !(type === 'success' && t.type === 'error')).slice(-4),
        { id, type, title, message },
      ]);
      setTimeout(() => removeToast(id), type === 'error' ? 9000 : 4500);
    },
    [removeToast],
  );

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {/* On a wide screen it uses the empty end of the row with the page links, so it covers nothing. */}
      <div
        aria-live="polite"
        className="fixed z-[140] bottom-[76px] left-4 right-4 sm:right-auto sm:w-96 lg:bottom-auto lg:left-auto lg:top-[4.75rem] lg:right-6 lg:w-64 xl:w-[26rem] 2xl:right-[calc(50vw-696px)] flex flex-col gap-2 pointer-events-none no-print"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-md border bg-surface px-3 py-2 shadow-modal lg:shadow-none lf-pop-in ${
              toast.type === 'success'
                ? 'border-status-successBorder'
                : toast.type === 'error'
                  ? 'border-status-errorBorder'
                  : 'border-line'
            }`}
          >
            {toast.type === 'success' && (
              <CheckCircle2 className="h-5 w-5 text-status-successText shrink-0 mt-px" strokeWidth={2} />
            )}
            {toast.type === 'error' && (
              <AlertCircle className="h-5 w-5 text-status-errorText shrink-0 mt-px" strokeWidth={2} />
            )}
            {toast.type === 'info' && (
              <Info className="h-5 w-5 text-brand shrink-0 mt-px" strokeWidth={2} />
            )}
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-ink">{toast.title}</p>
              {toast.message && <p className="text-sm text-ink-secondary mt-0.5">{toast.message}</p>}
            </div>
            <button
              type="button"
              onClick={() => removeToast(toast.id)}
              className="mt-0.5 text-ink-muted hover:text-ink"
              aria-label="Close notification"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
