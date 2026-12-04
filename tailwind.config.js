/**
 * 统一主题：奶白底 + 石墨灰 + 信号橙
 * 原工具使用的 slate / indigo / blue 等色阶在此被整体重映射，
 * 因此旧的 class 名称不需要逐一修改即可套用新风格。
 */
const ink = {
  50:  '#FAF8F3',
  100: '#F3EFE6',
  200: '#E6E0D3',
  300: '#D2CABA',
  400: '#A59D8D',
  500: '#7C7568',
  600: '#5C564B',
  700: '#433F37',
  800: '#2C2A25',
  900: '#1C1B18',
  950: '#12110F',
};
const signal = {
  50:  '#FDF4EE',
  100: '#FAE4D5',
  200: '#F3C6A8',
  300: '#EBA177',
  400: '#E27E4B',
  500: '#D8642E',
  600: '#C2531F',
  700: '#9F4319',
  800: '#7E3718',
  900: '#652E16',
  950: '#391609',
};
const brick = {
  50: '#FBF1EF', 100: '#F6DED9', 200: '#EDBDB4', 300: '#E09486', 400: '#CF6957',
  500: '#BE4B38', 600: '#A83C2B', 700: '#8B3125', 800: '#722B22', 900: '#5F2820', 950: '#33120D',
};
const ochre = {
  50: '#FBF6EA', 100: '#F5EACB', 200: '#EBD497', 300: '#DFBB62', 400: '#D2A43F',
  500: '#BE8A2A', 600: '#A06D21', 700: '#80521F', 800: '#6A4320', 900: '#5A391F', 950: '#331E0E',
};
const moss = {
  50: '#F2F6F1', 100: '#E0EAE0', 200: '#C2D5C2', 300: '#9BB99C', 400: '#719874',
  500: '#517B56', 600: '#3F6344', 700: '#344F38', 800: '#2B402F', 900: '#253528', 950: '#121D14',
};
const steel = {
  50: '#F0F5F5', 100: '#DCE8E8', 200: '#BCD3D4', 300: '#92B5B7', 400: '#679194',
  500: '#4C7679', 600: '#3C5F62', 700: '#334D50', 800: '#2D4043', 900: '#283739', 950: '#141F21',
};

module.exports = {
  content: ['./tools/**/*.html', './index.html'],
  theme: {
    extend: {
      colors: {
        white: '#FFFDF9',
        black: '#12110F',
        slate: ink, gray: ink, zinc: ink, neutral: ink, stone: ink,
        indigo: signal, blue: signal, violet: signal, purple: signal,
        rose: brick, red: brick, pink: brick,
        amber: ochre, yellow: ochre, orange: ochre,
        emerald: moss, green: moss, lime: moss,
        cyan: steel, teal: steel, sky: steel,
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', '"Noto Sans SC"', '"PingFang SC"', '"Microsoft YaHei"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', '"IBM Plex Mono"', '"SF Mono"', 'Menlo', 'Consolas', '"Noto Sans SC"', 'monospace'],
      },
      borderRadius: {
        md: '4px',
        lg: '6px',
        xl: '8px',
        '2xl': '10px',
      },
      boxShadow: {
        sm: '0 1px 0 rgba(28,27,24,0.04)',
        DEFAULT: '0 1px 0 rgba(28,27,24,0.05)',
        md: '0 1px 2px rgba(28,27,24,0.06)',
        lg: '0 8px 24px -12px rgba(28,27,24,0.25)',
        inner: 'none',
      },
    },
  },
};
