import React, { memo } from 'react';

export interface TerminalNodeFooterProps {
  cwd: string;
  peerLabels: string[];
  peerCount: number;
  configFlash: boolean;
  onChangeCwd: () => void;
}

function shortPath(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return p;
  return `.../${parts.slice(-2).join('/')}`;
}

export const TerminalNodeFooter = memo(function TerminalNodeFooter({
  cwd,
  peerLabels,
  peerCount,
  configFlash,
  onChangeCwd,
}: TerminalNodeFooterProps) {
  return (
    <div className="terminal-meta nodrag">
      <span
        className={`meta-path${configFlash ? ' config-changed' : ''}`}
        title={`Pasta de trabalho: ${cwd} (clique para alterar)`}
        onClick={onChangeCwd}
      >
        📁 {shortPath(cwd)}
      </span>
      <span
        className="peer-hint"
        title={
          peerLabels.length > 0
            ? `Enviar com: enviar <destino> "mensagem" — vizinhos: ${peerLabels.join(', ')}`
            : 'Sem terminais conectados. Arraste uma linha ate outro terminal para liberar o enviar.'
        }
      >
        {peerLabels.length > 0
          ? `enviar → ${peerLabels.join(', ')}`
          : peerCount === 0
          ? 'Sem conexoes'
          : `${peerCount} conexoes`}
      </span>
    </div>
  );
});
