/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        sd: {
          canvas: '#ffffff',
          'canvas-alt': '#f8fafc',
          text: '#243247',
          'text-2': '#64748b',
          border: '#d8dee8',
          region: '#f3fbfa',
          'region-border': '#54b8ad',
          vpc: '#f4f0ff',
          'vpc-border': '#9476df',
          'subnet-pub': '#f4f7e5',
          'subnet-pub-border': '#a0ad52',
          'subnet-priv': '#e9f7f7',
          'subnet-priv-border': '#48a7a9',
          'sg-border': '#d77a9d',
          connector: '#82909c',
          selected: '#2563eb',
        },
      },
      fontFamily: {
        sans: ['Inter', '"Segoe UI"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['Consolas', '"Cascadia Mono"', 'monospace'],
      },
    },
  },
  plugins: [],
};
