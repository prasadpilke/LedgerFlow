/** A text box for several lines. */

import React, { forwardRef, useId } from 'react';

interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  error?: string;
}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
  ({ label, error, required, id, className = '', ...props }, ref) => {
    const generatedId = useId();
    const fieldId = id || props.name || generatedId;
    return (
      <div className="w-full">
        {label && (
          <label htmlFor={fieldId} className="block text-sm font-semibold text-ink mb-1">
            {label}
            {required && <span className="text-status-errorText ml-0.5">*</span>}
          </label>
        )}
        <textarea
          ref={ref}
          id={fieldId}
          required={required}
          className={`w-full min-h-[84px] p-3 rounded-md border bg-surface text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:ring-[3px] focus:ring-brand/25 focus:border-brand ${
            error ? 'border-status-errorText' : 'border-line-strong'
          } ${className}`}
          {...props}
        />
        {error && <p className="mt-1 text-xs text-status-errorText">{error}</p>}
      </div>
    );
  },
);
Textarea.displayName = 'Textarea';
