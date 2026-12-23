/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F5F5F7',
        sidebar: '#ECECEE',
        card: '#FFFFFF',
        ink: '#1D1D1F',
        secondary: '#6E6E73',
        tertiary: '#86868B',
        accent: '#0071E3',
        accentHover: '#0077ED',
        hairline: '#E5E5EA',
        dotGreen: '#34C759',
        dotBlue: '#007AFF',
        dotOrange: '#FF9500',
        dotRed: '#FF3B30',
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"PingFang SC"',
          '"Microsoft YaHei"',
          'sans-serif',
        ],
        mono: [
          'ui-monospace',
          '"SF Mono"',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          'monospace',
        ],
      },
    },
  },
  plugins: [],
};
