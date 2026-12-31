import { ThemeContext } from './hooks/usePreferences';
import React, { memo, useEffect, useRef, useState } from 'react';
import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { subscribePtyData, subscribePtyExit } from './ptyBus';
import { TerminalNodeHeader } from './components/TerminalNodeHeader';
import { TerminalNodeFooter } from './components/TerminalNodeFooter';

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

export const TerminalNode = memo(function TerminalNode({
  id,
  data,
  selected,
}: NodeProps<TerminalFlowNode>) {
  const palette = React.useContext(ThemeContext);
  const terminalTheme = React.useMemo(() => ({
    background: palette.terminalBg, foreground: palette.terminalFg,
    cursor: palette.terminalCursor, selectionBackground: palette.terminalSelection,
  }), [palette]);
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
      theme: terminalTheme,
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
          .catch(() => undefined)
          .finally(() => term.focus());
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
    let cancelled = false;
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
        if (cancelled) return;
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
      cancelled = true;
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

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = terminalTheme;
  }, [terminalTheme]);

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
        lineStyle={{ borderColor: 'var(--accent-primary)' }}
        handleStyle={{ width: 9, height: 9, background: 'var(--accent-primary)', borderRadius: 2 }}
      />

      <Handle type="source" position={Position.Top} id="top" />
      <Handle type="source" position={Position.Right} id="right" />
      <Handle type="source" position={Position.Bottom} id="bottom" />
      <Handle type="source" position={Position.Left} id="left" />

      <TerminalNodeHeader
        label={data.label}
        agentName={data.agentName}
        running={running}
        editingLabel={editingLabel}
        draftLabel={draftLabel}
        confirmClose={confirmClose}
        onDraftLabelChange={setDraftLabel}
        onStartEditLabel={() => setEditingLabel(true)}
        onCommitLabel={commitLabel}
        onCancelEditLabel={() => {
          setDraftLabel(data.label);
          setEditingLabel(false);
        }}
        onInstruct={() => data.onInstruct(id)}
        onToggleCmd={() => setEditingCmd(v => !v)}
        onRestart={handleRestart}
        onCloseClick={() => {
          if (running && !confirmClose) {
            setConfirmClose(true);
            return;
          }
          data.onClose(id);
        }}
      />

      <TerminalNodeFooter
        cwd={data.cwd}
        peerLabels={data.peerLabels}
        peerCount={data.peerCount}
        configFlash={configFlash}
        onChangeCwd={() => data.onChangeCwd(id)}
      />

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
