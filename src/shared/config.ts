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

export interface ThemeConfig {
  id: 'dark' | 'light' | 'high-contrast' | 'custom';
  name: string;
  bgPrimary: string;
  bgSecondary: string;
  textPrimary: string;
  textSecondary: string;
  accent: string;
  border: string;
}

export const THEME_DEFAULTS: Record<string, ThemeConfig> = {
  dark: {
    id: 'dark',
    name: 'Dark (Padrão)',
    bgPrimary: '#0d0f17',
    bgSecondary: '#151928',
    textPrimary: '#e8eaf2',
    textSecondary: '#a8b0c8',
    accent: '#8b5cf6',
    border: '#2a3148',
  },
  light: {
    id: 'light',
    name: 'Light',
    bgPrimary: '#f8fafc',
    bgSecondary: '#f1f5f9',
    textPrimary: '#0f172a',
    textSecondary: '#475569',
    accent: '#7c3aed',
    border: '#cbd5e1',
  },
  'high-contrast': {
    id: 'high-contrast',
    name: 'High Contrast',
    bgPrimary: '#000000',
    bgSecondary: '#121212',
    textPrimary: '#ffffff',
    textSecondary: '#ffff00',
    accent: '#00ff00',
    border: '#ffffff',
  },
  custom: {
    id: 'custom',
    name: 'Customizado',
    bgPrimary: '#0d0f17',
    bgSecondary: '#151928',
    textPrimary: '#e8eaf2',
    textSecondary: '#a8b0c8',
    accent: '#8b5cf6',
    border: '#2a3148',
  }
};
