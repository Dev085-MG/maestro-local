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
  PortalData,
  AgentLimitsReport,
} from '../shared/types';
import { TerminalNode, type TerminalFlowNode } from './TerminalNode';
import { PortalNode } from './PortalNode';
import { StickyNoteNode, type StickyNoteFlowNode } from './StickyNoteNode';
import { ShapeNode } from './components/ShapeNode';
import { PreferencesModal } from './components/PreferencesModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { OnboardingModal } from './components/OnboardingModal';
import { AppContainer } from './components/AppContainer';
import { MainArea } from './components/MainArea';
import { CanvasComponent } from './components/CanvasComponent';
import { PromptComposer } from './components/PromptComposer';
import { MessageLogDrawer } from './components/MessageLogDrawer';
import { WorkspaceSidebar } from './components/WorkspaceSidebar';
import { AgentLimitsDrawer } from './components/AgentLimitsDrawer';
import { useWorkspace } from './WorkspaceContext';
import { THEME_DEFAULTS, type ThemeId } from '../shared/config';
import { ThemeContext, usePreferences } from './hooks/usePreferences';
import { useDrawMode } from './hooks/useDrawMode';
import './components/Canvas.styles.css';
import '@xyflow/react/dist/style.css';
import { Toolbar } from './Toolbar';

const nodeTypes = {
  terminal: TerminalNode,
  note: StickyNoteNode,
  shape: ShapeNode,
  portal: PortalNode
};

function nextUniqueLabel(agentName: string, existing: any[]): string {
  const base = agentName.replace(/\s+/g, '-');
  const used = new Set(existing.filter(n => n.type === 'terminal').map(n => n.data.label?.toLowerCase() || ''));
  let i = 1;
  while (used.has(`${base}-${i}`.toLowerCase())) i += 1;
  return `${base}-${i}`;
}

function terminalIdSet(nodes: Array<{ id: string; type?: string | null }>): Set<string> {
  return new Set(
    nodes.filter(n => !n.type || n.type === 'terminal').map(n => n.id)
  );
}

function countPeers(
  nodeId: string,
  edges: Edge[],
  terminalIds?: ReadonlySet<string>
): number {
  const peers = new Set<string>();
  for (const e of edges) {
    if (e.source === nodeId && e.target !== nodeId) peers.add(e.target);
    if (e.target === nodeId && e.source !== nodeId) peers.add(e.source);
  }
  if (!terminalIds) return peers.size;
  let count = 0;
  for (const id of peers) if (terminalIds.has(id)) count += 1;
  return count;
}

function peerLabelsFor(
  nodeId: string,
  byId: Map<string, string>,
  edges: Edge[],
  terminalIds?: ReadonlySet<string>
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
    if (terminalIds && !terminalIds.has(peerId)) continue;
    seen.add(peerId);
    const label = byId.get(peerId);
    if (label) labels.push(label);
  }
  return labels;
}

