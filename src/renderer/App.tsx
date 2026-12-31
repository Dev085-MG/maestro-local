import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type ReactFlowInstance,
  type Viewport,
} from '@xyflow/react';
import type {
  AgentStatus,
  BrokerStatus,
  MessageLogEntry,
  PersistedEdge,
  PersistedNode,
  WorkspaceState,
  NodeType,
  ShapeData,
  NoteData,
} from '../shared/types';
import { TerminalNode, type TerminalFlowNode } from './TerminalNode';
import { StickyNoteNode, type StickyNoteFlowNode } from './StickyNoteNode';
import { ShapeNode } from './components/ShapeNode';
import { PreferencesModal, type PreferencesData } from './components/PreferencesModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { OnboardingModal } from './components/OnboardingModal';
import { AppContainer } from './components/AppContainer';
import { MainArea } from './components/MainArea';
import { CanvasComponent } from './components/CanvasComponent';
import { PromptComposer } from './components/PromptComposer';
import { useWorkspace } from './WorkspaceContext';
import { usePreferences } from './hooks/usePreferences';
import { useDrawMode } from './hooks/useDrawMode';
import './components/Canvas.styles.css';
import '@xyflow/react/dist/style.css';
import { Toolbar } from './Toolbar';

const nodeTypes = {
  terminal: TerminalNode,
  note: StickyNoteNode,
  shape: ShapeNode
};

function nextUniqueLabel(agentName: string, existing: any[]): string {
  const base = agentName.replace(/\s+/g, '-');
  const used = new Set(existing.filter(n => n.type === 'terminal').map(n => n.data.label?.toLowerCase() || ''));
  let i = 1;
  while (used.has(`${base}-${i}`.toLowerCase())) i += 1;
  return `${base}-${i}`;
}

function countPeers(nodeId: string, edges: Edge[]): number {
  const peers = new Set<string>();
  for (const e of edges) {
    if (e.source === nodeId && e.target !== nodeId) peers.add(e.target);
    if (e.target === nodeId && e.source !== nodeId) peers.add(e.source);
  }
  return peers.size;
}

function peerLabelsFor(
  nodeId: string,
  byId: Map<string, string>,
  edges: Edge[]
): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const e of edges) {
    const peerId =
      e.source === nodeId && e.target !== nodeId
        ? e.target
        : e.target === nodeId && e.source !== nodeId
          ? e.source
          : null;
    if (!peerId || seen.has(peerId)) continue;
    seen.add(peerId);
    const label = byId.get(peerId);
    if (label) labels.push(label);
  }
  return labels;
}

function toPersistedNodes(nodes: any[]): PersistedNode[] {
  return nodes.map(n => {
    const base = {
      id: n.id,
      label: n.data.label || n.id,
      agentName: n.data.agentName || '',
      commandOverride: n.type === 'terminal' ? n.data.commandOverride : undefined,
      cwd: n.data.cwd || '',
      x: Math.round(n.position.x),
      y: Math.round(n.position.y),
      width: Math.round((typeof n.style?.width === 'number' ? n.style.width : n.measured?.width) || (n.type === 'note' ? 240 : 540)),
      height: Math.round((typeof n.style?.height === 'number' ? n.style.height : n.measured?.height) || (n.type === 'note' ? 240 : 360)),
      type: n.type as NodeType,
    };

    if (n.type === 'note') {
      return {
        ...base,
        data: {
          text: n.data.text || '',
          color: n.data.color || 'yellow',
        } as NoteData,
      };
    }

    if (n.type === 'shape') {
      return {
        ...base,
        data: {
          path: n.data.path,
          color: n.data.color,
          strokeWidth: n.data.strokeWidth,
          fill: n.data.fill,
        } as ShapeData,
      };
    }

    return base;
  });
}

