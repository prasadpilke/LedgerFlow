import React from 'react';
export { StatusBadge } from './Card';

export type BadgeVariant = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

const VARIANT_CLASSES: Record<BadgeVariant, string> = {
  neutral: 'bg-surface-subtle text-ink-secondary',
  info: 'bg-brand-light text-brand',
  success: 'bg-status-successBg text-status-successText',
  warning: 'bg-status-warningBg text-status-warningText',
  danger: 'bg-status-errorBg text-status-errorText',
};

/** A short word about the state of something, such as Paid or Late. */
export function Badge({
  children,
  variant = 'neutral',
  className = '',
}: {
  children: React.ReactNode;
  variant?: BadgeVariant;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${VARIANT_CLASSES[variant]} ${className}`}
    >
      {children}
    </span>
  );
}
