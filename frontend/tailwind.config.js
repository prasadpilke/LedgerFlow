/** A theme colour that also works with opacity modifiers such as `ring-brand/20`. */
const tone = (name) => ({ opacityValue }) =>
  !opacityValue || opacityValue.startsWith('var(')
    ? `var(${name})`
    : `color-mix(in srgb, var(${name}) ${Number(opacityValue) * 100}%, transparent)`;

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: tone('--color-brand'),
          hover: tone('--color-brand-hover'),
          light: tone('--color-brand-light'),
          on: tone('--color-on-brand'),
        },
        // The colour of the module you are in.
        accent: {
          DEFAULT: tone('--color-accent'),
          hover: 'color-mix(in srgb, var(--color-accent) 84%, #0F1720)',
          ink: tone('--color-accent-ink'),
          on: tone('--color-on-accent'),
        },
        surface: {
          DEFAULT: tone('--color-surface'),
          bg: tone('--color-bg'),
          subtle: tone('--color-surface-subtle'),
          elevated: tone('--color-surface-elevated'),
        },
        ink: {
          DEFAULT: tone('--color-text'),
          secondary: tone('--color-text-secondary'),
          muted: tone('--color-text-muted'),
        },
        line: {
          DEFAULT: tone('--color-border'),
          strong: tone('--color-border-strong'),
        },
        bar: {
          DEFAULT: tone('--color-bar'),
          raised: tone('--color-bar-raised'),
          on: tone('--color-on-bar'),
          muted: tone('--color-on-bar-muted'),
        },
        status: {
          successText: tone('--color-success-text'),
          successBg: tone('--color-success-bg'),
          successBorder: tone('--color-success-border'),
          warningText: tone('--color-warning-text'),
          warningBg: tone('--color-warning-bg'),
          warningBorder: tone('--color-warning-border'),
          errorText: tone('--color-error-text'),
          errorBg: tone('--color-error-bg'),
          errorBorder: tone('--color-error-border'),
        },
      },
      fontFamily: {
        sans: ['Archivo', '"Segoe UI"', 'Roboto', 'sans-serif'],
        // For titles, business names and the amounts that matter most. Change it here to give them their own typeface.
        display: ['Archivo', '"Segoe UI"', 'Roboto', 'sans-serif'],
      },
      fontWeight: {
        medium: '550',
        semibold: '650',
        bold: '750',
      },
      // Each step is a little larger than Tailwind's own, for people who read bills all day.
      fontSize: {
        xs: ['0.8125rem', { lineHeight: '1.2rem' }],
        sm: ['0.9375rem', { lineHeight: '1.4rem' }],
        base: ['1.03125rem', { lineHeight: '1.55rem' }],
        lg: ['1.1875rem', { lineHeight: '1.6rem' }],
        xl: ['1.375rem', { lineHeight: '1.75rem' }],
        '2xl': ['1.8125rem', { lineHeight: '2.15rem' }],
        '3xl': ['2.1875rem', { lineHeight: '2.55rem' }],
        '4xl': ['2.75rem', { lineHeight: '3rem' }],
      },
      // Paper is cut square. Only faces are round.
      borderRadius: {
        sm: '2px',
        DEFAULT: '2px',
        md: '4px',
        lg: '5px',
        xl: '6px',
      },
      boxShadow: {
        card: 'var(--shadow-card)',
        button: 'var(--shadow-button)',
        modal: 'var(--shadow-modal)',
      },
    },
  },
  plugins: [],
};
