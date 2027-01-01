import React from 'react';
import { Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';

const BASE =
  'inline-flex items-center justify-center gap-2 font-semibold rounded-md whitespace-nowrap transition duration-150 active:translate-y-px disabled:opacity-50 disabled:cursor-not-allowed';

const VARIANTS = {
  primary: 'bg-accent text-accent-on hover:bg-accent-hover border border-transparent shadow-button',
  secondary: 'bg-surface text-ink border border-line-strong hover:border-brand hover:text-brand',
  danger:
    'bg-surface text-status-errorText border border-status-errorText hover:bg-status-errorBg',
  ghost: 'bg-transparent text-brand hover:bg-brand-light border border-transparent',
};

const SIZES = {
  sm: 'h-9 px-3 text-sm',
  md: 'h-11 px-5 text-sm',
};

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof VARIANTS;
  size?: keyof typeof SIZES;
  isLoading?: boolean;
}

/** The button of the app. The colour of the main one is that of the open module. */
export function Button({
  variant = 'primary',
  size = 'md',
  isLoading = false,
  disabled,
  className = '',
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      disabled={disabled || isLoading}
      className={`${BASE} ${VARIANTS[variant]} ${SIZES[size]} ${className}`}
      {...props}
    >
      {isLoading && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />}
      {children}
    </button>
  );
}

/** A link that looks like a button, for a step that opens another page. */
export function LinkButton({
  to,
  variant = 'primary',
  size = 'md',
  children,
  ...props
}: Pick<ButtonProps, 'variant' | 'size' | 'children' | 'aria-label'> & { to: string }) {
  return (
    <Link to={to} className={`${BASE} ${VARIANTS[variant]} ${SIZES[size]}`} {...props}>
      {children}
    </Link>
  );
}
