import React, { memo } from 'react';

export interface OnboardingModalProps {
  isOpen: boolean;
  onDismiss: () => void;
  onStartTour?: () => void;
}

export const OnboardingModal = memo(function OnboardingModal({
  isOpen,
  onDismiss,
  onStartTour,
}: OnboardingModalProps) {
  if (!isOpen) return null;

  const tips = [
    'Clique no ícone "+" para adicionar novos terminais com agentes de IA',
    'Conecte pontos azuis nos terminais para permitir comunicação entre agentes',
    'Use o Canvas para organizar múltiplos agentes que podem colaborar',
    'Duplo clique em uma conexão para desconectar dois agentes',
    'Pressione Ctrl+? para ver todos os atalhos disponíveis',
    'Use as Preferências para customizar tema, cores e layout',
  ];

  return (
    <div className="onboarding-overlay">
      <div className="onboarding-card">
        <div className="onboarding-icon">🎭</div>
        <h2 className="onboarding-title">Bem-vindo ao Maestro Local</h2>
        <p className="onboarding-subtitle">
          Uma ferramenta desktop para orquestrar múltiplos agentes de IA em um canvas
          interativo. Comece a usar os dicas abaixo ou explore por conta própria.
        </p>

        <ul className="onboarding-tips">
          {tips.map((tip, i) => (
            <li key={i}>{tip}</li>
          ))}
        </ul>

        <div className="onboarding-actions">
          <button
            type="button"
            className="onboarding-btn secondary"
            onClick={onDismiss}
          >
            Ignorar
          </button>
          <button
            type="button"
            className="onboarding-btn primary"
            onClick={() => {
              onStartTour?.();
              onDismiss();
            }}
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
});

OnboardingModal.displayName = 'OnboardingModal';
