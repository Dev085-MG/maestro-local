import React, { memo, useState } from 'react';
import { THEME_DEFAULTS, type ThemeColors, type ThemeId } from '../../shared/config';

interface PreferencesModalProps {
  onClose: () => void;
  onSave: (prefs: Partial<PreferencesData>) => void;
  preferences: PreferencesData;
}

export interface PreferencesData {
  theme: ThemeId;
  customColors?: Partial<ThemeColors>;
  compactLayout: boolean;
  autoSave: boolean;
  showTips: boolean;
  showZoomOverlay: boolean;
  showMinimap: boolean;
}

const colorLabels: Record<keyof ThemeColors, string> = {
  bgPrimary: 'Fundo principal', bgSecondary: 'Fundo secundário', bgTertiary: 'Fundo terciário',
  bgSurface: 'Superfícies', bgElevated: 'Painéis elevados', textPrimary: 'Texto principal',
  textSecondary: 'Texto secundário', textMuted: 'Texto discreto', accent: 'Destaque',
  border: 'Bordas', canvasGrid: 'Grade do canvas', terminalBg: 'Fundo do terminal',
  terminalFg: 'Texto do terminal', terminalCursor: 'Cursor', terminalSelection: 'Seleção do terminal',
};

export const PreferencesModal = memo(function PreferencesModal({
  onClose, onSave, preferences,
}: PreferencesModalProps) {
  const { theme } = preferences;
  const customColors = { ...THEME_DEFAULTS.custom, ...preferences.customColors };
  const [compactLayout, setCompactLayout] = useState(preferences.compactLayout ?? false);
  const [autoSave, setAutoSave] = useState(preferences.autoSave ?? true);
  const [showTips, setShowTips] = useState(preferences.showTips ?? true);
  const [showZoomOverlay, setShowZoomOverlay] = useState(preferences.showZoomOverlay ?? true);
  const [showMinimap, setShowMinimap] = useState(preferences.showMinimap ?? false);

  const handleSave = () => {
    onSave({
      compactLayout,
      autoSave,
      showTips,
      showZoomOverlay,
      showMinimap,
    });
    onClose();
  };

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
              {Object.values({ ...THEME_DEFAULTS, custom: customColors }).map((themeConfig) => (
                <button
                  key={themeConfig.id}
                  type="button"
                  className={`theme-card ${theme === themeConfig.id ? 'active' : ''}`}
                  aria-pressed={theme === themeConfig.id}
                  onClick={() => onSave({ theme: themeConfig.id })}
                  title={themeConfig.name}
                >
                  <div
                    className="theme-card-preview"
                    style={{
                      background: `linear-gradient(135deg, ${themeConfig.bgPrimary} 0%, ${themeConfig.bgSecondary} 100%)`,
                    }}
                  >
                    <span style={{ color: themeConfig.textPrimary }}>Aa</span>
                    <i style={{ background: themeConfig.accent }} />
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
              {(Object.keys(colorLabels) as (keyof ThemeColors)[]).map(
                (key) => (
                  <div key={key} className="color-picker-row">
                    <label htmlFor={`color-${key}`}>{colorLabels[key]}</label>
                    <input
                      type="color"
                      id={`color-${key}`}
                      value={customColors[key]}
                      onChange={(e) => onSave({ customColors: { ...preferences.customColors, [key]: e.target.value } })}
                      aria-label={`Cor ${key}`}
                    />
                    <input
                      type="text"
                      key={customColors[key]}
                      defaultValue={customColors[key]}
                      aria-label={colorLabels[key] + ' em hexadecimal'}
                      maxLength={7}
                      onChange={e => {
                        const value = e.target.value;
                        if (/^#[0-9a-f]{6}$/i.test(value)) {
                          onSave({ customColors: { ...preferences.customColors, [key]: value } });
                        }
                      }}
                      onBlur={e => { e.target.value = customColors[key]; }}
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

            <div className="pref-option-row">
              <div>
                <div className="pref-option-label">Mostrar controle de zoom</div>
                <div className="pref-option-desc">Exibir pílula de zoom no canto inferior direito</div>
              </div>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={showZoomOverlay}
                  onChange={(e) => setShowZoomOverlay(e.target.checked)}
                />
                <span className="slider" />
              </label>
            </div>

            <div className="pref-option-row">
              <div>
                <div className="pref-option-label">Mostrar minimapa</div>
                <div className="pref-option-desc">Exibir miniatura de navegação do canvas</div>
              </div>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  checked={showMinimap}
                  onChange={(e) => setShowMinimap(e.target.checked)}
                />
                <span className="slider" />
              </label>
            </div>
          </div>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onClose}>
            Fechar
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
