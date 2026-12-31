export const MAX_LOG_ENTRIES = 200;
export const DEFAULT_MAX_REQUEST_BYTES = 128 * 1024;
export const DEFAULT_SOCKET_TIMEOUT_MS = 15000;
export const DEFAULT_MAX_CONSECUTIVE_MESSAGES = 6;

export const WINDOW_MIN_WIDTH = 800;
export const WINDOW_MIN_HEIGHT = 540;
export const WINDOW_WIDTH = 1360;
export const WINDOW_HEIGHT = 860;

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const LOG_LEVELS = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

export const WORKSPACES_DIR = 'workspaces';

export type ThemeId = 'dark' | 'light' | 'dracula' | 'tokyo-night' | 'catppuccin-mocha' | 'nord' | 'gruvbox-dark' | 'solarized-dark' | 'high-contrast' | 'custom';

export interface ThemeColors {
  bgPrimary: string;
  bgSecondary: string;
  bgTertiary: string;
  bgSurface: string;
  bgElevated: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  border: string;
  canvasGrid: string;
  terminalBg: string;
  terminalFg: string;
  terminalCursor: string;
  terminalSelection: string;
}

export interface ThemeConfig extends ThemeColors {
  id: ThemeId;
  name: string;
}

const maestroDark: ThemeConfig = {
  id: 'dark', name: 'Maestro Dark',
  bgPrimary: '#0d0f17',
  bgSecondary: '#151928',
  bgTertiary: '#1c2235',
  bgSurface: '#1a1f30',
  bgElevated: '#20263a',
  textPrimary: '#e8eaf2',
  textSecondary: '#a8b0c8',
  textMuted: '#909bb8',
  accent: '#8b5cf6',
  border: '#353d58',
  canvasGrid: '#32394d',
  terminalBg: '#101218',
  terminalFg: '#e6e8ee',
  terminalCursor: '#60a5fa',
  terminalSelection: '#39466a',
};

export const THEME_DEFAULTS: Record<ThemeId, ThemeConfig> = {
  dark: maestroDark,
  'light': {
    id: 'light', name: 'Light',
    bgPrimary: '#f8fafc',
    bgSecondary: '#f1f5f9',
    bgTertiary: '#e2e8f0',
    bgSurface: '#ffffff',
    bgElevated: '#ffffff',
    textPrimary: '#0f172a',
    textSecondary: '#334155',
    textMuted: '#526277',
    accent: '#7041c5',
    border: '#b2bfd0',
    canvasGrid: '#b8c6d7',
    terminalBg: '#ffffff',
    terminalFg: '#182238',
    terminalCursor: '#5935ad',
    terminalSelection: '#cddcf7',
  },
  'dracula': {
    id: 'dracula', name: 'Dracula',
    bgPrimary: '#282a36',
    bgSecondary: '#21222c',
    bgTertiary: '#343746',
    bgSurface: '#2c2e3b',
    bgElevated: '#383a4c',
    textPrimary: '#f8f8f2',
    textSecondary: '#d8d9e4',
    textMuted: '#adaec1',
    accent: '#bd93f9',
    border: '#56596f',
    canvasGrid: '#44475a',
    terminalBg: '#282a36',
    terminalFg: '#f8f8f2',
    terminalCursor: '#f8f8f2',
    terminalSelection: '#44475a',
  },
  'tokyo-night': {
    id: 'tokyo-night', name: 'Tokyo Night',
    bgPrimary: '#1a1b26',
    bgSecondary: '#16161e',
    bgTertiary: '#24283b',
    bgSurface: '#202232',
    bgElevated: '#292e42',
    textPrimary: '#c0caf5',
    textSecondary: '#a9b1d6',
    textMuted: '#929dc4',
    accent: '#7aa2f7',
    border: '#414868',
    canvasGrid: '#343b54',
    terminalBg: '#1a1b26',
    terminalFg: '#c0caf5',
    terminalCursor: '#c0caf5',
    terminalSelection: '#33467c',
  },
  'catppuccin-mocha': {
    id: 'catppuccin-mocha', name: 'Catppuccin Mocha',
    bgPrimary: '#1e1e2e',
    bgSecondary: '#181825',
    bgTertiary: '#313244',
    bgSurface: '#242437',
    bgElevated: '#313244',
    textPrimary: '#cdd6f4',
    textSecondary: '#bac2de',
    textMuted: '#a6adc8',
    accent: '#cba6f7',
    border: '#45475a',
    canvasGrid: '#38394c',
    terminalBg: '#1e1e2e',
    terminalFg: '#cdd6f4',
    terminalCursor: '#f5e0dc',
    terminalSelection: '#45475a',
  },
  'nord': {
    id: 'nord', name: 'Nord',
    bgPrimary: '#2e3440',
    bgSecondary: '#292e39',
    bgTertiary: '#3b4252',
    bgSurface: '#343b49',
    bgElevated: '#434c5e',
    textPrimary: '#eceff4',
    textSecondary: '#e5e9f0',
    textMuted: '#b0bccd',
    accent: '#88c0d0',
    border: '#59657b',
    canvasGrid: '#495465',
    terminalBg: '#2e3440',
    terminalFg: '#d8dee9',
    terminalCursor: '#d8dee9',
    terminalSelection: '#434c5e',
  },
  'gruvbox-dark': {
    id: 'gruvbox-dark', name: 'Gruvbox Dark',
    bgPrimary: '#282828',
    bgSecondary: '#1d2021',
    bgTertiary: '#3c3836',
    bgSurface: '#32302f',
    bgElevated: '#504945',
    textPrimary: '#ebdbb2',
    textSecondary: '#d5c4a1',
    textMuted: '#bdae93',
    accent: '#fabd2f',
    border: '#665c54',
    canvasGrid: '#504945',
    terminalBg: '#282828',
    terminalFg: '#ebdbb2',
    terminalCursor: '#fabd2f',
    terminalSelection: '#504945',
  },
  'solarized-dark': {
    id: 'solarized-dark', name: 'Solarized Dark',
    bgPrimary: '#002b36',
    bgSecondary: '#00252f',
    bgTertiary: '#073642',
    bgSurface: '#05313d',
    bgElevated: '#103e48',
    textPrimary: '#e2e4d7',
    textSecondary: '#93a1a1',
    textMuted: '#869b9e',
    accent: '#2aa198',
    border: '#37606a',
    canvasGrid: '#234b56',
    terminalBg: '#002b36',
    terminalFg: '#93a1a1',
    terminalCursor: '#93a1a1',
    terminalSelection: '#28515b',
  },
  'high-contrast': {
    id: 'high-contrast', name: 'High Contrast',
    bgPrimary: '#000000',
    bgSecondary: '#080808',
    bgTertiary: '#191919',
    bgSurface: '#101010',
    bgElevated: '#202020',
    textPrimary: '#ffffff',
    textSecondary: '#ffff00',
    textMuted: '#dddddd',
    accent: '#00ff00',
    border: '#ffffff',
    canvasGrid: '#777777',
    terminalBg: '#000000',
    terminalFg: '#ffffff',
    terminalCursor: '#00ff00',
    terminalSelection: '#666600',
  },
  custom: { ...maestroDark, id: 'custom', name: 'Customizado' },
};
