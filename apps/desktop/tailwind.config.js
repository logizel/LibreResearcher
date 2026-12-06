/** Tailwind config for LibreResearcher. Keeps the existing design tokens as the palette. */
const config = {
  content: [
    './src/**/*.{js,ts,jsx,tsx}',
    '../../packages/ui/src/**/*.{js,ts,jsx,tsx}',
    '../../packages/feature-literature/src/**/*.{js,ts,jsx,tsx}',
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        bg: 'var(--lr-color-bg)',
        surface: 'var(--lr-color-surface)',
        border: 'var(--lr-color-border)',
        text: 'var(--lr-color-text)',
        'text-muted': 'var(--lr-color-text-muted)',
        primary: 'var(--lr-color-primary)',
        'primary-text': 'var(--lr-color-primary-text)',
        danger: 'var(--lr-color-danger)',
      },
      spacing: {
        1: 'var(--lr-space-1)',
        2: 'var(--lr-space-2)',
        3: 'var(--lr-space-3)',
        4: 'var(--lr-space-4)',
      },
      borderRadius: {
        DEFAULT: 'var(--lr-radius)',
      },
      fontFamily: {
        sans: ['var(--lr-font)'],
        mono: ['var(--lr-font-mono)'],
      },
    },
  },
  plugins: [],
}

export default config
