import fs from 'fs';
import os from 'os';
import path from 'path';
import type {
  AgentProfile,
  PersistedEdge,
  PersistedNode,
  WorkspaceBranch,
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

function sanitizeBranchName(name: string): string {
  return String(name).trim().replace(/[^\w\-]/g, '_') || 'branch';
}

function workspaceFilePath(name: string): string {
  return `workspace_${sanitizeBranchName(name)}.json`;
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export class LocalStorage {
  readonly dataDir: string;
  readonly agentsPath: string;
  readonly workspacesDir: string;
  private readonly defaultAgentsPath: string;
  private currentBranch = 'main';

  constructor(dataDir: string, defaultAgentsPath: string) {
    this.dataDir = dataDir;
    this.agentsPath = path.join(dataDir, 'agents.json');
    this.workspacesDir = path.join(dataDir, WORKSPACES_DIR);
    this.defaultAgentsPath = defaultAgentsPath;
    fs.mkdirSync(this.workspacesDir, { recursive: true });
  }

  getCurrentBranch(): string {
    return this.currentBranch;
  }

  listWorkspaces(): WorkspaceBranch[] {
    if (!fs.existsSync(this.workspacesDir)) return [];
    const files = fs.readdirSync(this.workspacesDir);
    return files
      .filter(f => f.startsWith('workspace_') && f.endsWith('.json'))
      .map(f => {
        const fullPath = path.join(this.workspacesDir, f);
        const stats = fs.statSync(fullPath);
        const name = f.replace('workspace_', '').replace('.json', '');
        return {
          name,
          path: fullPath,
          createdAt: stats.birthtimeMs,
          lastModified: stats.mtimeMs,
        };
      });
  }

  createWorkspace(name: string, defaultCwd = os.homedir()): WorkspaceBranch {
    const sanitized = sanitizeBranchName(name);
    const filePath = path.join(this.workspacesDir, workspaceFilePath(sanitized));
    if (fs.existsSync(filePath)) {
      throw new Error(`Workspace "${sanitized}" already exists.`);
    }
    const state = createDefaultWorkspace(defaultCwd);
    atomicWriteJson(filePath, state);
    const stats = fs.statSync(filePath);
    return {
      name: sanitized,
      path: filePath,
      createdAt: stats.birthtimeMs,
      lastModified: stats.mtimeMs,
    };
  }

  switchWorkspace(name: string): WorkspaceState {
    const sanitized = sanitizeBranchName(name);
    const filePath = path.join(this.workspacesDir, workspaceFilePath(sanitized));
    if (!fs.existsSync(filePath)) {
      throw new Error(`Workspace "${sanitized}" not found.`);
    }
    this.currentBranch = sanitized;
    return this.loadWorkspace();
  }

  deleteWorkspace(name: string): void {
    const sanitized = sanitizeBranchName(name);
    if (sanitized === 'main') throw new Error('Cannot delete main workspace.');
    const filePath = path.join(this.workspacesDir, workspaceFilePath(sanitized));
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
    if (this.currentBranch === sanitized) {
      this.currentBranch = 'main';
    }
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

  loadWorkspace(defaultCwd = os.homedir()): WorkspaceState {
    let targetPath = path.join(this.workspacesDir, workspaceFilePath(this.currentBranch));

    // Migration: if main doesn't exist, try to copy old workspace.json
    if (this.currentBranch === 'main' && !fs.existsSync(targetPath)) {
      const oldPath = path.join(this.dataDir, 'workspace.json');
      if (fs.existsSync(oldPath)) {
        fs.mkdirSync(this.workspacesDir, { recursive: true });
        fs.copyFileSync(oldPath, targetPath);
      } else {
        return createDefaultWorkspace(defaultCwd);
      }
    }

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
    const targetPath = path.join(this.workspacesDir, workspaceFilePath(this.currentBranch));
    atomicWriteJson(targetPath, state);
  }
}
