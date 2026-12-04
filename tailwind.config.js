/**
 * 统一主题：奶白底 + 炭黑 + 工业安全橙（硬朗、直角）
 * 原工具使用的 slate / indigo / blue 等色阶在此被整体重映射，
 * 因此旧的 class 名称不需要逐一修改即可套用新风格。
 */
const ink = {
  50: '#F6F5F1',
  100: '#EEECE5',
  200: '#DEDBD2',
  300: '#C4C1B7',
  400: '#9C998F',
  500: '#77756D',
  600: '#57554F',
  700: '#3B3A36',
  800: '#262624',
  900: '#111111',
  950: '#0A0A0A',
};
const signal = {
  50: '#F6F2EE',
  100: '#FBE3D3',
  200: '#F8C29E',
  300: '#F39A62',
  400: '#EC7633',
  500: '#E4570F',
  600: '#C9490A',
  700: '#A33B09',
  800: '#7F300B',
  900: '#66290C',
  950: '#381304',
};
const brick = {
  50: '#F4F1EE',
  100: '#F2DEDB',
  200: '#E6B5AF',
  300: '#D68A80',
  400: '#C65B4E',
  500: '#B3261E',
  600: '#9C211A',
  700: '#801C16',
  800: '#681915',
  900: '#561713',
  950: '#2E0A08',
};
const ochre = {
  50: '#F4F2EB',
  100: '#F1E6C8',
  200: '#E3CB8C',
  300: '#D2AB52',
  400: '#BE8E25',
  500: '#A07310',
  600: '#8A5A00',
  700: '#6E4705',
  800: '#5A3A09',
  900: '#4B310B',
  950: '#2A1A03',
};
const moss = {
  50: '#F0F2EE',
  100: '#DDE5DC',
  200: '#BCCCBB',
  300: '#93AE94',
  400: '#6A8D6E',
  500: '#4A7152',
  600: '#2F5D3A',
  700: '#284C30',
  800: '#223D29',
  900: '#1D3323',
  950: '#0F1C12',
};
const steel = {
  50: '#EFF2F3',
  100: '#DCE4E6',
  200: '#B9C8CC',
  300: '#8FA6AD',
  400: '#66838C',
  500: '#4A6770',
  600: '#38525A',
  700: '#2E434A',
  800: '#27383E',
  900: '#222F34',
  950: '#11191C',
};

module.exports = {
  content: ['./tools/**/*.html', './index.html'],
  theme: {
    extend: {
      colors: {
        white: '#F9F8F4',
        black: '#0A0A0A',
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
        sm: '0px',
        DEFAULT: '2px',
        md: '2px',
        lg: '2px',
        xl: '2px',
        '2xl': '3px',
        full: '2px',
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
