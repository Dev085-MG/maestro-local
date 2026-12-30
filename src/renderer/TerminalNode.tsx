import React, { memo, useEffect, useRef, useState } from 'react';
import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { subscribePtyData, subscribePtyExit } from './ptyBus';

export interface TerminalNodeData extends Record<string, unknown> {
  label: string;
  agentName: string;
  commandOverride?: string;
  cwd: string;
  peerCount: number;
  peerLabels: string[];
  onRename: (nodeId: string, label: string) => void;
  onChangeCwd: (nodeId: string) => void;
  onChangeCommand: (nodeId: string, commandOverride: string) => void;
  onInstruct: (nodeId: string) => void;
  onClose: (nodeId: string) => void;
}

export type TerminalFlowNode = Node<TerminalNodeData, 'terminal'>;

function shortPath(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return p;
  return `.../${parts.slice(-2).join('/')}`;
}

export const TerminalNode = memo(function TerminalNode({
  id,
  data,
  selected,
}: NodeProps<TerminalFlowNode>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);

  const [running, setRunning] = useState(true);
  const [exitCode, setExitCode] = useState<number | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [configFlash, setConfigFlash] = useState(false);
  const [editingLabel, setEditingLabel] = useState(false);
  const [draftLabel, setDraftLabel] = useState(data.label);
  const [editingCmd, setEditingCmd] = useState(false);
  const [draftCmd, setDraftCmd] = useState(data.commandOverride || '');

  useEffect(() => {
    setDraftLabel(data.label);
  }, [data.label]);

  useEffect(() => {
    setDraftCmd(data.commandOverride || '');
  }, [data.commandOverride]);

  const spawnParamsRef = useRef({
    label: data.label,
    agentName: data.agentName,
    commandOverride: data.commandOverride,
    cwd: data.cwd,
  });
  spawnParamsRef.current = {
    label: data.label,
    agentName: data.agentName,
    commandOverride: data.commandOverride,
    cwd: data.cwd,
  };

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'Consolas, "Cascadia Mono", "DejaVu Sans Mono", monospace',
      scrollback: 3000,
      theme: {
        background: '#101218',
        foreground: '#e6e8ee',
        cursor: '#60a5fa',
        selectionBackground: 'rgba(59, 130, 246, 0.35)',
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    termRef.current = term;
    fitRef.current = fit;

    try {
      fit.fit();
    } catch {
      // ignore initial layout before paint
    }

    // Ctrl+C copies when there is a selection, otherwise falls through as SIGINT.
    // Ctrl+V / Ctrl+Shift+V paste. Ctrl+Shift+C also copies (Linux convention).
    term.attachCustomKeyEventHandler(e => {
      if (e.type !== 'keydown') return true;
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && key === 'c') {
        const sel = term.getSelection();
        if (!sel) return true;
        navigator.clipboard.writeText(sel).catch(() => undefined);
        term.clearSelection();
        return false;
      }
      if (mod && key === 'v') {
        navigator.clipboard
          .readText()
          .then(text => {
            if (text) window.maestro.inputPty(id, text);
          })
          .catch(() => undefined);
        return false;
      }
      return true;
    });

    const inputDisp = term.onData(text => {
      window.maestro.inputPty(id, text);
    });
    const resizeDisp = term.onResize(({ cols, rows }) => {
      window.maestro.resizePty(id, cols, rows);
    });

    const unsubData = subscribePtyData(id, chunk => {
      term.write(chunk);
    });
    const unsubExit = subscribePtyExit(id, code => {
      setExitCode(code);
      setRunning(false);
    });

    const p = spawnParamsRef.current;
    window.maestro
      .spawnPty({
        nodeId: id,
        label: p.label,
        agentName: p.agentName,
        commandOverride: p.commandOverride,
        cwd: p.cwd,
        cols: term.cols || 80,
        rows: term.rows || 24,
      })
      .then(res => {
        if (!res.ok) {
          setRunning(false);
          term.write(`\r\nNao foi possivel abrir: ${res.error || 'erro desconhecido'}\r\n`);
        } else {
          setExitCode(null);
          setRunning(true);
          if (res.buffer) term.write(res.buffer);
        }
      });

    let raf: number | null = null;
    const ro = new ResizeObserver(() => {
      if (raf !== null) return;
      raf = requestAnimationFrame(() => {
        raf = null;
        try {
          const dims = fit.proposeDimensions();
          if (!dims) return;
          if (dims.cols !== term.cols || dims.rows !== term.rows) fit.fit();
        } catch {
          // ignore
        }
      });
    });
    ro.observe(el);

    return () => {
      if (raf !== null) cancelAnimationFrame(raf);
      ro.disconnect();
      unsubData();
      unsubExit();
      inputDisp.dispose();
      resizeDisp.dispose();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
  }, [id]);

  // Restart PTY automatically when cwd or commandOverride changes after mount
  const prevCwdRef = useRef(data.cwd);
  const prevCmdRef = useRef(data.commandOverride);
  useEffect(() => {
    if (prevCwdRef.current === data.cwd && prevCmdRef.current === data.commandOverride) {
      return;
    }
    prevCwdRef.current = data.cwd;
    prevCmdRef.current = data.commandOverride;
    setConfigFlash(true);
    handleRestart();
  }, [data.cwd, data.commandOverride]);

  useEffect(() => {
    if (!configFlash) return;
    const t = setTimeout(() => setConfigFlash(false), 1800);
    return () => clearTimeout(t);
  }, [configFlash]);

  useEffect(() => {
    if (!confirmClose) return;
    const t = setTimeout(() => setConfirmClose(false), 3000);
    return () => clearTimeout(t);
  }, [confirmClose]);

  async function handleRestart() {
    const term = termRef.current;
    if (!term) return;
    term.reset();
    const res = await window.maestro.restartPty({
      nodeId: id,
      label: data.label,
      agentName: data.agentName,
      commandOverride: data.commandOverride,
      cwd: data.cwd,
      cols: term.cols || 80,
      rows: term.rows || 24,
    });
    if (!res.ok) {
      setRunning(false);
      term.write(`Nao foi possivel abrir: ${res.error || 'erro desconhecido'}\r\n`);
    } else {
      setExitCode(null);
      setConfirmClose(false);
      setRunning(true);
    }
    term.focus();
  }

  function commitLabel() {
    const clean = draftLabel.trim();
    setEditingLabel(false);
    if (clean && clean !== data.label) {
      data.onRename(id, clean);
    } else {
      setDraftLabel(data.label);
    }
  }

  function commitCmd() {
    setEditingCmd(false);
    const clean = draftCmd.trim();
    if (clean !== (data.commandOverride || '')) {
      data.onChangeCommand(id, clean);
    }
  }

  return (
    <div
      className={`terminal-node${selected ? ' selected' : ''}${configFlash ? ' config-changed' : ''}`}
    >
      <NodeResizer
        minWidth={320}
        minHeight={220}
        isVisible={selected}
        lineStyle={{ borderColor: '#3b82f6' }}
        handleStyle={{ width: 9, height: 9, background: '#3b82f6', borderRadius: 2 }}
      />

      <Handle type="source" position={Position.Top} id="top" />
      <Handle type="source" position={Position.Right} id="right" />
      <Handle type="source" position={Position.Bottom} id="bottom" />
      <Handle type="source" position={Position.Left} id="left" />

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
              onChange={e => setDraftLabel(e.target.value)}
              onBlur={commitLabel}
              onKeyDown={e => {
                if (e.key === 'Enter') commitLabel();
                if (e.key === 'Escape') {
                  setDraftLabel(data.label);
                  setEditingLabel(false);
                }
              }}
            />
          ) : (
            <button
              type="button"
              className="node-label-btn nodrag"
              title="Clique para renomear (nome usado no comando enviar)"
              onClick={() => setEditingLabel(true)}
            >
              {data.label}
            </button>
          )}
          <span className="agent-badge">{data.agentName}</span>
        </div>

        <div className="terminal-actions nodrag">
          <button
            type="button"
            className="icon-btn"
            title="Enviar instrucao inicial sobre o comando enviar"
            onClick={() => data.onInstruct(id)}
          >
            Instruir
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Definir comando personalizado para este terminal"
            onClick={() => setEditingCmd(v => !v)}
          >
            Cmd
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Reiniciar processo do terminal"
            onClick={handleRestart}
          >
            ↻
          </button>
          <button
            type="button"
            className={`icon-btn close${confirmClose ? ' confirm' : ''}`}
            title={running ? 'Fechar terminal (processo em execucao)' : 'Fechar terminal'}
            onClick={() => {
              if (running && !confirmClose) {
                setConfirmClose(true);
                return;
              }
              data.onClose(id);
            }}
          >
            {confirmClose ? 'Fechar?' : '×'}
          </button>
        </div>
      </div>

      <div className="terminal-meta nodrag">
        <span
          className={`meta-path${configFlash ? ' config-changed' : ''}`}
          title={`Pasta de trabalho: ${data.cwd} (clique para alterar)`}
          onClick={() => data.onChangeCwd(id)}
        >
          📁 {shortPath(data.cwd)}
        </span>
        <span
          className="peer-hint"
          title={
            data.peerLabels.length > 0
              ? `Enviar com: enviar <destino> "mensagem" — vizinhos: ${data.peerLabels.join(', ')}`
              : 'Sem terminais conectados. Arraste uma linha ate outro terminal para liberar o enviar.'
          }
        >
          {data.peerLabels.length > 0
            ? `enviar → ${data.peerLabels.join(', ')}`
            : data.peerCount === 0
            ? 'Sem conexoes'
            : `${data.peerCount} conexoes`}
        </span>
      </div>

      {!running && (
        <div className="exited-bar nodrag">
          <span>
            Encerrado{exitCode !== null ? ` (codigo ${exitCode})` : ''}
          </span>
          <button type="button" className="icon-btn restart" onClick={handleRestart}>
            ↻ Reiniciar
          </button>
        </div>
      )}

      {editingCmd && (
        <div className="cmd-edit-row nodrag">
          <input
            placeholder="Comando customizado (vazio = padrao do perfil)"
            value={draftCmd}
            onChange={e => setDraftCmd(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') commitCmd();
              if (e.key === 'Escape') setEditingCmd(false);
            }}
          />
          <button type="button" className="icon-btn" onClick={commitCmd}>
            Aplicar
          </button>
        </div>
      )}

      <div
        ref={containerRef}
        className="terminal-body nodrag nowheel"
        onMouseDown={e => {
          e.stopPropagation();
          termRef.current?.focus();
        }}
      />
    </div>
  );
});
