import React, { memo } from 'react';

export interface ShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface Shortcut {
  keys: string[];
  description: string;
  category: string;
}

const SHORTCUTS: Shortcut[] = [
  // Canvas/Navigation
  { keys: ['Ctrl', '+'], description: 'Aumentar zoom', category: 'Canvas' },
  { keys: ['Ctrl', '-'], description: 'Diminuir zoom', category: 'Canvas' },
  { keys: ['Ctrl', '0'], description: 'Resetar zoom', category: 'Canvas' },
  { keys: ['Shift', 'F'], description: 'Ajustar vista ao canvas', category: 'Canvas' },

  // Drawing/Shapes
  { keys: ['Ctrl', 'D'], description: 'Ativar modo desenho', category: 'Desenho' },
  { keys: ['Escape'], description: 'Sair modo desenho', category: 'Desenho' },

  // Node Operations
  { keys: ['Ctrl', 'N'], description: 'Novo terminal', category: 'Nós' },
  { keys: ['Ctrl', 'Shift', 'N'], description: 'Nova nota sticky', category: 'Nós' },
  { keys: ['Delete'], description: 'Deletar selecionado', category: 'Nós' },

  // Editor/UI
  { keys: ['Ctrl', ','], description: 'Abrir Preferências', category: 'Interface' },
  { keys: ['Ctrl', '?'], description: 'Ver atalhos (este menu)', category: 'Interface' },
  { keys: ['Ctrl', 'L'], description: 'Alternar log de mensagens', category: 'Interface' },

  // Broker
  { keys: ['Ctrl', 'P'], description: 'Pausar/retomar mensagens', category: 'Agentes' },
];

export const ShortcutsModal = memo(function ShortcutsModal({
  isOpen,
  onClose,
}: ShortcutsModalProps) {
  if (!isOpen) return null;

  const categories = Array.from(new Set(SHORTCUTS.map(s => s.category)));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-container" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h2>⌨️ Atalhos de Teclado</h2>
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
          {categories.map(category => (
            <div key={category} className="modal-section">
              <div className="modal-section-label">{category}</div>
              <div className="shortcuts-list">
                {SHORTCUTS.filter(s => s.category === category).map(
                  (shortcut, idx) => (
                    <div key={idx} className="shortcut-row">
                      <span className="shortcut-desc">{shortcut.description}</span>
                      <div className="shortcut-keys">
                        {shortcut.keys.map((key, i) => (
                          <React.Fragment key={i}>
                            {i > 0 && <span style={{ margin: '0 2px' }}>+</span>}
                            <kbd className="shortcut-key">{key}</kbd>
                          </React.Fragment>
                        ))}
                      </div>
                    </div>
                  )
                )}
              </div>
            </div>
          ))}
        </div>

        <div className="modal-footer">
          <button
            type="button"
            className="btn-secondary"
            onClick={onClose}
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
});

ShortcutsModal.displayName = 'ShortcutsModal';
