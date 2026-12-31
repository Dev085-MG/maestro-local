import { createContext, useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { THEME_DEFAULTS, type ThemeColors, type ThemeId } from '../../shared/config';
import type { PreferencesData } from '../components/PreferencesModal';

export const ThemeContext = createContext(THEME_DEFAULTS.dark);

const variables: Record<keyof ThemeColors, string> = {
  bgPrimary: '--bg-primary',
  bgSecondary: '--bg-secondary',
  bgTertiary: '--bg-tertiary',
  bgSurface: '--bg-surface',
  bgElevated: '--bg-elevated',
  textPrimary: '--text-primary',
  textSecondary: '--text-secondary',
  textMuted: '--text-muted',
  accent: '--accent-primary',
  border: '--border-default',
  canvasGrid: '--canvas-grid',
  terminalBg: '--terminal-bg',
  terminalFg: '--terminal-fg',
  terminalCursor: '--terminal-cursor',
  terminalSelection: '--terminal-selection',
};

const defaults: PreferencesData = {
  theme: 'dark', compactLayout: false, autoSave: true, showTips: true,
  showZoomOverlay: true, showMinimap: false,
};

function readStored(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}

function loadPreferences(): PreferencesData {
  const saved = readStored('maestro-preferences');
  const id = localStorage.getItem('maestro-theme') ?? saved?.theme;
  const theme = typeof id === 'string' && Object.hasOwn(THEME_DEFAULTS, id) ? id as ThemeId : 'dark';
  const colors = readStored('maestro-custom-colors') ?? saved?.customColors;
  const customColors: Partial<ThemeColors> = {};
  for (const key of Object.keys(variables) as (keyof ThemeColors)[]) {
    if (typeof colors?.[key] === 'string' && /^#[\da-f]{6}$/i.test(colors[key])) customColors[key] = colors[key];
  }
  return { ...defaults, ...saved, theme, customColors };
}

export function usePreferences() {
  const [preferences, update] = useState(loadPreferences);
  const [hasSeenOnboarding, setSeen] = useState(() => localStorage.getItem('maestro-onboarding-seen') === 'true');
  const theme = useMemo(() => preferences.theme === 'custom'
    ? { ...THEME_DEFAULTS.custom, ...preferences.customColors }
    : THEME_DEFAULTS[preferences.theme], [preferences.theme, preferences.customColors]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme.id;
    for (const key of Object.keys(variables) as (keyof ThemeColors)[]) {
      root.style.setProperty(variables[key], theme[key]);
    }
    const luminance = (hex: string) => {
      const [r, g, b] = hex.slice(1).match(/../g)!.map(pair => {
        const v = parseInt(pair, 16) / 255;
        return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    root.style.colorScheme = luminance(theme.bgPrimary) > 0.179 ? 'light' : 'dark';
    root.style.setProperty('--on-accent', luminance(theme.accent) > 0.179 ? '#000' : '#fff');
  }, [theme]);

  useLayoutEffect(() => {
    localStorage.setItem('maestro-preferences', JSON.stringify(preferences));
    localStorage.setItem('maestro-theme', preferences.theme);
    localStorage.setItem('maestro-custom-colors', JSON.stringify(preferences.customColors ?? {}));
    document.documentElement.classList.toggle('compact-layout', preferences.compactLayout);
  }, [preferences]);

  const savePreferences = useCallback((patch: Partial<PreferencesData>) => {
    update(prev => ({ ...prev, ...patch }));
  }, []);
  const setTheme = useCallback((id: ThemeId) => savePreferences({ theme: id }), [savePreferences]);
  const markOnboardingSeen = useCallback(() => {
    localStorage.setItem('maestro-onboarding-seen', 'true');
    setSeen(true);
  }, []);
  return { preferences, theme, setTheme, savePreferences, hasSeenOnboarding, markOnboardingSeen };
}
