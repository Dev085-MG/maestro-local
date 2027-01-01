import React, { memo, useEffect, useState } from 'react';
import type { AgentLimitsReport, BrokerStatus } from '../../shared/types';

export interface AgentLimitsDrawerProps {
  report: AgentLimitsReport | null;
  brokerStatus: BrokerStatus;
  loading: boolean;
  onRefresh: () => void;
  onTogglePause: () => void;
  onResetCounter: () => void;
  onChangeMaxConsecutive: (limit: number) => void;
  onClose: () => void;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function formatResetTime(ts?: number): string | null {
  if (!ts || !Number.isFinite(ts)) return null;
  return new Date(ts).toLocaleString();
}

function ProgressBar({ percent, alert, critical }: { percent: number; alert?: boolean; critical?: boolean }) {
  return (
    <div className="limits-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clampPercent(percent))}>
      <div
        className={`limits-bar-fill${critical ? ' critical' : alert ? ' alert' : ''}`}
        style={{ width: `${clampPercent(percent)}%` }}
      />
    </div>
  );
}

export const AgentLimitsDrawer = memo(function AgentLimitsDrawer({
  report,
  brokerStatus,
  loading,
  onRefresh,
  onTogglePause,
  onResetCounter,
  onChangeMaxConsecutive,
  onClose,
}: AgentLimitsDrawerProps) {
  const status = report?.broker ?? brokerStatus;
  const max = status.maxConsecutiveMessages || 1;
  const percent = (status.consecutiveCount / max) * 100;
  const atLimitOrHigh = status.paused || percent >= 80;

  const [limitDraft, setLimitDraft] = useState(String(status.maxConsecutiveMessages));
  useEffect(() => {
    setLimitDraft(String(status.maxConsecutiveMessages));
  }, [status.maxConsecutiveMessages]);

  function commitLimit() {
    const parsed = Math.floor(Number(limitDraft));
    if (!Number.isFinite(parsed)) {
      setLimitDraft(String(status.maxConsecutiveMessages));
      return;
    }
    const clamped = Math.max(1, Math.min(100, parsed));
    setLimitDraft(String(clamped));
    if (clamped !== status.maxConsecutiveMessages) onChangeMaxConsecutive(clamped);
  }

  const quotas = report?.quotas ?? [];
  const perNode = report?.perNodeMessages ?? [];

  return (
    <aside className="limits-drawer" aria-label="Limites">
      <div className="limits-header">
        <span className="limits-title">Limites</span>
        <span className="limits-header-actions">
          <button
            type="button"
            className="icon-btn"
            title="Atualizar cotas"
            aria-label="Atualizar cotas"
            disabled={loading}
            onClick={onRefresh}
          >
            ↻
          </button>
          <button type="button" className="icon-btn" title="Fechar" aria-label="Fechar" onClick={onClose}>
            ×
          </button>
        </span>
      </div>

      <div className="limits-sections">
        <section className="limits-section" aria-label="Limite do Maestro">
          <h3>Limite do Maestro</h3>
          <div className={`limits-status ${status.paused ? 'paused' : ''}`}>
            <span>
              {status.consecutiveCount}/{status.maxConsecutiveMessages} mensagens seguidas
            </span>
            {status.paused && <span className="limits-paused-badge">PAUSADO</span>}
          </div>
          <ProgressBar percent={percent} alert={percent >= 80 && !status.paused} critical={status.paused} />
          <div className="limits-controls">
            <button type="button" className="icon-btn" onClick={onTogglePause}>
              {status.paused ? 'Retomar' : 'Pausar'}
            </button>
            <button type="button" className="icon-btn" onClick={onResetCounter}>
              Zerar
            </button>
            <label className="limits-max-field">
              Máx.
              <input
                type="number"
                min={1}
                max={100}
                value={limitDraft}
                aria-label="Máximo de mensagens consecutivas"
                onChange={e => setLimitDraft(e.target.value)}
                onBlur={commitLimit}
                onKeyDown={e => {
                  if (e.key === 'Enter') commitLimit();
                }}
              />
            </label>
          </div>
          {(status.paused || atLimitOrHigh) && (
            <p className="limits-note warning">
              {status.paused
                ? 'Envios pausados pelo usuário.'
                : 'Perto do limite anti-loop — resete ao intervir manualmente.'}
            </p>
          )}
        </section>

        <section className="limits-section" aria-label="Cotas locais dos agentes">
          <h3>Cotas locais dos agentes</h3>
          {loading && quotas.length === 0 && <p className="limits-note">Carregando cotas...</p>}
          {!loading && !report && <p className="limits-note">Sem dados de cotas.</p>}
          {[...quotas]
            .sort((a, b) => Number(b.available) - Number(a.available))
            .map(quota => (
            <article key={quota.agentName} className="limits-card">
              <div className="limits-card-head">
                <span className="limits-card-name">{quota.agentName}</span>
                {quota.plan && <span className="limits-card-plan">{quota.plan}</span>}
                <span className={`limits-avail ${quota.available ? 'on' : 'off'}`}>
                  {quota.available ? 'coletado' : 'broker-only'}
                </span>
              </div>
              {quota.available ? (
                <>
                  {quota.windows.map(window_ => {
                    const reset = formatResetTime(window_.resetsAt);
                    const windowLabel =
                      window_.label === 'primary'
                        ? 'Janela 5h'
                        : window_.label === 'secondary'
                          ? 'Semanal 7d'
                          : window_.label;
                    return (
                      <div key={window_.label} className="limits-window">
                        <div className="limits-window-head">
                          <span>{windowLabel}</span>
                          <span>
                            {Math.round(clampPercent(window_.usedPercent))}%
                            {reset ? ` · reseta ${reset}` : ''}
                          </span>
                        </div>
                        <ProgressBar percent={window_.usedPercent} alert={window_.usedPercent >= 80} />
                        {window_.detail && <p className="limits-note">{window_.detail}</p>}
                      </div>
                    );
                  })}
                  {typeof quota.tokensToday === 'number' && (
                    <p className="limits-note">Tokens hoje: {quota.tokensToday.toLocaleString()}</p>
                  )}
                </>
              ) : (
                <p className="limits-note">
                  {quota.note || 'Sem coleta local de cota — valendo apenas o limite do broker Maestro.'}
                </p>
              )}
            </article>
          ))}
        </section>

        <section className="limits-section" aria-label="Uso por agente no canvas">
          <h3>Uso por agente no canvas</h3>
          {perNode.length === 0 ? (
            <p className="limits-note">Nenhum terminal com estatísticas ainda.</p>
          ) : (
            <ul className="limits-node-list">
              {perNode.map(node => (
                <li key={node.nodeId} className="limits-node-item">
                  <span className="limits-node-label">
                    {node.label}
                    <span className="limits-node-agent">{node.agentName}</span>
                  </span>
                  <span className="limits-node-counts">
                    ↑ {node.sent} · ↓ {node.received} · ⦸ {node.blocked} · 🔗 {node.connectedPeers}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </aside>
  );
});
