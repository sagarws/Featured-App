/** Design tokens. Components read colors from `useTheme()`, never literals. */

export interface Palette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  sidebar: string;
  activityBar: string;
  border: string;
  text: string;
  textMuted: string;
  textFaint: string;
  accent: string;
  accentText: string;
  accentSoft: string;
  danger: string;
  dangerSoft: string;
  warning: string;
  success: string;
  info: string;
  selection: string;
  tabActive: string;
  tabInactive: string;
  statusBar: string;
  statusBarText: string;
  overlay: string;
  terminalBg: string;
  terminalFg: string;
  gitAdded: string;
  gitModified: string;
  gitDeleted: string;
  gitUntracked: string;
  gitConflict: string;
}

export const dark: Palette = {
  bg: '#1e1e1e',
  surface: '#252526',
  surfaceAlt: '#2d2d30',
  sidebar: '#252526',
  activityBar: '#333333',
  border: '#3c3c3c',
  text: '#d4d4d4',
  textMuted: '#9d9d9d',
  textFaint: '#6b6b6b',
  accent: '#0e7ad3',
  accentText: '#ffffff',
  accentSoft: '#04395e',
  danger: '#f14c4c',
  dangerSoft: '#5a1d1d',
  warning: '#cca700',
  success: '#89d185',
  info: '#3794ff',
  selection: '#264f78',
  tabActive: '#1e1e1e',
  tabInactive: '#2d2d2d',
  statusBar: '#007acc',
  statusBarText: '#ffffff',
  overlay: 'rgba(0,0,0,0.55)',
  terminalBg: '#181818',
  terminalFg: '#cccccc',
  gitAdded: '#81b88b',
  gitModified: '#e2c08d',
  gitDeleted: '#c74e39',
  gitUntracked: '#73c991',
  gitConflict: '#e4676b',
};

export const light: Palette = {
  bg: '#ffffff',
  surface: '#f3f3f3',
  surfaceAlt: '#e8e8e8',
  sidebar: '#f3f3f3',
  activityBar: '#2c2c2c',
  border: '#d4d4d4',
  text: '#1f1f1f',
  textMuted: '#616161',
  textFaint: '#9e9e9e',
  accent: '#005fb8',
  accentText: '#ffffff',
  accentSoft: '#cce3f7',
  danger: '#c72e2e',
  dangerSoft: '#fbe3e3',
  warning: '#9a6700',
  success: '#2e7d32',
  info: '#1a73e8',
  selection: '#add6ff',
  tabActive: '#ffffff',
  tabInactive: '#ececec',
  statusBar: '#005fb8',
  statusBarText: '#ffffff',
  overlay: 'rgba(0,0,0,0.35)',
  terminalBg: '#ffffff',
  terminalFg: '#333333',
  gitAdded: '#587c0c',
  gitModified: '#895503',
  gitDeleted: '#ad0707',
  gitUntracked: '#007100',
  gitConflict: '#ad0707',
};

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 4, md: 8, lg: 12, pill: 999 } as const;
export const font = {
  xs: 11,
  sm: 12,
  md: 14,
  lg: 16,
  xl: 20,
  mono: 'monospace',
} as const;
/** Minimum comfortable touch target (Material: 48dp; 44 is the floor). */
export const touch = { min: 44 } as const;
/** Width at which the layout switches to a side activity bar. */
export const WIDE_BREAKPOINT = 840;