function csvEscape(value: string | number | undefined | null): string {
  const s = value === undefined || value === null ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadTextFile(content: string, mimeType: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function toPersistedEdges(edges: Edge[]): PersistedEdge[] {
  return edges.map(e => ({
    id: e.id,
    source: e.source,
    target: e.target,
    sourceHandle: e.sourceHandle ?? null,
    targetHandle: e.targetHandle ?? null,
  }));
}

export function App() {
  const { workspace, setWorkspace, loaded } = useWorkspace();
  const {
    preferences,
    savePreferences,
    hasSeenOnboarding,
    markOnboardingSeen
  } = usePreferences();
  
  const {
    drawMode,
    enableDrawMode,
    disableDrawMode,
    startDrawing,
    updateDrawing,
    endDrawing
  } = useDrawMode();

  const [agents, setAgents] = useState<AgentStatus[]>([]);
  const [selectedAgent, setSelectedAgent] = useState<string>('Shell');
  const [nodes, setNodes, onNodesChange] = useNodesState<any>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [brokerStatus, setBrokerStatus] = useState<BrokerStatus>({
    paused: false,
    consecutiveCount: 0,
    maxConsecutiveMessages: 6,
    ipcPath: '',
  });
  const [messageLog, setMessageLog] = useState<MessageLogEntry[]>([]);
  const [showLog, setShowLog] = useState(false);
  const [logQuery, setLogQuery] = useState('');
  const [logStatusFilter, setLogStatusFilter] = useState<string>('all');
  const [activeEdgeIds, setActiveEdgeIds] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [showComposer, setShowComposer] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  
  const [draftsByTerminal, setDraftsByTerminal] = useState<Map<string, string>>(new Map());
  const [activeTerminalId, setActiveTerminalId] = useState<string | undefined>();
  const [initialViewport, setInitialViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [canvasReady, setCanvasReady] = useState(false);

  const rfRef = useRef<any>(null);
  const nodesRef = useRef<any[]>(nodes);
  nodesRef.current = nodes;
  const hydratedRef = useRef(false);
  const viewportRef = useRef<Viewport>({ x: 0, y: 0, zoom: 1 });
  const defaultCwdRef = useRef<string>('');
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const installedAgents = useMemo(() => agents.filter(a => a.installed), [agents]);

  // Modals shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === '?') {
        e.preventDefault();
        setShowShortcuts(prev => !prev);
      } else if (e.ctrlKey && e.key === ',') {
        e.preventDefault();
        setShowPrefs(prev => !prev);
      } else if (e.ctrlKey && e.key === 'd') {
        e.preventDefault();
        if (drawMode) disableDrawMode();
        else enableDrawMode();
      } else if (e.key === 'Escape' && drawMode) {
        disableDrawMode();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [drawMode, enableDrawMode, disableDrawMode]);

  // Onboarding check
  useEffect(() => {
    if (loaded && !hasSeenOnboarding) {
      setTimeout(() => setShowOnboarding(true), 1000);
    }
  }, [loaded, hasSeenOnboarding]);

  const handleRename = useCallback((nodeId: string, label: string) => {
    setNodes(curr => curr.map(n => (n.id === nodeId ? { ...n, data: { ...n.data, label } } : n)));
  }, [setNodes]);

  const handleChangeCwd = useCallback(async (nodeId: string) => {
    let currentCwd = defaultCwdRef.current;
    setNodes(curr => {
      const found = curr.find(n => n.id === nodeId);
      if (found) currentCwd = found.data.cwd;
      return curr;
    });
    const picked = await window.maestro.pickFolder(currentCwd);
    if (!picked) return;
    setNodes(curr => curr.map(n => (n.id === nodeId ? { ...n, data: { ...n.data, cwd: picked } } : n)));
    showToast('Pasta alterada; terminal reiniciando.');
  }, [setNodes, showToast]);

  const handleChangeCommand = useCallback((nodeId: string, commandOverride: string) => {
    setNodes(curr =>
      curr.map(n =>
        n.id === nodeId
          ? { ...n, data: { ...n.data, commandOverride: commandOverride || undefined } }
          : n
      )
    );
    showToast(commandOverride ? 'Comando alterado; terminal reiniciando.' : 'Comando personalizado removido; terminal reiniciando.');
  }, [setNodes, showToast]);

  const handleInstruct = useCallback(async (nodeId: string) => {
    const res = await window.maestro.sendInitInstruction(nodeId);
    if (!res.ok) showToast(res.error || 'Falha ao enviar instrucao.');
    else showToast('Instrucao do comando enviar entregue ao terminal.');
  }, [showToast]);

  const handleNoteTextChange = useCallback((nodeId: string, text: string, color?: string) => {
    setNodes(curr =>
      curr.map(n =>
        n.id === nodeId && n.type === 'note'
          ? { ...n, data: { ...n.data, text, color: color || n.data.color || 'yellow' } }
          : n
      )
    );
  }, [setNodes]);

  const handleCloseNode = useCallback(async (nodeId: string) => {
    const node = nodesRef.current.find(n => n.id === nodeId);
    if (node?.type === 'terminal') await window.maestro.killPty(nodeId);
    setNodes(curr => curr.filter(n => n.id !== nodeId));
    setEdges(curr => curr.filter(e => e.source !== nodeId && e.target !== nodeId));
  }, [setNodes, setEdges]);

  const buildFlowNode = useCallback(
    (p: PersistedNode, edgeList: Edge[], labelById?: Map<string, string>): any => {
      const base = {
        id: p.id,
        type: p.type || 'terminal',
        position: { x: p.x, y: p.y },
        style: { width: p.width, height: p.height },
      };

      if (p.type === 'note') {
        return {
          ...base,
          data: {
            label: p.label,
            text: (p.data as NoteData)?.text || '',
            color: (p.data as NoteData)?.color || 'yellow',
            onTextChange: handleNoteTextChange,
          },
        };
      }

      if (p.type === 'shape') {
        return {
          ...base,
          data: {
            path: (p.data as ShapeData)?.path || '',
            color: (p.data as ShapeData)?.color || '#8b5cf6',
            strokeWidth: (p.data as ShapeData)?.strokeWidth || 2,
            fill: (p.data as ShapeData)?.fill || 'none',
          },
        };
      }

      return {
        ...base,
        dragHandle: '.terminal-header',
        data: {
          label: p.label,
          agentName: p.agentName,
          commandOverride: p.commandOverride,
          cwd: p.cwd,
          peerCount: countPeers(p.id, edgeList),
          peerLabels: labelById ? peerLabelsFor(p.id, labelById, edgeList) : [],
          onRename: handleRename,
          onChangeCwd: handleChangeCwd,
          onChangeCommand: handleChangeCommand,
          onInstruct: handleInstruct,
          onClose: handleCloseNode,
        },
      };
    },
    [handleRename, handleChangeCwd, handleChangeCommand, handleInstruct, handleCloseNode, handleNoteTextChange]
  );

  useEffect(() => {
    if (!loaded || hydratedRef.current) return;
    hydratedRef.current = true;
    let cancelled = false;
    async function init() {
      const [agentList, status, log] = await Promise.all([
        window.maestro.getAgents(),
        window.maestro.getBrokerStatus(),
        window.maestro.getMessageLog(),
      ]);
      if (cancelled) return;
      setAgents(agentList);
      const inst = agentList.filter(a => a.installed);
      if (inst.length > 0) setSelectedAgent(inst[0].name);
      if (workspace.nodes.length > 0) defaultCwdRef.current = workspace.nodes[0].cwd;

      const flowEdges: Edge[] = workspace.edges.map(e => ({
        id: e.id, source: e.source, target: e.target,
        sourceHandle: e.sourceHandle ?? undefined, targetHandle: e.targetHandle ?? undefined,
      }));
      const labelById = new Map(workspace.nodes.map(n => [n.id, n.label]));
      const flowNodes = workspace.nodes.map(n => buildFlowNode(n, flowEdges, labelById));

      setNodes(flowNodes);
      setEdges(flowEdges);
      setInitialViewport(workspace.viewport);
      viewportRef.current = workspace.viewport;
      setBrokerStatus(status);
      setMessageLog(log);
      setCanvasReady(true);
    }
    init();
    return () => { cancelled = true; };
  }, [loaded, workspace, buildFlowNode, setNodes, setEdges]);

  useEffect(() => {
    const unsubStatus = window.maestro.onBrokerStatus(setBrokerStatus);
    const unsubMsg = window.maestro.onBrokerMessage(entry => {
      setMessageLog(prev => [...prev.slice(-199), entry]);
      if (entry.status === 'delivered' && entry.toId) {
        setEdges(currEdges => {
          const matched = currEdges.filter(e => (e.source === entry.fromId && e.target === entry.toId) || (e.target === entry.fromId && e.source === entry.toId));
          if (matched.length > 0) {
            const ids = matched.map(e => e.id);
            setActiveEdgeIds(prev => { const n = new Set(prev); ids.forEach(i => n.add(i)); return n; });
            setTimeout(() => { setActiveEdgeIds(prev => { const n = new Set(prev); ids.forEach(i => n.delete(i)); return n; }); }, 2200);
          }
          return currEdges;
        });
      } else if (entry.status === 'blocked' || entry.status === 'paused') {
        showToast(`${entry.fromName} → ${entry.toName}: ${entry.reason}`);
      }
    });
    return () => { unsubStatus(); unsubMsg(); };
  }, [setEdges, showToast]);

  const labelSignature = useMemo(() => nodes.map(n => `${n.id}:${n.data.label}`).join(','), [nodes]);

  useEffect(() => {
    if (!canvasReady) return;
    setNodes(curr => {
      const byId = new Map(curr.map(n => [n.id, n.data.label]));
      let changed = false;
      const nextNodes = curr.map(n => {
        if (n.type !== 'terminal') return n;
        const nextCount = countPeers(n.id, edges);
        const nextLabels = peerLabelsFor(n.id, byId, edges);
        const sameLabels = n.data.peerLabels.length === nextLabels.length && n.data.peerLabels.every((l: string, i: number) => l === nextLabels[i]);
        if (n.data.peerCount === nextCount && sameLabels) return n;
        changed = true;
        return { ...n, data: { ...n.data, peerCount: nextCount, peerLabels: nextLabels } };
      });
      return changed ? nextNodes : curr;
    });
  }, [edges, canvasReady, setNodes, labelSignature]);

  useEffect(() => {
    if (!canvasReady) return;
    const pNodes = toPersistedNodes(nodes);
    const pEdges = toPersistedEdges(edges);
    window.maestro.syncGraph(pNodes, pEdges);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      const state: WorkspaceState = {
        version: 1, nodes: pNodes, edges: pEdges, viewport: viewportRef.current,
        broker: { paused: brokerStatus.paused, maxConsecutiveMessages: brokerStatus.maxConsecutiveMessages },
      };
      window.maestro.saveWorkspace(state);
      setWorkspace(state);
    }, 250);
  }, [nodes, edges, brokerStatus.paused, brokerStatus.maxConsecutiveMessages, canvasReady, setWorkspace]);

  const handleConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target || connection.source === connection.target) return;
    setEdges(curr => {
      if (curr.some(e => (e.source === connection.source && e.target === connection.target) || (e.source === connection.target && e.target === connection.source))) return curr;
      return addEdge({ ...connection, id: `edge-${connection.source}-${connection.target}-${Date.now()}` }, curr);
    });
  }, [setEdges]);

  const handleAddTerminal = useCallback(() => {
    const agent = installedAgents.find(a => a.name === selectedAgent) || installedAgents[0];
    const agentName = agent ? agent.name : 'Shell';
    const id = `node-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const label = nextUniqueLabel(agentName, nodes);
    const persisted: PersistedNode = {
      id, label, agentName, cwd: nodes[nodes.length - 1]?.data.cwd || defaultCwdRef.current || '',
      x: 100 + Math.random() * 200, y: 100 + Math.random() * 200, width: 540, height: 360, type: 'terminal',
    };
    setNodes(curr => [...curr, buildFlowNode(persisted, edges, new Map(nodes.map(n => [n.id, n.data.label])))]);
  }, [installedAgents, selectedAgent, nodes, edges, buildFlowNode, setNodes]);

  const handleAddNote = useCallback(() => {
    const id = `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const persisted: PersistedNode = {
      id, label: 'Note', agentName: '', cwd: '',
      x: 100 + Math.random() * 200, y: 100 + Math.random() * 200, width: 240, height: 240, type: 'note',
      data: { text: 'Nova nota', color: 'yellow' },
    };
    setNodes(curr => [...curr, buildFlowNode(persisted, edges)]);
  }, [nodes, edges, buildFlowNode, setNodes]);

  const handleArrangeGrid = useCallback(() => {
    if (nodes.length === 0) return;
    const cols = Math.ceil(Math.sqrt(nodes.length));
    const cellW = Math.max(...nodes.map(n => (typeof n.style?.width === 'number' ? n.style.width : n.measured?.width) || 540)) + 32;
    const cellH = Math.max(...nodes.map(n => (typeof n.style?.height === 'number' ? n.style.height : n.measured?.height) || 360)) + 32;
    setNodes(curr => curr.map((n, i) => ({ ...n, position: { x: 50 + (i % cols) * cellW, y: 50 + Math.floor(i / cols) * cellH } })));
    requestAnimationFrame(() => rfRef.current?.fitView({ padding: 0.08, duration: 250 }));
    showToast('Terminais organizados em grade.');
  }, [nodes, setNodes, showToast]);

  const handleSwitchBranch = useCallback(async (name: string) => {
    try {
      const ws = await window.maestro.switchWorkspace(name);
      setWorkspace(ws);
      const flowEdges: Edge[] = ws.edges.map(e => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? undefined,
        targetHandle: e.targetHandle ?? undefined,
      }));
      const labelById = new Map(ws.nodes.map(n => [n.id, n.label]));
      const flowNodes = ws.nodes.map(n => buildFlowNode(n, flowEdges, labelById));
      setNodes(flowNodes);
      setEdges(flowEdges);
      setInitialViewport(ws.viewport);
      viewportRef.current = ws.viewport;
      showToast(`Alternado para branch: ${name}`);
    } catch (err: any) {
      showToast(err.message || 'Erro ao alternar branch');
    }
  }, [buildFlowNode, setNodes, setEdges, setWorkspace, showToast]);

  // Keyboard shortcuts Ctrl+1..9
  useEffect(() => {
    const handleKeyDown = async (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
        const num = parseInt(e.key, 10);
        if (num >= 1 && num <= 9) {
          e.preventDefault();
          const list = await window.maestro.listWorkspaces();
          if (list[num - 1]) {
            await handleSwitchBranch(list[num - 1].name);
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSwitchBranch]);

  const handleReloadAgents = useCallback(async () => {
    const updated = await window.maestro.reloadAgents();
    setAgents(updated);
    const inst = updated.filter(a => a.installed);
    if (inst.length > 0 && !inst.some(a => a.name === selectedAgent)) setSelectedAgent(inst[0].name);
    showToast(`${inst.length} agente(s) instalado(s) detectado(s).`);
  }, [selectedAgent, showToast]);

  const handleRemoveSelectedEdges = useCallback(() => {
    const removeSet = new Set(edges.filter(e => e.selected).map(e => e.id));
    if (removeSet.size > 0) setEdges(curr => curr.filter(e => !removeSet.has(e.id)));
  }, [edges, setEdges]);

  const handleDraftChange = useCallback((terminalId: string, text: string) => {
    setDraftsByTerminal(prev => {
      const next = new Map(prev);
      next.set(terminalId, text);
      return next;
    });
  }, []);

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

  const handleExportLogJson = useCallback(() => {
    downloadTextFile(JSON.stringify(filteredLog, null, 2), 'application/json', 'maestro-log.json');
  }, [filteredLog]);

  const handleExportLogCsv = useCallback(() => {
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
  }, [filteredLog]);

  const renderedEdges = useMemo<Edge[]>(() => edges.map(e => {
    const active = activeEdgeIds.has(e.id);
    return { ...e, animated: active, className: active ? 'edge-active' : undefined };
  }), [edges, activeEdgeIds]);

  const handleSendPrompt = useCallback(async (text: string) => {
    const res = await window.maestro.brokerSend(text);
    if (res.ok) setShowComposer(false);
    else showToast(res.error || 'Erro ao enviar mensagem ao broker');
  }, [showToast]);

  const handleCanvasMouseDown = useCallback((e: React.MouseEvent) => {
    if (!drawMode || !rfRef.current) return;
    const pos = rfRef.current.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    startDrawing(pos.x, pos.y);
  }, [drawMode, startDrawing]);

  const handleCanvasMouseMove = useCallback((e: React.MouseEvent) => {
    if (!drawMode || !rfRef.current) return;
    const pos = rfRef.current.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    updateDrawing(pos.x, pos.y);
  }, [drawMode, updateDrawing]);

  const handleCanvasMouseUp = useCallback(() => {
    if (!drawMode) return;
    const shapeData = endDrawing();
    if (shapeData) {
      const id = `shape-${Date.now()}`;
      // Calculate bounding box for the shape
      // For simplicity, we'll place it at the first point
      const persisted: PersistedNode = {
        id, label: 'Shape', agentName: '', cwd: '',
        x: 0, y: 0, width: 10000, height: 10000, // Large bounds for custom paths
        type: 'shape', data: shapeData,
      };
      setNodes(curr => [...curr, buildFlowNode(persisted, edges)]);
      disableDrawMode();
    }
  }, [drawMode, endDrawing, edges, buildFlowNode, setNodes, disableDrawMode]);

  const toolbarContent = (
    <div className="toolbar-group">
      <span className="brand">Maestro</span>
      <select value={selectedAgent} onChange={e => setSelectedAgent(e.target.value)}>
        {installedAgents.map(a => <option key={a.name} value={a.name}>{a.name}</option>)}
      </select>
      <button type="button" className="primary" onClick={() => setShowComposer(true)}>Prompt</button>
      <button type="button" className="primary" onClick={handleAddTerminal}>+ Terminal</button>
      <button type="button" className="note-btn" onClick={handleAddNote}>+ Nota</button>
      <button type="button" className={drawMode ? 'active' : ''} onClick={() => drawMode ? disableDrawMode() : enableDrawMode()} title="Modo Desenho (Ctrl+D)">
        {drawMode ? '✏️ Desenho ON' : '✏️ Desenho'}
      </button>
      <button type="button" onClick={handleArrangeGrid} disabled={nodes.length < 2}>Organizar</button>
      <button type="button" onClick={() => setShowPrefs(true)} title="Preferências (Ctrl+,)">⚙️</button>
      {edges.some(e => e.selected) && (
        <button type="button" className="danger" onClick={handleRemoveSelectedEdges}>Desconectar</button>
      )}
    </div>
  );

  return (
    <AppContainer
      header={<header className="toolbar">{toolbarContent}<Toolbar onNewNode={handleAddTerminal} onDeleteNode={handleRemoveSelectedEdges} onZoomIn={() => rfRef.current?.zoomIn()} onZoomOut={() => rfRef.current?.zoomOut()} onFitView={() => rfRef.current?.fitView()} canDelete={edges.some(e => e.selected)} /><div className="toolbar-group"><button type="button" onClick={() => setShowLog(v => !v)}>Log ({messageLog.length})</button></div></header>}
      footer={<footer className="hint-bar"><span>Maestro Local · Ctrl+? para atalhos · Ctrl+D modo desenho</span><span>{installedAgents.length} Agentes</span></footer>}
    >
      <MainArea>
        <div className="workspace-area">
          <div className={`canvas-wrap ${drawMode ? 'draw-mode' : ''}`} onMouseDown={handleCanvasMouseDown} onMouseMove={handleCanvasMouseMove} onMouseUp={handleCanvasMouseUp}>
            {loaded && (
              <CanvasComponent
                nodes={nodes} edges={edges} renderedEdges={renderedEdges} loaded={loaded}
                initialViewport={initialViewport} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange} onConnect={handleConnect}
                onEdgeDoubleClick={(_e, edge) => setEdges(curr => curr.filter(item => item.id !== edge.id))}
                onInit={instance => { rfRef.current = instance; }}
                onMoveEnd={(_e, vp) => { viewportRef.current = vp; }}
              />
            )}
          </div>
          {showLog && <aside className="log-drawer">
              <div className="log-header">
                <span>Mensagens ({messageLog.length})</span>
                <button type="button" className="icon-btn" onClick={handleExportLogJson} disabled={filteredLog.length === 0}>Exportar JSON</button>
                <button type="button" className="icon-btn" onClick={handleExportLogCsv} disabled={filteredLog.length === 0}>Exportar CSV</button>
                <button type="button" className="icon-btn" onClick={() => setShowLog(false)}>×</button>
              </div>
              <div className="log-list">
                {messageLog.length === 0 ? (
                  <div className="log-empty">Nenhuma mensagem ainda.</div>
                ) : (
                  [...messageLog].reverse().slice(0, 50).map(entry => (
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
            </aside>}
          {toast && <div className="toast">{toast}</div>}
        </div>
      </MainArea>

      <PreferencesModal isOpen={showPrefs} onClose={() => setShowPrefs(false)} onSave={savePreferences} initialTheme={preferences.theme} />
      <ShortcutsModal isOpen={showShortcuts} onClose={() => setShowShortcuts(false)} />
      <OnboardingModal isOpen={showOnboarding} onDismiss={() => { setShowOnboarding(false); markOnboardingSeen(); }} />

      <PromptComposer visible={showComposer} agents={agents} currentTerminal={activeTerminalId} draftsByTerminal={draftsByTerminal} onSend={handleSendPrompt} onDraftChange={handleDraftChange} onClose={() => setShowComposer(false)} />
    </AppContainer>
  );
}
