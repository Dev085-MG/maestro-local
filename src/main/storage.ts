import fs from 'fs';
import { randomUUID } from 'crypto';
import os from 'os';
import path from 'path';
import type {
  AgentProfile,
  PortalData,
  ComputerUseData,
  PersistedEdge,
  PersistedNode,
  WorkspaceBranch,
  WorkspaceCatalog,
  WorkspaceMeta,
  WorkspaceSpace,
  CreateWorkspaceInput,
  UpdateWorkspaceMetaInput,
  WorkspaceState,
} from '../shared/types';
import { DEFAULT_MAX_CONSECUTIVE_MESSAGES, WORKSPACES_DIR } from '../shared/config';
import { logger } from '../shared/logger';

/**
 * Type guards and validators for safe deserialization
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value ? value : fallback;
}

// Returns null when the entry is not a usable AgentProfile; unknown fields are dropped.
function parseAgentProfile(item: unknown): AgentProfile | null {
  if (!isRecord(item)) return null;
  if (typeof item.name !== 'string' || typeof item.command !== 'string') return null;
  const profile: AgentProfile = { name: item.name, command: item.command };
  if (Array.isArray(item.args) && item.args.every(a => typeof a === 'string')) {
    profile.args = item.args as string[];
  }
  if (item.pasteMode === 'plain' || item.pasteMode === 'bracketed') {
    profile.pasteMode = item.pasteMode;
  }
  const enterDelayMs = finiteNumber(item.enterDelayMs);
  if (enterDelayMs !== undefined) profile.enterDelayMs = enterDelayMs;
  if (typeof item.enterKey === 'string') profile.enterKey = item.enterKey;
  if (typeof item.prefixTemplate === 'string') profile.prefixTemplate = item.prefixTemplate;
  if (typeof item.initInstruction === 'string') profile.initInstruction = item.initInstruction;
  return profile;
}

// Returns null when the raw value is not a non-empty list of valid profiles.
function parseAgents(raw: unknown): AgentProfile[] | null {
  if (!Array.isArray(raw)) return null;
  const agents = raw
    .map(parseAgentProfile)
    .filter((a): a is AgentProfile => a !== null);
  return agents.length > 0 ? agents : null;
}

function parseNode(item: unknown, defaultCwd: string): PersistedNode | null {
  if (!isRecord(item) || typeof item.id !== 'string') return null;
  const agentName = stringOr(item.agentName, 'Shell');
  const width = finiteNumber(item.width);
  const height = finiteNumber(item.height);
  const node: PersistedNode = {
    id: item.id,
    label: stringOr(item.label, stringOr(item.agentName, 'Terminal')),
    agentName,
    cwd: typeof item.cwd === 'string' && item.cwd.trim() ? item.cwd : defaultCwd,
    x: finiteNumber(item.x) ?? 60,
    y: finiteNumber(item.y) ?? 60,
    width: width !== undefined && width >= 280 ? width : 540,
    height: height !== undefined && height >= 200 ? height : 360,
  };
  if (typeof item.commandOverride === 'string' && item.commandOverride.trim()) {
    node.commandOverride = item.commandOverride;
  }
  if (item.type === 'terminal' || item.type === 'note' || item.type === 'shape' ||
      item.type === 'portal' || item.type === 'computer') node.type = item.type;
  if (node.type && node.type !== 'terminal') {
    if (width !== undefined && width > 0) node.width = width;
    if (height !== undefined && height > 0) node.height = height;
    if (typeof item.cwd === 'string') node.cwd = item.cwd;
    if (typeof item.agentName === 'string') node.agentName = item.agentName;
  }
  const data = item.data;
  if (isRecord(data)) {
    if (node.type === 'note' && typeof data.text === 'string') {
      node.data = { text: data.text };
      if (data.color === 'yellow' || data.color === 'purple' || data.color === 'blue') node.data.color = data.color;
    } else if (node.type === 'shape' && typeof data.path === 'string' && typeof data.color === 'string' &&
               typeof data.strokeWidth === 'number' && Number.isFinite(data.strokeWidth)) {
      node.data = { path: data.path, color: data.color, strokeWidth: data.strokeWidth };
      if (typeof data.fill === 'string') node.data.fill = data.fill;
    } else if (node.type === 'portal') {
      const portal: PortalData = {};
      for (const key of ['url', 'appId', 'previewImage'] as const) {
        if (typeof data[key] === 'string') portal[key] = data[key];
      }
      if (data.platform === 'web' || data.platform === 'android' || data.platform === 'app') portal.platform = data.platform;
      node.data = portal;
    } else if (node.type === 'computer') {
      const computer: ComputerUseData = {};
      for (const key of ['appId', 'lastAction'] as const) {
        if (typeof data[key] === 'string') computer[key] = data[key];
      }
      for (const key of ['cursorX', 'cursorY'] as const) {
        if (typeof data[key] === 'number' && Number.isFinite(data[key])) computer[key] = data[key];
      }
      node.data = computer;
    }
  }
  return node;
}

function parseEdge(edge: unknown, nodeIds: Set<string>): PersistedEdge | null {
  if (!isRecord(edge)) return null;
  if (
    typeof edge.id !== 'string' ||
    typeof edge.source !== 'string' ||
    typeof edge.target !== 'string' ||
    !nodeIds.has(edge.source) ||
    !nodeIds.has(edge.target) ||
    edge.source === edge.target
  ) {
    return null;
  }
  return {
    id: edge.id,
    source: edge.source,
    target: edge.target,
    sourceHandle: typeof edge.sourceHandle === 'string' ? edge.sourceHandle : null,
    targetHandle: typeof edge.targetHandle === 'string' ? edge.targetHandle : null,
  };
}

export function createDefaultWorkspace(defaultCwd = os.homedir()): WorkspaceState {
  return {
    version: 1,
    nodes: [
      {
        id: 'node-1',
        label: 'Shell-1',
        agentName: 'Shell',
        cwd: defaultCwd,
        x: 60,
        y: 60,
        width: 540,
        height: 360,
      },
    ],
    edges: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    broker: {
      paused: false,
      maxConsecutiveMessages: 6,
    },
  };
}

function isSpace(v: unknown): v is WorkspaceSpace {
  return isRecord(v) && typeof v.id === 'string' && typeof v.name === 'string' &&
    (v.color === undefined || typeof v.color === 'string');
}

function isWorkspaceMeta(v: unknown): v is WorkspaceMeta {
  return isRecord(v) && typeof v.id === 'string' && /^[\w-]+$/.test(v.id) &&
    typeof v.name === 'string' && typeof v.dir === 'string' && typeof v.spaceId === 'string' &&
    finiteNumber(v.createdAt) !== undefined && finiteNumber(v.lastModified) !== undefined &&
    (v.group === undefined || typeof v.group === 'string') && (v.pinned === undefined || typeof v.pinned === 'boolean');
}

function isCatalog(v: unknown): v is WorkspaceCatalog {
  if (!isRecord(v) || !Array.isArray(v.spaces) || !v.spaces.every(isSpace) ||
      !Array.isArray(v.workspaces) || !v.workspaces.every(isWorkspaceMeta)) return false;
  const spaces = new Set(v.spaces.map(s => s.id));
  const workspaces = new Set(v.workspaces.map(w => w.id));
  return spaces.has('default') && spaces.size === v.spaces.length && workspaces.size === v.workspaces.length &&
    typeof v.activeId === 'string' && workspaces.has(v.activeId) && v.workspaces.every(w => spaces.has(w.spaceId));
}

function uniqueName(value: string, entries: { id: string; name: string }[], except?: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Name is required.');
  const name = value.trim();
  if (entries.some(e => e.id !== except && (e.name.toLowerCase() === name.toLowerCase() || e.id === name))) {
    throw new Error(`Name "${name}" already exists.`);
  }
  return name;
}

function existingDirectory(value: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid workspace directory.');
  const dir = path.resolve(value);
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error('Invalid workspace directory.');
  return dir;
}

function findWorkspace(catalog: WorkspaceCatalog, value: string): WorkspaceMeta {
  const workspace = catalog.workspaces.find(w => w.id === value) ??
    catalog.workspaces.find(w => w.name.toLowerCase() === value.trim().toLowerCase());
  if (!workspace) throw new Error('Workspace not found.');
  return workspace;
}

function findSpace(catalog: WorkspaceCatalog, id: string): WorkspaceSpace {
  const space = catalog.spaces.find(s => s.id === id);
  if (!space) throw new Error('Space not found.');
  return space;
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', { encoding: 'utf8', flag: 'wx' });
    fs.renameSync(tmpPath, filePath);
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
}

export class LocalStorage {
  readonly dataDir: string;
  readonly agentsPath: string;
  readonly workspacesDir: string;
  private readonly defaultAgentsPath: string;
  private readonly indexPath: string;

  constructor(dataDir: string, defaultAgentsPath: string) {
    this.dataDir = dataDir;
    this.agentsPath = path.join(dataDir, 'agents.json');
    this.workspacesDir = path.join(dataDir, WORKSPACES_DIR);
    this.defaultAgentsPath = defaultAgentsPath;
    this.indexPath = path.join(this.workspacesDir, 'index.json');
    fs.mkdirSync(this.workspacesDir, { recursive: true });
    if (!fs.existsSync(this.indexPath)) this.migrateCatalog();
  }

  private statePath(id: string): string {
    return path.join(this.workspacesDir, `workspace_${id}.json`);
  }

  private migrateCatalog(): void {
    const oldPath = path.join(this.dataDir, 'workspace.json');
    if (!fs.existsSync(this.statePath('main')) && fs.existsSync(oldPath)) {
      fs.copyFileSync(oldPath, this.statePath('main'));
    }
    const ids = new Set(['main']);
    for (const file of fs.readdirSync(this.workspacesDir, { withFileTypes: true })) {
      const match = /^workspace_([\w-]+)\.json$/.exec(file.name);
      if (file.isFile() && match) ids.add(match[1]);
    }
    const workspaces: WorkspaceMeta[] = [];
    for (const id of ids) {
      const stats = fs.statSync(this.statePath(id), { throwIfNoEntry: false });
      const dir = this.readState(id, os.homedir()).nodes[0]?.cwd || os.homedir();
      let name = id === 'main' ? 'Principal' : id;
      while (workspaces.some(w => w.name.toLowerCase() === name.toLowerCase())) name += ' (legado)';
      workspaces.push({ id, name, dir, spaceId: 'default', createdAt: stats?.birthtimeMs ?? Date.now(),
        lastModified: stats?.mtimeMs ?? Date.now() });
    }
    atomicWriteJson(this.indexPath, { activeId: 'main', spaces: [{ id: 'default', name: 'Padrao' }], workspaces });
  }

  getWorkspaceCatalog(): WorkspaceCatalog {
    const value: unknown = JSON.parse(fs.readFileSync(this.indexPath, 'utf8'));
    if (!isCatalog(value)) throw new Error('Invalid workspace catalog.');
    return value;
  }

  getCurrentBranch(): string {
    return this.getWorkspaceCatalog().activeId;
  }

  listWorkspaces(): WorkspaceBranch[] {
    return this.getWorkspaceCatalog().workspaces.map(({ id, name, createdAt, lastModified }) =>
      ({ name, path: this.statePath(id), createdAt, lastModified }));
  }

  createWorkspace(input: string | CreateWorkspaceInput): WorkspaceMeta {
    const options: CreateWorkspaceInput = typeof input === 'string' ? { name: input, dir: os.homedir() } : input;
    const catalog = this.getWorkspaceCatalog();
    const name = uniqueName(options.name, catalog.workspaces);
    const source = options.cloneFromId === undefined ? undefined : findWorkspace(catalog, options.cloneFromId);
    const dir = options.dir === undefined ? source?.dir ?? os.homedir() : existingDirectory(options.dir);
    const spaceId = options.spaceId ?? 'default';
    findSpace(catalog, spaceId);
    const state = source ? this.readState(source.id, source.dir) : createDefaultWorkspace(dir);
    if (source) {
      for (const node of state.nodes) {
        if (node.type && node.type !== 'terminal') continue;
        const relative = path.relative(source.dir, path.resolve(source.dir, node.cwd));
        if (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
          node.cwd = path.join(dir, relative);
        }
      }
    }
    const now = Date.now();
    const meta: WorkspaceMeta = { id: randomUUID(), name, dir, spaceId, createdAt: now, lastModified: now };
    if (options.group !== undefined) meta.group = options.group.trim() || undefined;
    const target = this.statePath(meta.id);
    atomicWriteJson(target, state);
    try {
      catalog.workspaces.push(meta);
      atomicWriteJson(this.indexPath, catalog);
    } catch (err) {
      fs.rmSync(target, { force: true });
      throw err;
    }
    return meta;
  }

  switchWorkspace(idOrName: string, beforeSwitch?: () => void): WorkspaceState {
    const catalog = this.getWorkspaceCatalog();
    const target = findWorkspace(catalog, idOrName);
    const state = this.readState(target.id, target.dir);
    if (catalog.activeId !== target.id) {
      beforeSwitch?.();
      const updated = this.getWorkspaceCatalog();
      updated.activeId = target.id;
      atomicWriteJson(this.indexPath, updated);
    }
    return state;
  }

  updateWorkspaceMeta(id: string, patch: UpdateWorkspaceMetaInput): WorkspaceMeta {
    const catalog = this.getWorkspaceCatalog();
    const meta = findWorkspace(catalog, id);
    if (patch.name !== undefined) meta.name = uniqueName(patch.name, catalog.workspaces, meta.id);
    if (patch.dir !== undefined) meta.dir = existingDirectory(patch.dir);
    if (patch.spaceId !== undefined) meta.spaceId = findSpace(catalog, patch.spaceId).id;
    if (patch.group !== undefined) meta.group = patch.group?.trim() || undefined;
    if (patch.pinned !== undefined) {
      if (typeof patch.pinned !== 'boolean') throw new Error('Invalid pinned value.');
      meta.pinned = patch.pinned;
    }
    meta.lastModified = Date.now();
    atomicWriteJson(this.indexPath, catalog);
    return meta;
  }

  deleteWorkspace(idOrName: string): void {
    const catalog = this.getWorkspaceCatalog();
    const target = findWorkspace(catalog, idOrName);
    if (catalog.workspaces.length === 1) throw new Error('Cannot delete the only workspace.');
    catalog.workspaces = catalog.workspaces.filter(w => w.id !== target.id);
    if (catalog.activeId === target.id) catalog.activeId = catalog.workspaces[0].id;
    atomicWriteJson(this.indexPath, catalog);
    try {
      fs.rmSync(this.statePath(target.id), { force: true });
    } catch (err) {
      logger.warn('Could not remove deleted workspace file', { id: target.id, error: String(err) });
    }
  }

  createSpace(name: string, color?: string): WorkspaceSpace {
    const catalog = this.getWorkspaceCatalog();
    const space: WorkspaceSpace = { id: randomUUID(), name: uniqueName(name, catalog.spaces) };
    if (color !== undefined) {
      if (typeof color !== 'string') throw new Error('Invalid space color.');
      space.color = color;
    }
    catalog.spaces.push(space);
    atomicWriteJson(this.indexPath, catalog);
    return space;
  }

  renameSpace(id: string, name: string): WorkspaceSpace {
    const catalog = this.getWorkspaceCatalog();
    const space = findSpace(catalog, id);
    space.name = uniqueName(name, catalog.spaces, id);
    atomicWriteJson(this.indexPath, catalog);
    return space;
  }

  deleteSpace(id: string): void {
    const catalog = this.getWorkspaceCatalog();
    findSpace(catalog, id);
    if (id === 'default') throw new Error('Cannot delete default space.');
    catalog.spaces = catalog.spaces.filter(s => s.id !== id);
    for (const workspace of catalog.workspaces) {
      if (workspace.spaceId === id) {
        workspace.spaceId = 'default';
        workspace.lastModified = Date.now();
      }
    }
    atomicWriteJson(this.indexPath, catalog);
  }

  ensureAgentsFile(): string {
    fs.mkdirSync(this.dataDir, { recursive: true });
    if (!fs.existsSync(this.agentsPath) && fs.existsSync(this.defaultAgentsPath)) {
      fs.copyFileSync(this.defaultAgentsPath, this.agentsPath);
    }
    return this.agentsPath;
  }

  loadAgents(): AgentProfile[] {
    this.ensureAgentsFile();
    const target = fs.existsSync(this.agentsPath)
      ? this.agentsPath
      : this.defaultAgentsPath;
    try {
      const parsed: unknown = JSON.parse(
        fs.readFileSync(target, 'utf8').replace(/^\uFEFF/, '')
      );
      const agents = parseAgents(parsed);
      if (agents) return agents;
      logger.warn('Invalid agents file, falling back to defaults', { path: target });
    } catch (err) {
      logger.warn('Could not parse agents file, falling back to defaults', {
        path: target,
        error: err instanceof Error ? err.message : String(err),
      });
    }

    if (target !== this.defaultAgentsPath && fs.existsSync(this.defaultAgentsPath)) {
      try {
        const fallback: unknown = JSON.parse(
          fs.readFileSync(this.defaultAgentsPath, 'utf8').replace(/^\uFEFF/, '')
        );
        const agents = parseAgents(fallback);
        if (agents) return agents;
      } catch (err) {
        logger.warn('Could not parse default agents file', {
          path: this.defaultAgentsPath,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return [{ name: 'Shell', command: '', pasteMode: 'plain', enterDelayMs: 60 }];
  }

  loadWorkspace(defaultCwd?: string): WorkspaceState {
    const catalog = this.getWorkspaceCatalog();
    const active = findWorkspace(catalog, catalog.activeId);
    return this.readState(active.id, defaultCwd ?? active.dir);
  }

  private readState(id: string, defaultCwd: string): WorkspaceState {
    const targetPath = this.statePath(id);
    if (!fs.existsSync(targetPath)) {
      return createDefaultWorkspace(defaultCwd);
    }

    try {
      const raw: unknown = JSON.parse(
        fs.readFileSync(targetPath, 'utf8').replace(/^\uFEFF/, '')
      );
      if (!isRecord(raw) || !Array.isArray(raw.nodes)) {
        logger.warn('Invalid workspace file, falling back to defaults', {
          path: targetPath,
        });
        return createDefaultWorkspace(defaultCwd);
      }

      const nodes = raw.nodes
        .map(n => parseNode(n, defaultCwd))
        .filter((n): n is PersistedNode => n !== null);

      const nodeIds = new Set(nodes.map(n => n.id));
      const edges = Array.isArray(raw.edges)
        ? raw.edges
            .map(e => parseEdge(e, nodeIds))
            .filter((e): e is PersistedEdge => e !== null)
        : [];

      const vp = isRecord(raw.viewport) ? raw.viewport : {};
      const br = isRecord(raw.broker) ? raw.broker : {};
      const zoom = finiteNumber(vp.zoom);
      const maxConsecutive = finiteNumber(br.maxConsecutiveMessages);

      return {
        version: 1,
        nodes,
        edges,
        viewport: {
          x: finiteNumber(vp.x) ?? 0,
          y: finiteNumber(vp.y) ?? 0,
          zoom: zoom !== undefined && zoom > 0.1 ? zoom : 1,
        },
        broker: {
          paused: Boolean(br.paused),
          maxConsecutiveMessages:
            maxConsecutive !== undefined && maxConsecutive >= 1
              ? Math.floor(maxConsecutive)
              : DEFAULT_MAX_CONSECUTIVE_MESSAGES,
        },
      };
    } catch (err) {
      logger.warn('Could not parse workspace file, falling back to defaults', {
        path: targetPath,
        error: err instanceof Error ? err.message : String(err),
      });
      return createDefaultWorkspace(defaultCwd);
    }
  }

  saveWorkspace(state: WorkspaceState): void {
    const catalog = this.getWorkspaceCatalog();
    const active = findWorkspace(catalog, catalog.activeId);
    atomicWriteJson(this.statePath(active.id), state);
    active.lastModified = Date.now();
    atomicWriteJson(this.indexPath, catalog);
  }
}
