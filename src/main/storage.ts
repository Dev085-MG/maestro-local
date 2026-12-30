import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AgentProfile, WorkspaceState } from '../shared/types';
import { DEFAULT_MAX_CONSECUTIVE_MESSAGES, WORKSPACES_DIR } from '../shared/config';

/**
 * Type guards and validators for safe deserialization
 */

function isValidAgentProfile(item: any): item is AgentProfile {
  return (
    item &&
    typeof item.name === 'string' &&
    typeof item.command === 'string'
  );
}

function isValidNode(item: any, defaultCwd: string): any {
  if (!item || typeof item.id !== 'string') return null;
  return {
    id: String(item.id),
    label: String(item.label || item.agentName || 'Terminal'),
    agentName: String(item.agentName || 'Shell'),
    cwd: typeof item.cwd === 'string' && item.cwd.trim() ? item.cwd : defaultCwd,
    x: typeof item.x === 'number' && Number.isFinite(item.x) ? item.x : 60,
    y: typeof item.y === 'number' && Number.isFinite(item.y) ? item.y : 60,
    width: typeof item.width === 'number' && item.width >= 280 ? item.width : 540,
    height: typeof item.height === 'number' && item.height >= 200 ? item.height : 360,
    ...(typeof item.commandOverride === 'string' &&
    item.commandOverride.trim() && { commandOverride: item.commandOverride }),
  };
}

function isValidEdge(edge: any, nodeIds: Set<string>): any {
  if (
    !edge ||
    typeof edge.id !== 'string' ||
    !nodeIds.has(edge.source) ||
    !nodeIds.has(edge.target) ||
    edge.source === edge.target
  ) {
    return null;
  }
  return {
    id: String(edge.id),
    source: String(edge.source),
    target: String(edge.target),
    sourceHandle: edge.sourceHandle ?? null,
    targetHandle: edge.targetHandle ?? null,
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

  listWorkspaces(): any[] {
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

  createWorkspace(name: string, defaultCwd = os.homedir()): any {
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

  switchWorkspace(name: string): any {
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
      const parsed = JSON.parse(fs.readFileSync(target, 'utf8').replace(/^\uFEFF/, ''));
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter(isValidAgentProfile);
      }
    } catch {
      // Fallback to bundled default
    }

    if (target !== this.defaultAgentsPath && fs.existsSync(this.defaultAgentsPath)) {
      try {
        const fallback = JSON.parse(fs.readFileSync(this.defaultAgentsPath, 'utf8'));
        if (Array.isArray(fallback)) return fallback.filter(isValidAgentProfile);
      } catch {
        // ignore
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
      const raw = JSON.parse(fs.readFileSync(targetPath, 'utf8').replace(/^\uFEFF/, ''));
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.nodes)) {
        return createDefaultWorkspace(defaultCwd);
      }

      const nodes = raw.nodes
        .map((n: any) => isValidNode(n, defaultCwd))
        .filter(Boolean) as WorkspaceState['nodes'];

      const nodeIds = new Set(nodes.map((n: any) => n.id));
      const edges = Array.isArray(raw.edges)
        ? raw.edges
            .map((e: any) => isValidEdge(e, nodeIds))
            .filter(Boolean) as WorkspaceState['edges']
        : [];

      const vp = raw.viewport || {};
      const br = raw.broker || {};

      return {
        version: 1,
        nodes,
        edges,
        viewport: {
          x: typeof vp.x === 'number' && Number.isFinite(vp.x) ? vp.x : 0,
          y: typeof vp.y === 'number' && Number.isFinite(vp.y) ? vp.y : 0,
          zoom:
            typeof vp.zoom === 'number' && Number.isFinite(vp.zoom) && vp.zoom > 0.1
              ? vp.zoom
              : 1,
        },
        broker: {
          paused: Boolean(br.paused),
          maxConsecutiveMessages:
            typeof br.maxConsecutiveMessages === 'number' && br.maxConsecutiveMessages >= 1
              ? Math.floor(br.maxConsecutiveMessages)
              : DEFAULT_MAX_CONSECUTIVE_MESSAGES,
        },
      };
    } catch {
      return createDefaultWorkspace(defaultCwd);
    }
  }

  saveWorkspace(state: WorkspaceState): void {
    const targetPath = path.join(this.workspacesDir, workspaceFilePath(this.currentBranch));
    atomicWriteJson(targetPath, state);
  }
}
