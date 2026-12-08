/**
 * Tailwind config for LibreResearcher. Colors are CSS variables from `@libre/ui/tailwind.css`.
 *
 * Each color goes through color-mix, so opacity modifiers work: `bg-primary/10` is the primary
 * color at 10%. A plain `var(--x)` would make Tailwind 3 drop the modifier.
 */
const tone = (name) => `color-mix(in srgb, var(--${name}) calc(<alpha-value> * 100%), transparent)`

const names = [
  'background',
  'foreground',
  'card',
  'card-foreground',
  'popover',
  'popover-foreground',
  'primary',
  'primary-foreground',
  'secondary',
  'secondary-foreground',
  'muted',
  'muted-foreground',
  'accent',
  'accent-foreground',
  'destructive',
  'destructive-foreground',
  'border',
  'input',
  'ring',
  'success',
  'warning',
  'warning-text',
  'info',
  'shell',
  'sidebar-foreground',
  'sidebar-muted',
  'sidebar-accent',
  'sidebar-accent-foreground',
  'sidebar-border',
  'sidebar-ring',
]

const config = {
  content: [
    './src/**/*.{js,ts,jsx,tsx}',
    '../../packages/ui/src/**/*.{js,ts,jsx,tsx}',
    '../../packages/feature-*/src/**/*.{js,ts,jsx,tsx}',
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        ...Object.fromEntries(names.map((n) => [n, tone(n)])),
        // The names screens used before the Orca look. They stay so no screen has to change.
        bg: tone('background'),
        surface: tone('muted'),
        text: tone('foreground'),
        'text-muted': tone('muted-foreground'),
        'primary-text': tone('primary-foreground'),
        danger: tone('destructive'),
        hover: tone('accent'),
        green: tone('success'),
        amber: tone('warning'),
        sidebar: tone('shell'),
      },
      // Spacing is Tailwind's own scale (p-3 is 0.75rem), as in Orca's class strings.
      borderRadius: {
        DEFAULT: 'var(--lr-radius)',
      },
      fontFamily: {
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
      fontSize: {
        '2xs': ['0.6875rem', { lineHeight: '1rem' }],
        '3xs': ['0.625rem', { lineHeight: '0.875rem' }],
      },
      boxShadow: {
        xs: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
        floating: 'var(--shadow-floating)',
      },
      keyframes: {
        'lr-fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'lr-pop-in': {
          from: { opacity: '0', transform: 'scale(0.96)' },
          to: { opacity: '1', transform: 'scale(1)' },
        },
        // From Beautiful UI (MIT, see packages/ui/THIRD_PARTY_NOTICES.md).
        'lr-fade-up': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'lr-shimmer': { from: { backgroundPosition: '150%' }, to: { backgroundPosition: '-50%' } },
        // A streamed word coming out of a blur.
        'lr-blur-in': {
          from: { opacity: '0', filter: 'blur(4px)' },
          to: { opacity: '1', filter: 'blur(0)' },
        },
        'lr-caret': { '0%, 100%': { opacity: '1' }, '50%': { opacity: '0.2' } },
      },
      animation: {
        'lr-fade-in': 'lr-fade-in 120ms ease-out',
        'lr-pop-in': 'lr-pop-in 120ms ease-out',
        'lr-fade-up': 'lr-fade-up 400ms cubic-bezier(0.23, 1, 0.32, 1) both',
        'lr-shimmer': 'lr-shimmer 1.4s linear infinite',
        'lr-blur-in': 'lr-blur-in 320ms ease-out both',
        'lr-caret': 'lr-caret 900ms ease-in-out infinite',
      },
    },
  },
  plugins: [],
}

export default config
