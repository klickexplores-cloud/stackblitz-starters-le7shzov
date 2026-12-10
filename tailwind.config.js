const c = (v) => `rgb(var(${v}) / <alpha-value>)`;
/** Brand colours are CSS variables so the CMS "Website Appearance" module can change them at runtime. */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        burgundy: { DEFAULT: c('--c-burgundy'), dark: c('--c-burgundy-dark') },
        cream: c('--c-cream'),
        gold: c('--c-gold'),
        ink: c('--c-ink'),
        soft: c('--c-soft'),
      },
      fontFamily: {
        serif: ['"Cormorant Garamond"', 'Georgia', 'serif'],
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      keyframes: {
        marquee: { '0%': { transform: 'translateX(0)' }, '100%': { transform: 'translateX(-50%)' } },
        fadeIn: { '0%': { opacity: 0, transform: 'translateY(6px)' }, '100%': { opacity: 1, transform: 'none' } },
        shimmer: { '0%': { backgroundPosition: '-400px 0' }, '100%': { backgroundPosition: '400px 0' } },
      },
      animation: {
        marquee: 'marquee 38s linear infinite',
        fadeIn: 'fadeIn .45s ease both',
        shimmer: 'shimmer 1.4s linear infinite',
      },
    },
  },
  plugins: [],
};
