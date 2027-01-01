export type PasteMode = 'bracketed' | 'plain';

export interface AgentProfile {
  name: string;
  command: string;
  args?: string[];
  pasteMode?: PasteMode;
  enterDelayMs?: number;
  enterKey?: string;
  prefixTemplate?: string;
  initInstruction?: string;
}

export interface AgentStatus extends AgentProfile {
  installed: boolean;
  resolvedPath?: string;
}

export type NodeType = 'terminal' | 'note' | 'shape' | 'portal' | 'computer';

export interface NoteData {
  text: string;
  color?: 'yellow' | 'purple' | 'blue';
}

export interface PortalData {
  url?: string;
  title?: string;
  appId?: string;
  platform?: 'web' | 'android' | 'app';
  previewImage?: string;
}

export interface ComputerUseData {
  appId?: string;
  cursorX?: number;
  cursorY?: number;
  lastAction?: string;
}

export interface ShapeData {
  path: string;
  color: string;
  strokeWidth: number;
  fill?: string;
}

export interface PersistedNode {
  id: string;
  label: string;
  agentName: string;
  commandOverride?: string;
  cwd: string;
  x: number;
  y: number;
  width: number;
  height: number;
  type?: NodeType;
  data?: NoteData | ShapeData | PortalData | ComputerUseData;
}

export interface PersistedEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
}

export interface WorkspaceViewport {
  x: number;
  y: number;
  zoom: number;
}

export interface WorkspaceBranch {
  name: string;
  path: string;
  createdAt: number;
  lastModified: number;
}

export interface WorkspaceSpace {
  id: string;
  name: string;
  color?: string;
}

export interface WorkspaceMeta {
  id: string;
  name: string;
  dir: string;
  spaceId: string;
  group?: string;
  pinned?: boolean;
  createdAt: number;
  lastModified: number;
}

export interface WorkspaceCatalog {
  activeId: string;
  spaces: WorkspaceSpace[];
  workspaces: WorkspaceMeta[];
}

export interface CreateWorkspaceInput {
  name: string;
  dir: string;
  spaceId?: string;
  group?: string;
  cloneFromId?: string;
}

export interface UpdateWorkspaceMetaInput {
  name?: string;
  dir?: string;
  spaceId?: string;
  group?: string | null;
  pinned?: boolean;
}

export interface BrokerSettings {
  paused: boolean;
  maxConsecutiveMessages: number;
}

export interface WorkspaceState {
  version: 1;
  nodes: PersistedNode[];
  edges: PersistedEdge[];
  viewport: WorkspaceViewport;
  broker: BrokerSettings;
}

export interface BrokerStatus {
  paused: boolean;
  consecutiveCount: number;
  maxConsecutiveMessages: number;
  ipcPath: string;
}

export interface UsageWindow {
  label: string;
  usedPercent: number;
  resetsAt?: number;
  detail?: string;
}

export interface AgentQuotaSnapshot {
  agentName: string;
  available: boolean;
  source: string;
  plan?: string;
  windows: UsageWindow[];
  tokensToday?: number;
  updatedAt?: number;
  note?: string;
}

export interface NodeMessageStats {
  nodeId: string;
  label: string;
  agentName: string;
  sent: number;
  received: number;
  blocked: number;
  connectedPeers: number;
}

export interface AgentLimitsReport {
  broker: BrokerStatus;
  perNodeMessages: NodeMessageStats[];
  quotas: AgentQuotaSnapshot[];
  collectedAt: number;
}

export interface MessageLogEntry {
  id: string;
  timestamp: number;
  fromId: string;
  fromName: string;
  toId?: string;
  toName: string;
  text: string;
  status: 'delivered' | 'blocked' | 'paused' | 'error';
  reason?: string;
}

export interface PtyExitEvent {
  nodeId: string;
  exitCode: number;
}

export interface PtyDataEvent {
  nodeId: string;
  data: string;
}

export interface MaestroAPI {
  getAgents: () => Promise<AgentStatus[]>;
  reloadAgents: () => Promise<AgentStatus[]>;
  openDataFolder: () => Promise<void>;
  loadWorkspace: () => Promise<WorkspaceState>;
  saveWorkspace: (state: WorkspaceState) => Promise<void>;
  pickFolder: (defaultPath?: string) => Promise<string | null>;

  listWorkspaces: () => Promise<WorkspaceBranch[]>;
  getWorkspaceCatalog: () => Promise<WorkspaceCatalog>;
  createWorkspace: (input: string | CreateWorkspaceInput) => Promise<WorkspaceMeta>;
  switchWorkspace: (idOrName: string) => Promise<WorkspaceState>;
  updateWorkspaceMeta: (id: string, patch: UpdateWorkspaceMetaInput) => Promise<WorkspaceMeta>;
  deleteWorkspace: (idOrName: string) => Promise<void>;
  createSpace: (name: string, color?: string) => Promise<WorkspaceSpace>;
  renameSpace: (id: string, name: string) => Promise<WorkspaceSpace>;
  deleteSpace: (id: string) => Promise<void>;

  spawnPty: (opts: {
    nodeId: string;
    label: string;
    agentName: string;
    commandOverride?: string;
    cwd: string;
    cols: number;
    rows: number;
  }) => Promise<{ ok: boolean; error?: string; buffer?: string }>;
  restartPty: (opts: {
    nodeId: string;
    label: string;
    agentName: string;
    commandOverride?: string;
    cwd: string;
    cols: number;
    rows: number;
  }) => Promise<{ ok: boolean; error?: string }>;
  killPty: (nodeId: string) => Promise<void>;
  inputPty: (nodeId: string, data: string) => void;
  resizePty: (nodeId: string, cols: number, rows: number) => void;
  sendInitInstruction: (nodeId: string) => Promise<{ ok: boolean; error?: string }>;

  syncGraph: (nodes: PersistedNode[], edges: PersistedEdge[]) => Promise<void>;
  getBrokerStatus: () => Promise<BrokerStatus>;
  setBrokerPaused: (paused: boolean) => Promise<BrokerStatus>;
  setMaxConsecutive: (limit: number) => Promise<BrokerStatus>;
  resetBrokerCounter: () => Promise<BrokerStatus>;
  brokerSend: (text: string) => Promise<{ ok: boolean; error?: string }>;
  getMessageLog: () => Promise<MessageLogEntry[]>;
  getAgentLimits: () => Promise<AgentLimitsReport>;

  registerPortalWebContents: (nodeId: string, webContentsId: number) => Promise<void>;
  unregisterPortalWebContents: (nodeId: string) => Promise<void>;

  onPtyData: (cb: (ev: PtyDataEvent) => void) => () => void;
  onPtyExit: (cb: (ev: PtyExitEvent) => void) => () => void;
  onBrokerStatus: (cb: (status: BrokerStatus) => void) => () => void;
  onBrokerMessage: (cb: (entry: MessageLogEntry) => void) => () => void;
}
