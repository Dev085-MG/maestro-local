import React, { memo, useMemo } from 'react';
import type { MessageLogEntry } from '../../shared/types';

export interface MessageLogDrawerProps {
  messageLog: MessageLogEntry[];
  logQuery: string;
  logStatusFilter: string;
  onLogQueryChange: (value: string) => void;
  onLogStatusFilterChange: (value: string) => void;
  onClose: () => void;
}

function csvEscape(value: string | number | undefined | null): string {
  const raw = value === undefined || value === null ? '' : String(value);
  // Prevent spreadsheet formula injection when CSV is opened in Excel/Sheets
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function downloadTextFile(content: string, mimeType: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const MessageLogDrawer = memo(function MessageLogDrawer({
  messageLog,
  logQuery,
  logStatusFilter,
  onLogQueryChange,
  onLogStatusFilterChange,
  onClose,
}: MessageLogDrawerProps) {
  const filteredLog = useMemo(() => {
    const q = logQuery.trim().toLowerCase();
    return messageLog.filter(entry => {
      if (logStatusFilter !== 'all' && entry.status !== logStatusFilter) return false;
      if (!q) return true;
      return [entry.fromName, entry.toName, entry.text, entry.reason ?? ''].some(s =>
        s.toLowerCase().includes(q)
      );
    });
  }, [messageLog, logQuery, logStatusFilter]);

  const filterActive = logQuery.trim() !== '' || logStatusFilter !== 'all';

  function handleExportLogJson() {
    downloadTextFile(JSON.stringify(filteredLog, null, 2), 'application/json', 'maestro-log.json');
  }

  function handleExportLogCsv() {
    const header = 'timestamp,fromId,fromName,toId,toName,text,status,reason';
    const rows = filteredLog.map(entry =>
      [
        new Date(entry.timestamp).toISOString(),
        entry.fromId,
        entry.fromName,
        entry.toId ?? '',
        entry.toName,
        entry.text,
        entry.status,
        entry.reason ?? '',
      ]
        .map(csvEscape)
        .join(',')
    );
    // BOM so spreadsheet apps detect UTF-8 accents correctly
    downloadTextFile('\uFEFF' + [header, ...rows].join('\n'), 'text/csv;charset=utf-8', 'maestro-log.csv');
  }

  return (
    <aside className="log-drawer">
      <div className="log-header">
        <span className="log-title">
          Mensagens ({filterActive ? `${filteredLog.length}/${messageLog.length}` : messageLog.length})
        </span>
        <button type="button" className="icon-btn" onClick={handleExportLogJson} disabled={filteredLog.length === 0}>Exportar JSON</button>
        <button type="button" className="icon-btn" onClick={handleExportLogCsv} disabled={filteredLog.length === 0}>Exportar CSV</button>
        <button type="button" className="icon-btn" onClick={onClose}>×</button>
      </div>
      <div className="log-filters">
        <input
          type="search"
          placeholder="Buscar no log..."
          value={logQuery}
          onChange={e => onLogQueryChange(e.target.value)}
        />
        <select value={logStatusFilter} onChange={e => onLogStatusFilterChange(e.target.value)}>
          <option value="all">Todos</option>
          <option value="delivered">Entregues</option>
          <option value="blocked">Bloqueadas</option>
          <option value="paused">Pausadas</option>
          <option value="error">Erros</option>
        </select>
      </div>
      <div className="log-list">
        {messageLog.length === 0 ? (
          <div className="log-empty">Nenhuma mensagem ainda.</div>
        ) : filteredLog.length === 0 ? (
          <div className="log-empty">Nenhuma mensagem corresponde ao filtro.</div>
        ) : (
          [...filteredLog].reverse().slice(0, 50).map(entry => (
            <div key={entry.id} className={`log-item status-${entry.status}`}>
              <div className="log-item-head">
                <span>{entry.fromName} → {entry.toName}</span>
                <span className="log-time">{new Date(entry.timestamp).toLocaleTimeString()}</span>
              </div>
              <div className="log-text">{entry.text}</div>
              {entry.reason && <div className="log-reason">{entry.reason}</div>}
            </div>
          ))
        )}
      </div>
    </aside>
  );
});
