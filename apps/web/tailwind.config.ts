import type { Config } from 'tailwindcss';

// All colors resolve to the §10.2 CSS variables declared in src/index.css —
// that file is the single theme source; Tailwind only aliases the tokens.
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        rail: 'var(--rail-bg)',
        sidebar: 'var(--sidebar-bg)',
        canvas: 'var(--bg)',
        surface: 'var(--surface)',
        'surface-hover': 'var(--surface-hover)',
        selected: 'var(--selected)',
        border: 'var(--border)',
        text: 'var(--text)',
        muted: 'var(--text-muted)',
        faint: 'var(--text-faint)',
        accent: 'var(--accent)',
        'accent-hover': 'var(--accent-hover)',
        'accent-soft': 'var(--accent-soft)',
        'p-high': 'var(--p-high)',
        'p-med': 'var(--p-med)',
        'p-low': 'var(--p-low)',
        'p-none': 'var(--p-none)',
        overdue: 'var(--overdue)',
        success: 'var(--success)',
        warning: 'var(--warning)',
        danger: 'var(--danger)',
      },
      borderRadius: {
        DEFAULT: 'var(--radius)',
      },
      boxShadow: {
        popover: 'var(--shadow)',
      },
      fontFamily: {
        sans: [
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
      },
    },
  },
  plugins: [],
} satisfies Config;
