import { useEffect, useState, useCallback } from 'react';
import { THEME_DEFAULTS, type ThemeConfig } from '../../shared/config';
import { PreferencesData, CustomColors } from '../components/PreferencesModal';

export interface UsePreferencesReturn {
  theme: ThemeConfig;
  preferences: PreferencesData;
  setTheme: (themeId: 'dark' | 'light' | 'high-contrast' | 'custom') => void;
  setCustomColors: (colors: Partial<CustomColors>) => void;
  savePreferences: (prefs: Partial<PreferencesData>) => void;
  hasSeenOnboarding: boolean;
  markOnboardingSeen: () => void;
}

const STORAGE_KEYS = {
  THEME: 'maestro-theme',
  PREFERENCES: 'maestro-preferences',
  CUSTOM_COLORS: 'maestro-custom-colors',
  ONBOARDING: 'maestro-onboarding-seen',
};

const DEFAULT_PREFERENCES: PreferencesData = {
  theme: 'dark',
  compactLayout: false,
  autoSave: true,
  showTips: true,
  showZoomOverlay: true,
  showMinimap: false,
};

export function usePreferences(): UsePreferencesReturn {
  const [theme, setThemeState] = useState<ThemeConfig>(THEME_DEFAULTS.dark);
  const [preferences, setPreferencesState] = useState<PreferencesData>(DEFAULT_PREFERENCES);
  const [hasSeenOnboarding, setHasSeenOnboarding] = useState(false);

  // Load from localStorage on mount
  useEffect(() => {
    const savedTheme = localStorage.getItem(STORAGE_KEYS.THEME) as string | null;
    const savedPrefs = localStorage.getItem(STORAGE_KEYS.PREFERENCES);
    const savedCustomColors = localStorage.getItem(STORAGE_KEYS.CUSTOM_COLORS);
    const seenOnboarding = localStorage.getItem(STORAGE_KEYS.ONBOARDING);

    const themeId = (savedTheme || 'dark') as 'dark' | 'light' | 'high-contrast' | 'custom';
    
    // Load custom colors if theme is custom
    if (themeId === 'custom' && savedCustomColors) {
      try {
        const customColors = JSON.parse(savedCustomColors);
        applyCustomColors(customColors);
      } catch (e) {
        console.error('Failed to parse custom colors:', e);
      }
    }

    setThemeState(THEME_DEFAULTS[themeId] || THEME_DEFAULTS.dark);

    if (savedPrefs) {
      try {
        const prefs = JSON.parse(savedPrefs);
        setPreferencesState({ ...DEFAULT_PREFERENCES, ...prefs });
      } catch (e) {
        console.error('Failed to parse preferences:', e);
      }
    }

    setHasSeenOnboarding(seenOnboarding === 'true');
    applyTheme(themeId);
  }, []);

  const setTheme = useCallback((themeId: 'dark' | 'light' | 'high-contrast' | 'custom') => {
    localStorage.setItem(STORAGE_KEYS.THEME, themeId);
    const newTheme = THEME_DEFAULTS[themeId] || THEME_DEFAULTS.dark;
    setThemeState(newTheme);
    applyTheme(themeId);

    setPreferencesState(prev => ({
      ...prev,
      theme: themeId,
    }));
  }, []);

  const setCustomColors = useCallback((colors: Partial<CustomColors>) => {
    localStorage.setItem(STORAGE_KEYS.CUSTOM_COLORS, JSON.stringify(colors));
    applyCustomColors(colors);
  }, []);

  const savePreferences = useCallback((prefs: Partial<PreferencesData>) => {
    const updated = { ...preferences, ...prefs };
    localStorage.setItem(STORAGE_KEYS.PREFERENCES, JSON.stringify(updated));
    setPreferencesState(updated);

    if (prefs.theme) {
      setTheme(prefs.theme);
    }
    if (prefs.customColors && prefs.theme === 'custom') {
      setCustomColors(prefs.customColors);
    }
    if (prefs.compactLayout !== undefined) {
      document.documentElement.classList.toggle('compact-layout', prefs.compactLayout);
    }
  }, [preferences, setTheme, setCustomColors]);

  const markOnboardingSeen = useCallback(() => {
    localStorage.setItem(STORAGE_KEYS.ONBOARDING, 'true');
    setHasSeenOnboarding(true);
  }, []);

  return {
    theme,
    preferences,
    setTheme,
    setCustomColors,
    savePreferences,
    hasSeenOnboarding,
    markOnboardingSeen,
  };
}

function applyTheme(themeId: string) {
  document.documentElement.setAttribute('data-theme', themeId);
}

function applyCustomColors(colors: Partial<CustomColors>) {
  const root = document.documentElement;
  const css = root.style;

  if (colors.bgPrimary) css.setProperty('--bg-primary', colors.bgPrimary);
  if (colors.bgSecondary) css.setProperty('--bg-secondary', colors.bgSecondary);
  if (colors.textPrimary) css.setProperty('--text-primary', colors.textPrimary);
  if (colors.textSecondary) css.setProperty('--text-secondary', colors.textSecondary);
  if (colors.accent) css.setProperty('--accent-primary', colors.accent);
  if (colors.border) css.setProperty('--border-default', colors.border);
}
