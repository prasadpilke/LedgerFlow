interface LedgerFlowLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showText?: boolean;
  subtitle?: string;
  /** For the navy bars: white words, and a thin line around the tile so that it stands out. */
  onBar?: boolean;
  className?: string;
}

const SIZES = { sm: 'h-8 w-8 rounded-md', md: 'h-10 w-10 rounded-lg', lg: 'h-12 w-12 rounded-lg' };

/** The LedgerFlow mark, with its name beside it if asked. The drawing is /public/logo.svg. */
export function LedgerFlowLogo({
  size = 'md',
  showText = false,
  subtitle,
  onBar = false,
  className = '',
}: LedgerFlowLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 min-w-0 ${className}`}>
      <img
        src="/logo.svg"
        alt={showText ? '' : 'LedgerFlow'}
        className={`${SIZES[size]} shrink-0 ${onBar ? 'ring-1 ring-white/35' : 'dark:ring-1 dark:ring-white/20'}`}
      />
      {showText && (
        <span className="min-w-0">
          <span
            className={`block font-display font-bold tracking-[-0.02em] leading-tight truncate ${
              size === 'lg' ? 'text-2xl' : 'text-[1.5rem]'
            } ${onBar ? 'text-bar-on' : 'text-ink'}`}
          >
            LedgerFlow
          </span>
          {subtitle && (
            <span
              className={`block text-xs leading-tight truncate ${onBar ? 'text-bar-muted' : 'text-ink-secondary'}`}
            >
              {subtitle}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
