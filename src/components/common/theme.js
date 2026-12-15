
/**
 * Chart palette (validated reference palette; light and dark steps selected
 * separately). Categorical hues are assigned in this fixed order; groups past
 * the eighth fold into "Other".
 */
export const PALETTE = {
  light: {
    categorical: ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'],
    other: '#a3a29c',
    surface: '#ffffff',
    text: '#1a1a1a',
    text2: '#444444',
    muted: '#6b6b6b',
    grid: '#ebebeb',
    axis: '#9a9a9a',
    flag: '#d03b3b',
    limit: '#d03b3b',
    neutral: '#f0efec',
  },
  dark: {
    categorical: ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c', '#9085e9', '#e66767'],
    other: '#6b6a65',
    surface: '#1a1a19',
    text: '#f0efec',
    text2: '#c3c2b7',
    muted: '#9a9990',
    grid: '#2d2d2a',
    axis: '#4a4a46',
    flag: '#e66767',
    limit: '#e66767',
    neutral: '#383835',
  },
};

/** Marker symbols paired with categorical slots (identity never relies on colour alone). */
export const SYMBOLS = ['circle', 'square', 'diamond', 'triangle-up', 'cross', 'triangle-down', 'x', 'star'];

/** Sequential single-hue blue ramp (light -> dark). */
const BLUE = ['#cde2fb', '#9ec5f4', '#6da7ec', '#3987e5', '#2a78d6', '#1c5cab', '#104281', '#0d366b'];

export function sequentialScale(mode) {
  // In dark mode run dark -> light so magnitude still reads as "more ink".
  const ramp = mode === 'dark' ? [...BLUE].reverse() : BLUE;
  return ramp.map((c, i) => [i / (ramp.length - 1), c]);
}

/** Diverging blue <-> red with a neutral gray midpoint (equal steps per arm). */
export function divergingScale(mode) {
  const mid = PALETTE[mode].neutral;
  const [b0, b1, b2] = mode === 'dark' ? ['#6da7ec', '#2a78d6', '#184f95'] : ['#104281', '#2a78d6', '#86b6ef'];
  const [r0, r1, r2] = mode === 'dark' ? ['#8a2c2b', '#e34948', '#f09a99'] : ['#f2aaa9', '#e34948', '#8a2322'];
  return [[0, b0], [0.2, b1], [0.4, b2], [0.5, mid], [0.6, r0], [0.8, r1], [1, r2]];
}

/** The app uses a single white theme; charts always use the light palette. */
export function useColorMode() {
  return 'light';
}

export function fmt(v, digits = 3) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  if (typeof v !== 'number') return String(v);
  if (v !== 0 && (Math.abs(v) >= 1e5 || Math.abs(v) < 1e-3)) return v.toExponential(2);
  return Number(v.toFixed(digits)).toString();
}

export function pct(v, digits = 1) {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return `${(v * 100).toFixed(digits)}%`;
}
