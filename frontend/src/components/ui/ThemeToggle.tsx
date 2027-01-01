import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../providers/ThemeProvider';

/** Switches between the light and the dark theme. */
export function ThemeToggle({
  className,
  label = 'hidden',
}: {
  className: string;
  /** `hidden` shows only the icon, `wide` adds the words where there is room, `always` shows them everywhere. */
  label?: 'hidden' | 'wide' | 'always';
}) {
  const { resolvedTheme, setTheme } = useTheme();
  const next = resolvedTheme === 'dark' ? 'light' : 'dark';
  const words = next === 'light' ? 'Light theme' : 'Dark theme';
  const Icon = next === 'light' ? Sun : Moon;
  return (
    <button type="button" title={words} onClick={() => setTheme(next)} className={className}>
      {/* A new key makes the icon turn in again after each switch. */}
      <Icon key={next} className="h-5 w-5 shrink-0 lf-turn-in" strokeWidth={1.75} />
      <span className={{ hidden: 'sr-only', wide: 'sr-only sm:not-sr-only', always: '' }[label]}>{words}</span>
    </button>
  );
}
