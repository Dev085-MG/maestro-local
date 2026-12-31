import React, { memo } from 'react';

export interface TerminalNodeHeaderProps {
  label: string;
  agentName: string;
  running: boolean;
  editingLabel: boolean;
  draftLabel: string;
  confirmClose: boolean;
  onDraftLabelChange: (value: string) => void;
  onStartEditLabel: () => void;
  onCommitLabel: () => void;
  onCancelEditLabel: () => void;
  onInstruct: () => void;
  onToggleCmd: () => void;
  onRestart: () => void;
  onCloseClick: () => void;
}

export const TerminalNodeHeader = memo(function TerminalNodeHeader({
  label,
  agentName,
  running,
  editingLabel,
  draftLabel,
  confirmClose,
  onDraftLabelChange,
  onStartEditLabel,
  onCommitLabel,
  onCancelEditLabel,
  onInstruct,
  onToggleCmd,
  onRestart,
  onCloseClick,
}: TerminalNodeHeaderProps) {
  return (
    <div className="terminal-header">
      <div className="terminal-title-group">
        <span
          className={`status-dot ${running ? 'running' : 'exited'}`}
          title={running ? 'Em execucao' : 'Encerrado'}
        />
        {editingLabel ? (
          <input
            className="node-label-input nodrag"
            value={draftLabel}
            autoFocus
            onChange={e => onDraftLabelChange(e.target.value)}
            onBlur={onCommitLabel}
            onKeyDown={e => {
              if (e.key === 'Enter') onCommitLabel();
              if (e.key === 'Escape') onCancelEditLabel();
            }}
          />
        ) : (
          <button
            type="button"
            className="node-label-btn nodrag"
            title="Clique para renomear (nome usado no comando enviar)"
            onClick={onStartEditLabel}
          >
            {label}
          </button>
        )}
        <span className="agent-badge">{agentName}</span>
      </div>

      <div className="terminal-actions nodrag">
        <button
          type="button"
          className="icon-btn"
          title="Enviar instrucao inicial sobre o comando enviar"
          onClick={onInstruct}
        >
          Instruir
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Definir comando personalizado para este terminal"
          onClick={onToggleCmd}
        >
          Cmd
        </button>
        <button
          type="button"
          className="icon-btn"
          title="Reiniciar processo do terminal"
          onClick={onRestart}
        >
          ↻
        </button>
        <button
          type="button"
          className={`icon-btn close${confirmClose ? ' confirm' : ''}`}
          title={running ? 'Fechar terminal (processo em execucao)' : 'Fechar terminal'}
          onClick={onCloseClick}
        >
          {confirmClose ? 'Fechar?' : '×'}
        </button>
      </div>
    </div>
  );
});
