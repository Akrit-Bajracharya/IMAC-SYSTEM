import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: ['class', '[data-theme="dark"]'],
  content: [
    './index.html',
    './src/**/*.{ts,tsx}',
  ],
  theme: {
    container: {
      center: true,
      padding: '2rem',
      screens: {
        '2xl': '1400px',
      },
    },
    extend: {
      fontFamily: {
        sans: ["'Nunito Sans'", 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
      colors: {
        border: 'var(--imac-border)',
        input: 'var(--imac-border)',
        ring: 'var(--imac-view)',
        background: 'var(--imac-bg)',
        foreground: 'var(--imac-text)',
        primary: {
          DEFAULT: 'var(--imac-primary)',
          foreground: '#ffffff',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'var(--imac-reject)',
          foreground: '#ffffff',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'var(--imac-muted)',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        popover: {
          DEFAULT: 'var(--imac-card)',
          foreground: 'var(--imac-text)',
        },
        card: {
          DEFAULT: 'var(--imac-card)',
          foreground: 'var(--imac-text)',
        },
        imac: {
          frame: 'var(--imac-frame)',
          sidebar: 'var(--imac-sidebar)',
          primary: 'var(--imac-primary)',
          bg: 'var(--imac-bg)',
          card: 'var(--imac-card)',
          border: 'var(--imac-border)',
          text: 'var(--imac-text)',
          muted: 'var(--imac-muted)',
          approve: 'var(--imac-approve)',
          reject: 'var(--imac-reject)',
          view: 'var(--imac-view)',
          pending: 'var(--imac-pending)',
          cancelled: 'var(--imac-cancelled)',
        },
      },
      borderRadius: {
        card: '18px',
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 4px)',
        sm: 'calc(var(--radius) - 8px)',
      },
      boxShadow: {
        imac: 'var(--imac-shadow)',
      },
    },
  },
  plugins: [],
};

export default config;