function isTypingTarget(e: KeyboardEvent): boolean {
  const target = e.target as HTMLElement | null;
  return !!target?.closest?.('.xterm, input, textarea, select, [contenteditable]');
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

    if (n.type === 'portal') {
      return {
        ...base,
        data: {
          url: n.data.url || '',
          title: n.data.title || '',
          platform: 'web',
        } as PortalData,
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
  const { workspace, setWorkspace, loaded, catalog, activeWorkspace, refreshCatalog } = useWorkspace();
  const {
    theme, setTheme, preferences,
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
    endDrawing,
    previewPath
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
  const [showLimits, setShowLimits] = useState(false);
  const [limitsReport, setLimitsReport] = useState<AgentLimitsReport | null>(null);
  const [limitsLoading, setLimitsLoading] = useState(false);
  const [logQuery, setLogQuery] = useState('');
  const [logStatusFilter, setLogStatusFilter] = useState<string>('all');
  const [activeEdgeIds, setActiveEdgeIds] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [showSidebar, setShowSidebar] = useState(false);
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
  const edgesRef = useRef<Edge[]>(edges);
  edgesRef.current = edges;
  const historyRef = useRef<{
    past: Array<{ nodes: PersistedNode[]; edges: PersistedEdge[] }>;
    future: Array<{ nodes: PersistedNode[]; edges: PersistedEdge[] }>;
  }>({ past: [], future: [] });
  const [historyCounts, setHistoryCounts] = useState({ past: 0, future: 0 });
  const hydratedRef = useRef(false);
  const viewportRef = useRef<Viewport>({ x: 0, y: 0, zoom: 1 });
  const defaultCwdRef = useRef<string>('');
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  }, []);

  const syncHistoryCounts = useCallback(() => {
    setHistoryCounts({
      past: historyRef.current.past.length,
      future: historyRef.current.future.length,
    });
  }, []);

  const pushHistory = useCallback(() => {
    const snap = {
      nodes: toPersistedNodes(nodesRef.current),
      edges: toPersistedEdges(edgesRef.current),
    };
    const nextPast = [...historyRef.current.past.slice(-49), snap];
    historyRef.current = { past: nextPast, future: [] };
    syncHistoryCounts();
  }, [syncHistoryCounts]);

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
      } else if (e.ctrlKey && e.key === 'd' && !isTypingTarget(e)) {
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
    const found = nodesRef.current.find(n => n.id === nodeId);
    const currentCwd = found?.data?.cwd || defaultCwdRef.current;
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

  const handlePortalChange = useCallback(
    (nodeId: string, patch: { url?: string; title?: string }) => {
      setNodes(curr =>
        curr.map(n =>
          n.id === nodeId && n.type === 'portal' ? { ...n, data: { ...n.data, ...patch } } : n
        )
      );
    },
    [setNodes]
  );

  const handleCloseNode = useCallback(async (nodeId: string) => {
    pushHistory();
    const node = nodesRef.current.find(n => n.id === nodeId);
    if (node?.type === 'terminal') await window.maestro.killPty(nodeId);
    if (node?.type === 'portal') {
      try {
        await window.maestro.unregisterPortalWebContents(nodeId);
      } catch {
        // portal já desregistrado no unmount do PortalNode
      }
    }
    setNodes(curr => curr.filter(n => n.id !== nodeId));
    setEdges(curr => curr.filter(e => e.source !== nodeId && e.target !== nodeId));
  }, [pushHistory, setNodes, setEdges]);

  const buildFlowNode = useCallback(
    (p: PersistedNode, edgeList: Edge[], labelById?: Map<string, string>, terminalIds?: ReadonlySet<string>): any => {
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

      if (p.type === 'portal') {
        return {
          ...base,
          dragHandle: '.portal-header',
          data: {
            label: p.label,
            url: (p.data as PortalData)?.url || 'https://example.com',
            title: (p.data as PortalData)?.title || '',
            platform: 'web' as const,
            connectedAgents: labelById ? peerLabelsFor(p.id, labelById, edgeList, terminalIds) : [],
            onRename: handleRename,
            onPortalChange: handlePortalChange,
            onClose: handleCloseNode,
          },
        };
      }

      if (p.type === 'shape') {
        return {
          ...base,
          width: p.width,
          height: p.height,
          data: {
            path: (p.data as ShapeData)?.path || '',
            color: (p.data as ShapeData)?.color || '#8b5cf6',
            strokeWidth: (p.data as ShapeData)?.strokeWidth || 2,
            fill: (p.data as ShapeData)?.fill || 'none',
            width: p.width,
            height: p.height,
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
          peerCount: countPeers(p.id, edgeList, terminalIds),
          peerLabels: labelById ? peerLabelsFor(p.id, labelById, edgeList, terminalIds) : [],
          onRename: handleRename,
          onChangeCwd: handleChangeCwd,
          onChangeCommand: handleChangeCommand,
          onInstruct: handleInstruct,
          onClose: handleCloseNode,
        },
      };
    },
    [handleRename, handleChangeCwd, handleChangeCommand, handleInstruct, handleCloseNode, handleNoteTextChange, handlePortalChange]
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
      const flowNodes = workspace.nodes.map(n =>
        buildFlowNode(n, flowEdges, labelById, terminalIdSet(workspace.nodes))
      );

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
      const terminalIds = terminalIdSet(curr);
      let changed = false;
      const nextNodes = curr.map(n => {
        if (n.type !== 'terminal' && n.type !== 'portal') return n;
        const nextLabels = peerLabelsFor(n.id, byId, edges, terminalIds);
        if (n.type === 'portal') {
          const current: string[] = n.data.connectedAgents ?? [];
          const sameAgents =
            current.length === nextLabels.length &&
            current.every((l: string, i: number) => l === nextLabels[i]);
          if (sameAgents) return n;
          changed = true;
          return { ...n, data: { ...n.data, connectedAgents: nextLabels } };
        }
        const nextCount = countPeers(n.id, edges, terminalIds);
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
    dirtyRef.current = true;
    const timer = setTimeout(() => {
      const state: WorkspaceState = {
        version: 1, nodes: pNodes, edges: pEdges, viewport: viewportRef.current,
        broker: { paused: brokerStatus.paused, maxConsecutiveMessages: brokerStatus.maxConsecutiveMessages },
      };
      void window.maestro.saveWorkspace(state).then(() => {
        if (saveTimerRef.current === timer) dirtyRef.current = false;
      });
      setWorkspace(state);
    }, 250);
    saveTimerRef.current = timer;
  }, [nodes, edges, brokerStatus.paused, brokerStatus.maxConsecutiveMessages, canvasReady, setWorkspace]);

  const handleConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target || connection.source === connection.target) return;
    const exists = edgesRef.current.some(
      e =>
        (e.source === connection.source && e.target === connection.target) ||
        (e.source === connection.target && e.target === connection.source)
    );
    if (exists) return;
    pushHistory();
    setEdges(curr =>
      addEdge({ ...connection, id: `edge-${connection.source}-${connection.target}-${Date.now()}` }, curr)
    );
  }, [pushHistory, setEdges]);

  const handleAddTerminal = useCallback(() => {
    pushHistory();
    const agent = installedAgents.find(a => a.name === selectedAgent) || installedAgents[0];
    const agentName = agent ? agent.name : 'Shell';
    const id = `node-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const label = nextUniqueLabel(agentName, nodes);
    const persisted: PersistedNode = {
      id, label, agentName, cwd: activeWorkspace?.dir || nodes[nodes.length - 1]?.data.cwd || defaultCwdRef.current || '',
      x: 100 + Math.random() * 200, y: 100 + Math.random() * 200, width: 540, height: 360, type: 'terminal',
    };
    setNodes(curr => [...curr, buildFlowNode(persisted, edges, new Map(nodes.map(n => [n.id, n.data.label])), terminalIdSet([...nodes, persisted]))]);
  }, [pushHistory, installedAgents, selectedAgent, nodes, edges, buildFlowNode, setNodes, activeWorkspace]);

  const handleAddNote = useCallback(() => {
    pushHistory();
    const id = `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const persisted: PersistedNode = {
      id, label: 'Note', agentName: '', cwd: '',
      x: 100 + Math.random() * 200, y: 100 + Math.random() * 200, width: 240, height: 240, type: 'note',
      data: { text: 'Nova nota', color: 'yellow' },
    };
    setNodes(curr => [...curr, buildFlowNode(persisted, edges)]);
  }, [pushHistory, nodes, edges, buildFlowNode, setNodes]);

  const handleAddPortal = useCallback(() => {
    pushHistory();
    const id = `portal-${Date.now()}`;
    const existing = new Set(
      nodes.filter(n => n.type === 'portal').map(n => String(n.data.label || '').toLowerCase())
    );
    let i = 1;
    while (existing.has(`portal-${i}`)) i += 1;
    const persisted: PersistedNode = {
      id, label: `Portal-${i}`, agentName: '', cwd: '',
      x: 120 + Math.random() * 160, y: 120 + Math.random() * 120,
      width: 640, height: 460, type: 'portal',
      data: { url: 'https://example.com', title: '', platform: 'web' } as PortalData,
    };
    setNodes(curr => [
      ...curr,
      buildFlowNode(persisted, edges, new Map(nodes.map(n => [n.id, n.data.label])), terminalIdSet(nodes)),
    ]);
  }, [pushHistory, nodes, edges, buildFlowNode, setNodes]);

  const handleArrangeGrid = useCallback(() => {
    const layoutNodes = nodes.filter(n => n.type !== 'shape');
    if (layoutNodes.length === 0) return;
    pushHistory();
    const cols = Math.ceil(Math.sqrt(layoutNodes.length));
    const cellW = Math.max(...layoutNodes.map(n => (typeof n.style?.width === 'number' ? n.style.width : n.measured?.width) || 540)) + 32;
    const cellH = Math.max(...layoutNodes.map(n => (typeof n.style?.height === 'number' ? n.style.height : n.measured?.height) || 360)) + 32;
    const indexById = new Map(layoutNodes.map((n, i) => [n.id, i]));
    setNodes(curr => curr.map(n => {
      const i = indexById.get(n.id);
      if (i === undefined) return n;
      return { ...n, position: { x: 50 + (i % cols) * cellW, y: 50 + Math.floor(i / cols) * cellH } };
    }));
    requestAnimationFrame(() => rfRef.current?.fitView({ padding: 0.08, duration: 250 }));
    showToast('Terminais organizados em grade.');
  }, [pushHistory, nodes, setNodes, showToast]);

  const flushPendingSave = useCallback(async () => {
    const hadPendingTimer = saveTimerRef.current !== null;
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!hadPendingTimer && !dirtyRef.current) return;
    const state: WorkspaceState = {
      version: 1,
      nodes: toPersistedNodes(nodesRef.current),
      edges: toPersistedEdges(edgesRef.current),
      viewport: viewportRef.current,
      broker: {
        paused: brokerStatus.paused,
        maxConsecutiveMessages: brokerStatus.maxConsecutiveMessages,
      },
    };
    await window.maestro.saveWorkspace(state);
    setWorkspace(state);
    dirtyRef.current = false;
  }, [brokerStatus.paused, brokerStatus.maxConsecutiveMessages, setWorkspace]);

  const handleSwitchWorkspace = useCallback(async (id: string) => {
    if (!id || id === activeWorkspace?.id) return;
    try {
      await flushPendingSave();
      const ws = await window.maestro.switchWorkspace(id);
      setWorkspace(ws);
      const flowEdges: Edge[] = ws.edges.map(e => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? undefined,
        targetHandle: e.targetHandle ?? undefined,
      }));
      const labelById = new Map(ws.nodes.map(n => [n.id, n.label]));
      const flowNodes = ws.nodes.map(n =>
        buildFlowNode(n, flowEdges, labelById, terminalIdSet(ws.nodes))
      );
      setNodes(flowNodes);
      setEdges(flowEdges);
      historyRef.current = { past: [], future: [] };
      syncHistoryCounts();
      setInitialViewport(ws.viewport);
      viewportRef.current = ws.viewport;
      dirtyRef.current = false;
      const nextCatalog = await refreshCatalog().catch(() => null);
      const meta =
        nextCatalog?.workspaces.find(w => w.id === nextCatalog.activeId) ??
        nextCatalog?.workspaces.find(w => w.id === id);
      if (meta?.dir) defaultCwdRef.current = meta.dir;
      showToast(`Alternado para workspace: ${meta?.name || id}`);
    } catch (err: any) {
      showToast(err.message || 'Erro ao alternar workspace');
    }
  }, [
    activeWorkspace,
    flushPendingSave,
    buildFlowNode,
    setNodes,
    setEdges,
    setWorkspace,
    syncHistoryCounts,
    refreshCatalog,
    showToast,
  ]);

  // Keep default cwd in sync with the active workspace directory.
  useEffect(() => {
    if (activeWorkspace?.dir) defaultCwdRef.current = activeWorkspace.dir;
  }, [activeWorkspace]);

  // Keyboard shortcuts Ctrl+1..9
  useEffect(() => {
    const handleKeyDown = async (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && !isTypingTarget(e)) {
        const num = parseInt(e.key, 10);
        if (num >= 1 && num <= 9) {
          e.preventDefault();
          const target = catalog?.workspaces[num - 1];
          if (target) {
            await handleSwitchWorkspace(target.id);
          }
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSwitchWorkspace, catalog]);

  const handleReloadAgents = useCallback(async () => {
    const updated = await window.maestro.reloadAgents();
    setAgents(updated);
    const inst = updated.filter(a => a.installed);
    if (inst.length > 0 && !inst.some(a => a.name === selectedAgent)) setSelectedAgent(inst[0].name);
    showToast(`${inst.length} agente(s) instalado(s) detectado(s).`);
  }, [selectedAgent, showToast]);

  const restoreSnapshot = useCallback(
    async (snap: { nodes: PersistedNode[]; edges: PersistedEdge[] }) => {
      const nextIds = new Set(snap.nodes.map(n => n.id));
      for (const curr of nodesRef.current) {
        if (curr.type === 'terminal' && !nextIds.has(curr.id)) {
          await window.maestro.killPty(curr.id);
        }
      }
      const flowEdges: Edge[] = snap.edges.map(e => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.sourceHandle ?? undefined,
        targetHandle: e.targetHandle ?? undefined,
      }));
      const labelById = new Map(snap.nodes.map(n => [n.id, n.label]));
      const flowNodes = snap.nodes.map(n =>
        buildFlowNode(n, flowEdges, labelById, terminalIdSet(snap.nodes))
      );
      setNodes(flowNodes);
      setEdges(flowEdges);
    },
    [buildFlowNode, setNodes, setEdges]
  );

  const handleUndo = useCallback(async () => {
    const prev = historyRef.current.past.pop();
    if (!prev) return;
    historyRef.current.future.push({
      nodes: toPersistedNodes(nodesRef.current),
      edges: toPersistedEdges(edgesRef.current),
    });
    syncHistoryCounts();
    await restoreSnapshot(prev);
  }, [restoreSnapshot, syncHistoryCounts]);

  const handleRedo = useCallback(async () => {
    const next = historyRef.current.future.pop();
    if (!next) return;
    historyRef.current.past.push({
      nodes: toPersistedNodes(nodesRef.current),
      edges: toPersistedEdges(edgesRef.current),
    });
    syncHistoryCounts();
    await restoreSnapshot(next);
  }, [restoreSnapshot, syncHistoryCounts]);

  const handleDeleteSelected = useCallback(async () => {
    const selectedNodes = nodesRef.current.filter(n => n.selected);
    const selectedEdgeIds = new Set(edgesRef.current.filter(e => e.selected).map(e => e.id));
    if (selectedNodes.length === 0 && selectedEdgeIds.size === 0) return;

    pushHistory();
    const removedNodeIds = new Set(selectedNodes.map(n => n.id));
    for (const node of selectedNodes) {
      if (node.type === 'terminal') {
        await window.maestro.killPty(node.id);
      }
      if (node.type === 'portal') {
        try {
          await window.maestro.unregisterPortalWebContents(node.id);
        } catch {
          // portal já desregistrado no unmount do PortalNode
        }
      }
    }
    if (removedNodeIds.size > 0) {
      setNodes(curr => curr.filter(n => !removedNodeIds.has(n.id)));
    }
    setEdges(curr =>
      curr.filter(
        e =>
          !selectedEdgeIds.has(e.id) &&
          !removedNodeIds.has(e.source) &&
          !removedNodeIds.has(e.target)
      )
    );
  }, [pushHistory, setNodes, setEdges]);

  const hasSelection = useMemo(
    () => nodes.some(n => n.selected) || edges.some(e => e.selected),
    [nodes, edges]
  );

  // Canvas keyboard shortcuts: Undo (Ctrl+Z), Redo (Ctrl+Y / Ctrl+Shift+Z), Delete selected
  useEffect(() => {
    const handleCanvasShortcuts = (e: KeyboardEvent) => {
      if (isTypingTarget(e)) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && !e.altKey && key === 'z' && !e.shiftKey) {
        e.preventDefault();
        void handleUndo();
      } else if (mod && !e.altKey && (key === 'y' || (key === 'z' && e.shiftKey))) {
        e.preventDefault();
        void handleRedo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !drawMode && hasSelection) {
        e.preventDefault();
        void handleDeleteSelected();
      }
    };
    window.addEventListener('keydown', handleCanvasShortcuts);
    return () => window.removeEventListener('keydown', handleCanvasShortcuts);
  }, [handleUndo, handleRedo, handleDeleteSelected, drawMode, hasSelection]);

  const handleDraftChange = useCallback((terminalId: string, text: string) => {
    setDraftsByTerminal(prev => {
      const next = new Map(prev);
      next.set(terminalId, text);
      return next;
    });
  }, []);

  const renderedEdges = useMemo<Edge[]>(() => edges.map(e => {
    const active = activeEdgeIds.has(e.id);
    return { ...e, animated: active, className: active ? 'edge-active' : undefined };
  }), [edges, activeEdgeIds]);

  const handleSendPrompt = useCallback(async (text: string) => {
    const res = await window.maestro.brokerSend(text);
    if (res.ok) setShowComposer(false);
    else showToast(res.error || 'Erro ao enviar mensagem ao broker');
  }, [showToast]);

  const refreshLimits = useCallback(async () => {
    setLimitsLoading(true);
    try {
      const report = await window.maestro.getAgentLimits();
      setLimitsReport(report);
      if (report?.broker) setBrokerStatus(report.broker);
    } catch {
      // mantém o último report conhecido (ex.: main ainda sem coleta local)
    } finally {
      setLimitsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!showLimits) return;
    void refreshLimits();
    const timer = setInterval(() => void refreshLimits(), 15000);
    return () => clearInterval(timer);
  }, [showLimits, refreshLimits]);

  const toggleLimitsDrawer = useCallback(() => {
    if (!showLimits) setShowLog(false);
    setShowLimits(v => !v);
  }, [showLimits]);

  const toggleLogDrawer = useCallback(() => {
    if (!showLog) setShowLimits(false);
    setShowLog(v => !v);
  }, [showLog]);

  const handleTogglePause = useCallback(async () => {
    try {
      const status = await window.maestro.setBrokerPaused(!brokerStatus.paused);
      setBrokerStatus(status);
    } catch (err: any) {
      showToast(err?.message || 'Erro ao alternar pausa do broker');
    }
  }, [brokerStatus.paused, showToast]);

  const handleResetCounter = useCallback(async () => {
    try {
      const status = await window.maestro.resetBrokerCounter();
      setBrokerStatus(status);
    } catch (err: any) {
      showToast(err?.message || 'Erro ao zerar contador');
    }
  }, [showToast]);

  const handleChangeMaxConsecutive = useCallback(async (limit: number) => {
    try {
      const status = await window.maestro.setMaxConsecutive(limit);
      setBrokerStatus(status);
    } catch (err: any) {
      showToast(err?.message || 'Erro ao ajustar limite');
    }
  }, [showToast]);

  const limitsAtHigh =
    brokerStatus.maxConsecutiveMessages > 0 &&
    brokerStatus.consecutiveCount / brokerStatus.maxConsecutiveMessages >= 0.8;

  const handleCanvasMouseDown = useCallback((e: React.MouseEvent) => {
    if (!drawMode || e.button !== 0 || !rfRef.current) return;
    if ((e.target as HTMLElement | null)?.closest('.canvas-bottom-dock, .react-flow__controls')) return;
    const pos = rfRef.current.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    startDrawing(pos.x, pos.y);
  }, [drawMode, startDrawing]);

  const handleCanvasMouseMove = useCallback((e: React.MouseEvent) => {
    if (!drawMode || !rfRef.current) return;
    const pos = rfRef.current.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    updateDrawing(pos.x, pos.y);
  }, [drawMode, updateDrawing]);

  const finishStroke = useCallback(() => {
    const finished = endDrawing();
    if (!finished) return;
    pushHistory();
    const id = `shape-${Date.now()}`;
    const persisted: PersistedNode = {
      id, label: 'Shape', agentName: '', cwd: '',
      x: finished.x, y: finished.y,
      width: finished.width, height: finished.height,
      type: 'shape', data: finished.shapeData,
    };
    setNodes(curr => [...curr, buildFlowNode(persisted, edges)]);
    // Draw mode stays active until the user exits it (button, Ctrl+D or Esc).
  }, [pushHistory, endDrawing, edges, buildFlowNode, setNodes]);

  // Listen on window so releasing the mouse outside the canvas still ends the stroke.
  useEffect(() => {
    if (!drawMode) return;
    const onMouseUp = () => finishStroke();
    window.addEventListener('mouseup', onMouseUp);
    return () => window.removeEventListener('mouseup', onMouseUp);
  }, [drawMode, finishStroke]);

  const toolbarContent = (
    <div className="toolbar-group">
      <button
        type="button"
        className="workspace-pill-btn"
        onClick={() => setShowSidebar(v => !v)}
        aria-expanded={showSidebar}
        title={activeWorkspace ? `${activeWorkspace.name} — ${activeWorkspace.dir}` : 'Workspaces'}
      >
        <span aria-hidden="true">☰</span>
        <span className="workspace-pill-name">{activeWorkspace?.name || 'Maestro'}</span>
      </button>
      <select aria-label="Agente" value={selectedAgent} onChange={e => setSelectedAgent(e.target.value)}>
        {installedAgents.map(a => <option key={a.name} value={a.name}>{a.name}</option>)}
      </select>
      <button type="button" className="primary" onClick={() => setShowComposer(true)}>Prompt</button>
      <button type="button" className="primary" onClick={handleAddTerminal}>+ Terminal</button>
      <button type="button" className="note-btn" onClick={handleAddNote}>+ Nota</button>
      <button type="button" className="note-btn" onClick={handleAddPortal}>+ Navegador</button>
      <button type="button" className={drawMode ? 'active' : ''} onClick={() => drawMode ? disableDrawMode() : enableDrawMode()} title="Modo Desenho (Ctrl+D)">
        {drawMode ? '✏️ Desenho ON' : '✏️ Desenho'}
      </button>
      <button type="button" onClick={handleArrangeGrid} disabled={nodes.length < 2}>Organizar</button>
    </div>
  );

  return (
    <AppContainer
      header={
        <header className="toolbar">
          {toolbarContent}
          <div className="toolbar-group">
            <Toolbar
              onUndo={() => void handleUndo()}
              onRedo={() => void handleRedo()}
              onDeleteSelected={() => void handleDeleteSelected()}
              canUndo={historyCounts.past > 0}
              canRedo={historyCounts.future > 0}
              canDelete={hasSelection}
            />
            <select aria-label="Tema" title="Tema" value={theme.id} onChange={e => setTheme(e.target.value as ThemeId)}>
              {Object.values(THEME_DEFAULTS).map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select>
            <button type="button" onClick={() => setShowPrefs(true)} title="Preferências (Ctrl+,)" aria-label="Preferências">⚙️</button>
            <button
              type="button"
              className={`limits-btn${brokerStatus.paused ? ' paused' : ''}${limitsAtHigh && !brokerStatus.paused ? ' at-limit' : ''}`}
              onClick={toggleLimitsDrawer}
              title={brokerStatus.paused ? 'Broker pausado — abrir limites' : 'Limites e cotas dos agentes'}
              aria-expanded={showLimits}
            >
              Limites ({brokerStatus.consecutiveCount}/{brokerStatus.maxConsecutiveMessages})
            </button>
            <button type="button" onClick={toggleLogDrawer} aria-expanded={showLog}>Log ({messageLog.length})</button>
          </div>
        </header>
      }
      footer={<footer className="hint-bar"><span>Maestro Local · Ctrl+? para atalhos · Ctrl+D modo desenho</span><span>{installedAgents.length} Agentes</span></footer>}
    >
      <MainArea>
        <div className="workspace-area">
          {showSidebar && (
            <WorkspaceSidebar
              catalog={catalog}
              activeId={catalog?.activeId ?? activeWorkspace?.id}
              onSwitch={handleSwitchWorkspace}
              onChanged={refreshCatalog}
            />
          )}
          <div className={`canvas-wrap ${drawMode ? 'draw-mode' : ''}`} onMouseDown={handleCanvasMouseDown} onMouseMove={handleCanvasMouseMove}>
            {loaded && (
              <ThemeContext.Provider value={theme}>
                <CanvasComponent
                  key={catalog?.activeId ?? 'default'}
                  nodes={nodes} edges={edges} renderedEdges={renderedEdges} loaded={loaded}
                  initialViewport={initialViewport} nodeTypes={nodeTypes} onNodesChange={onNodesChange}
                  onEdgesChange={onEdgesChange} onConnect={handleConnect}
                  onEdgeDoubleClick={(_e, edge) => {
                    pushHistory();
                    setEdges(curr => curr.filter(item => item.id !== edge.id));
                  }}
                  onInit={instance => { rfRef.current = instance; }}
                  onMoveEnd={(_e, vp) => { viewportRef.current = vp; }}
                  showZoomOverlay={preferences.showZoomOverlay}
                  showMinimap={preferences.showMinimap}
                  onToggleMinimap={() => savePreferences({ showMinimap: !preferences.showMinimap })}
                  onHideZoomOverlay={() => savePreferences({ showZoomOverlay: false })}
                  drawMode={drawMode}
                  drawPreviewPath={previewPath}
                />
              </ThemeContext.Provider>
            )}
          </div>
          {showLog && (
            <MessageLogDrawer
              messageLog={messageLog}
              logQuery={logQuery}
              logStatusFilter={logStatusFilter}
              onLogQueryChange={setLogQuery}
              onLogStatusFilterChange={setLogStatusFilter}
              onClose={() => setShowLog(false)}
            />
          )}
          {showLimits && (
            <AgentLimitsDrawer
              report={limitsReport}
              brokerStatus={brokerStatus}
              loading={limitsLoading}
              onRefresh={() => void refreshLimits()}
              onTogglePause={() => void handleTogglePause()}
              onResetCounter={() => void handleResetCounter()}
              onChangeMaxConsecutive={(limit: number) => void handleChangeMaxConsecutive(limit)}
              onClose={() => setShowLimits(false)}
            />
          )}
          {toast && <div className="toast">{toast}</div>}
        </div>
      </MainArea>

      {showPrefs && <PreferencesModal onClose={() => setShowPrefs(false)} onSave={savePreferences} preferences={preferences} />}
      <ShortcutsModal isOpen={showShortcuts} onClose={() => setShowShortcuts(false)} />
      <OnboardingModal isOpen={showOnboarding} onDismiss={() => { setShowOnboarding(false); markOnboardingSeen(); }} />

      <PromptComposer visible={showComposer} agents={agents} currentTerminal={activeTerminalId} draftsByTerminal={draftsByTerminal} onSend={handleSendPrompt} onDraftChange={handleDraftChange} onClose={() => setShowComposer(false)} />
    </AppContainer>
  );
}
