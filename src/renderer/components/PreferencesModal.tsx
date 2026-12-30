import React, { memo, useEffect, useState } from 'react';
import { THEME_DEFAULTS, type ThemeConfig } from '../../shared/config';

export interface PreferencesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave?: (prefs: PreferencesData) => void;
  initialTheme?: string;
  initialCustomColors?: Partial<CustomColors>;
}

export interface CustomColors {
  bgPrimary: string;
  bgSecondary: string;
  textPrimary: string;
  textSecondary: string;
  accent: string;
  border: string;
}

export interface PreferencesData {
  theme: 'dark' | 'light' | 'high-contrast' | 'custom';
  customColors?: CustomColors;
  compactLayout: boolean;
  autoSave: boolean;
  showTips: boolean;
}

const initialCustomColors: CustomColors = {
  bgPrimary: '#0d0f17',
  bgSecondary: '#151928',
  textPrimary: '#e8eaf2',
  textSecondary: '#a8b0c8',
  accent: '#8b5cf6',
  border: '#2a3148',
};

export const PreferencesModal = memo(function PreferencesModal({
  isOpen,
  onClose,
  onSave,
  initialTheme = 'dark',
  initialCustomColors: initialCustom = {},
}: PreferencesModalProps) {
  const [theme, setTheme] = useState<'dark' | 'light' | 'high-contrast' | 'custom'>(
    initialTheme as any
  );
  const [customColors, setCustomColors] = useState<CustomColors>({
    ...initialCustomColors,
    ...initialCustom,
  });
  const [compactLayout, setCompactLayout] = useState(false);
  const [autoSave, setAutoSave] = useState(true);
  const [showTips, setShowTips] = useState(true);

  // Persist theme state when modal opens
  useEffect(() => {
    if (isOpen) {
      setTheme(initialTheme as any);
      setCustomColors({
        ...initialCustomColors,
        ...initialCustom,
      });
      setCompactLayout(false);
      setAutoSave(true);
      setShowTips(true);
    }
  }, [isOpen, initialTheme, initialCustom]);

  const handleThemeChange = (newTheme: ThemeConfig) => {
    if (newTheme.id === 'custom') {
      setTheme('custom');
    } else {
      setTheme(newTheme.id);
      setCustomColors({
        bgPrimary: newTheme.bgPrimary,
        bgSecondary: newTheme.bgSecondary,
        textPrimary: newTheme.textPrimary,
        textSecondary: newTheme.textSecondary,
        accent: newTheme.accent,
        border: newTheme.border,
      });
    }
  };

  const handleCustomColorChange = (key: keyof CustomColors, value: string) => {
    setCustomColors(prev => ({ ...prev, [key]: value }));
  };

  const handleSave = () => {
    const prefs: PreferencesData = {
      theme,
      customColors: theme === 'custom' ? customColors : undefined,
      compactLayout,
      autoSave,
      showTips,
    };
    onSave?.(prefs);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-container" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2>⚙️ Preferências</h2>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Fechar"
          >
            ×
          </button>
        </div>

        <div className="modal-body">
          {/* Theme Selection */}
          <div className="modal-section">
            <div className="modal-section-label">Tema</div>
            <div className="theme-picker-grid">
              {Object.values(THEME_DEFAULTS).map((themeConfig) => (
                <button
                  key={themeConfig.id}
                  type="button"
                  className={`theme-card ${theme === themeConfig.id ? 'active' : ''}`}
                  onClick={() => handleThemeChange(themeConfig)}
                  title={themeConfig.name}
                >
                  <div
                    className="theme-card-preview"
                    style={{
                      background: `linear-gradient(135deg, ${themeConfig.bgPrimary} 0%, ${themeConfig.bgSecondary} 100%)`,
                    }}
                  >
                    {themeConfig.name}
                  </div>
                  <div className="theme-card-label">{themeConfig.name}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Custom Colors (only shown for custom theme) */}
          {theme === 'custom' && (
            <div className="modal-section">
              <div className="modal-section-label">Cores Personalizadas</div>
              {(['bgPrimary', 'bgSecondary', 'textPrimary', 'textSecondary', 'accent', 'border'] as const).map(
                (key) => (
                  <div key={key} className="color-picker-row">
                    <label htmlFor={`color-${key}`}>{key}</label>
                    <input
                      type="color"
                      id={`color-${key}`}
                      value={customColors[key]}
                      onChange={(e) => handleCustomColorChange(key, e.target.value)}
                      aria-label={`Cor ${key}`}
                    />
                    <input
                      type="text"
                      value={customColors[key]}
                      onChange={(e) => handleCustomColorChange(key, e.target.value)}
                      aria-label={`Cor ${key} hex`}
                      style={{ flex: 1 }}
                    />
                  </div>
                )
              )}
            </div>
          )}

          {/* Layout Options */}
          <div className="modal-section">
            <div className="modal-section-label">Interface</div>
            <div className="pref-option-row">
              <div>
                <div className="pref-option-label">Layout compacto</div>
                <div className="pref-option-desc">Reduz espaçamento e tamanhos de fonte</div>
              </div>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={compactLayout}
                  onChange={(e) => setCompactLayout(e.target.checked)}
                />
                <span className="slider" />
              </label>
            </div>

            <div className="pref-option-row">
              <div>
                <div className="pref-option-label">Auto-salvar canvas</div>
                <div className="pref-option-desc">Salvar estado do workspace automaticamente</div>
              </div>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={autoSave}
                  onChange={(e) => setAutoSave(e.target.checked)}
                />
                <span className="slider" />
              </label>
            </div>

            <div className="pref-option-row">
              <div>
                <div className="pref-option-label">Mostrar dicas onboarding</div>
                <div className="pref-option-desc">Exibir tutorial na primeira execução</div>
              </div>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={showTips}
                  onChange={(e) => setShowTips(e.target.checked)}
                />
                <span className="slider" />
              </label>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn-primary" onClick={handleSave}>
            Salvar
          </button>
        </div>
      </div>
    </div>
  );
});

PreferencesModal.displayName = 'PreferencesModal';
