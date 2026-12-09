/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brandGold: '#A18501',
        brandYellow: '#FFD700',
        bgDark: '#0D0D0D',
        panelDark: '#141414',
        borderDark: '#222222',
        bgLight: '#F9F9F9',
        panelLight: '#FFFFFF',
        borderLight: '#E5E7EB'
      },
      fontFamily: {
        sans: ['Tajawal', 'sans-serif'],
      }
    }
  },
  plugins: [],
}
