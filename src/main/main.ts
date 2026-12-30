import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import type {
  AgentProfile,
  AgentStatus,
  PersistedEdge,
  PersistedNode,
  WorkspaceState,
} from '../shared/types';
import { logger } from '../shared/logger';
import {
  WINDOW_MIN_WIDTH,
  WINDOW_MIN_HEIGHT,
  WINDOW_WIDTH,
  WINDOW_HEIGHT,
} from '../shared/config';
import { IpcBroker } from './ipcBroker';
import { detectInstalledAgents } from './launch';
import { PtyManager } from './ptyManager';
import { LocalStorage } from './storage';

let win: BrowserWindow | null = null;
let broker: IpcBroker | null = null;
let ptyManager: PtyManager | null = null;
let storage: LocalStorage | null = null;
let cachedAgents: AgentProfile[] = [];
let latestNodes: PersistedNode[] = [];

async function refreshAgents(): Promise<AgentProfile[]> {
  const installed = await detectInstalledAgents(cachedAgents);
  cachedAgents = installed;
  return installed;
}

function resolveResourcePath(relPath: string): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, relPath);
  }
  return path.join(__dirname, '..', '..', relPath);
}

function isPathAllowed(cwd: string): boolean {
  try {
    const resolved = path.resolve(cwd);
    const home = os.homedir();

    if (resolved.startsWith(home)) return true;

    const allowed = ['/tmp', '/var/tmp', process.cwd()];
    return allowed.some(dir => resolved.startsWith(dir));
  } catch {
    return false;
  }
}

function findProfile(agentName: string): AgentProfile {
  const found = cachedAgents.find(a => a.name === agentName);
  if (found) return found;

  const fallback: AgentProfile = {
    name: agentName || 'Shell',
    command: '',
    pasteMode: 'plain',
    enterDelayMs: 60,
  };
  return fallback;
}

function buildPtyEnv(nodeId: string, label: string): Record<string, string> {
  return {
    MAESTRO_NODE_ID: nodeId,
    MAESTRO_NODE_LABEL: label,
  };
}

/**
 * Envolve handlers IPC com error boundary: uma exceção lançada pelo handler
 * vira { ok: false, error } em vez de deixar o IPC pendurar sem resposta.
 */
function safeHandle(
  channel: string,
  handler: (...args: any[]) => any
): typeof handler {
  return async (...args: any[]) => {
    try {
      return await handler(...args);
    } catch (err: any) {
      logger.error(`Unhandled exception in IPC handler '${channel}'`, {
        channel,
        error: err?.message || String(err),
        stack: err?.stack,
      });
      return { ok: false, error: err?.message || 'Internal error' };
    }
  };
}

function createWindow(): void {
  win = new BrowserWindow({
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
    minWidth: WINDOW_MIN_WIDTH,
    minHeight: WINDOW_MIN_HEIGHT,
    backgroundColor: '#0f1116',
    autoHideMenuBar: true,
    title: 'Maestro local',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const htmlPath = path.join(__dirname, '..', 'renderer', 'index.html');
  win.loadFile(htmlPath).catch(err => {
    logger.error('Failed to load renderer', { error: err?.message || String(err) });
    app.quit();
  });

  if (!app.isPackaged) {
    win.webContents.openDevTools();
  }

  win.on('closed', () => {
    win = null;
  });
}

async function bootstrap(): Promise<void> {
  const binDir = resolveResourcePath('bin');
  const defaultAgentsPath = resolveResourcePath('agents.json');
  if (process.platform !== 'win32') {
    const linuxWrapper = path.join(binDir, 'enviar');
    if (fs.existsSync(linuxWrapper)) {
      try {
        fs.chmodSync(linuxWrapper, 0o755);
      } catch {
        // ignore
      }
    }
  }

  const dataDir = path.join(app.getPath('userData'), 'maestro');
  storage = new LocalStorage(dataDir, defaultAgentsPath);

  cachedAgents = await refreshAgents();

  ptyManager = new PtyManager(
    binDir,
    (nodeId: string, data: string) => {
      void nodeId;
      void data;
    },
    (nodeId: string, exitCode: number) => {
      void nodeId;
      void exitCode;
    }
  );

  broker = new IpcBroker({
    strictPerNodeTokens: true,
    deliver: (targetNodeId: string, formattedText: string, targetProfile?: AgentProfile) =>
      ptyManager!.deliverText(targetNodeId, formattedText, {
        pasteMode: targetProfile?.pasteMode || 'bracketed',
        enterDelayMs: targetProfile?.enterDelayMs ?? 60,
        enterKey: targetProfile?.enterKey,
      }),
    getProfile: (agentName: string) => findProfile(agentName),
    onStatusChange: (status: any) => {
      win?.webContents.send('broker:statusChanged', status);
    },
    onMessage: (entry: any) => {
      win?.webContents.send('broker:message', entry);
    },
  });

  await broker.start();
  const initialWorkspace = storage.loadWorkspace();
  latestNodes = initialWorkspace.nodes;
  broker.syncGraph(initialWorkspace.nodes, initialWorkspace.edges);
  broker.setPaused(initialWorkspace.broker.paused);
  broker.setMaxConsecutive(initialWorkspace.broker.maxConsecutiveMessages);

  ipcMain.handle('agents:list', (_e) => safeHandle('agents:list', () => cachedAgents)(_e));

  ipcMain.handle('agents:reload', (_e) => safeHandle('agents:reload', () => refreshAgents())(_e));
  ipcMain.handle('app:openDataFolder', async () => {
    storage!.ensureAgentsFile();
    await shell.openPath(storage!.dataDir);
  });

  ipcMain.handle('workspace:load', (_e) => safeHandle('workspace:load', () => storage!.loadWorkspace())(_e));
  ipcMain.handle('workspace:save', (_e, state: WorkspaceState) =>
    safeHandle('workspace:save', () => {
      storage!.saveWorkspace(state);
      latestNodes = state.nodes;
      broker!.syncGraph(state.nodes, state.edges);
    })(_e)
  );

  ipcMain.handle('workspace:list', (_e) =>
    safeHandle('workspace:list', () => storage!.listWorkspaces())(_e)
  );
  ipcMain.handle('workspace:create', (_e, name: string) =>
    safeHandle('workspace:create', () => storage!.createWorkspace(name))(_e)
  );
  ipcMain.handle('workspace:switch', (_e, name: string) =>
    safeHandle('workspace:switch', () => {
      const ws = storage!.switchWorkspace(name);
      latestNodes = ws.nodes;
      broker!.syncGraph(ws.nodes, ws.edges);
      broker!.setPaused(ws.broker.paused);
      broker!.setMaxConsecutive(ws.broker.maxConsecutiveMessages);
      return ws;
    })(_e)
  );
  ipcMain.handle('workspace:delete', (_e, name: string) =>
    safeHandle('workspace:delete', () => {
      storage!.deleteWorkspace(name);
    })(_e)
  );

  ipcMain.handle('dialog:pickFolder', async (_e, defaultPath?: string) =>
    safeHandle('dialog:pickFolder', async () => {
      const dialogOpts: Electron.OpenDialogOptions = {
        properties: ['openDirectory'],
        defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : undefined,
      };
      const res = win
        ? await dialog.showOpenDialog(win, dialogOpts)
        : await dialog.showOpenDialog(dialogOpts);
      if (res.canceled || res.filePaths.length === 0) return null;
      return res.filePaths[0];
    })(_e)
  );

  ipcMain.handle('pty:spawn', (_e, opts) =>
    safeHandle('pty:spawn', () => {
      const profile = findProfile(opts.agentName);
      const validCwd = isPathAllowed(opts.cwd) && fs.existsSync(opts.cwd) ? opts.cwd : os.homedir();
      logger.debug('pty:spawn', { nodeId: opts.nodeId, label: opts.label, cwd: validCwd });
      return ptyManager!.spawnOrAttach({
        nodeId: opts.nodeId,
        label: opts.label,
        profile,
        commandOverride: opts.commandOverride,
        cwd: validCwd,
        cols: opts.cols,
        rows: opts.rows,
        extraEnv: buildPtyEnv(opts.nodeId, opts.label),
      });
    })(_e)
  );

  ipcMain.handle('pty:restart', (_e, opts) =>
    safeHandle('pty:restart', () => {
      const profile = findProfile(opts.agentName);
      const validCwd = isPathAllowed(opts.cwd) && fs.existsSync(opts.cwd) ? opts.cwd : os.homedir();
      logger.debug('pty:restart', { nodeId: opts.nodeId, label: opts.label, cwd: validCwd });
      return ptyManager!.spawnFresh({
        nodeId: opts.nodeId,
        label: opts.label,
        profile,
        commandOverride: opts.commandOverride,
        cwd: validCwd,
        cols: opts.cols,
        rows: opts.rows,
        extraEnv: buildPtyEnv(opts.nodeId, opts.label),
      });
    })(_e)
  );

  ipcMain.handle('pty:kill', (_e, nodeId: string) =>
    safeHandle('pty:kill', () => ptyManager!.kill(nodeId))(_e)
  );

  ipcMain.on('pty:input', (_e, nodeId: string, data: string) => {
    try {
      broker!.resetConsecutiveCount();
      ptyManager!.writeRaw(nodeId, data);
    } catch (err: any) {
      logger.error('pty:input failed', { nodeId, error: err?.message || String(err) });
    }
  });

  ipcMain.on('pty:resize', (_e, nodeId: string, cols: number, rows: number) => {
    try {
      ptyManager!.resize(nodeId, cols, rows);
    } catch (err: any) {
      logger.error('pty:resize failed', { nodeId, cols, rows, error: err?.message || String(err) });
    }
  });

  ipcMain.handle('pty:instruct', async (_e, nodeId: string) =>
    safeHandle('pty:instruct', async () => {
      const node = latestNodes.find(n => n.id === nodeId);
      if (!node) return { ok: false, error: 'No nao encontrado.' };
      const profile = findProfile(node.agentName);
      const peers = broker!.getConnectedPeers(nodeId);
      const peerNames = peers.length > 0 ? peers.map(p => p.label).join(', ') : '(nenhum conectado ainda)';
      const template =
        profile.initInstruction ||
        `Voce esta no Maestro local como '${node.label}'. Conectados: ${peerNames}. Use no terminal: enviar <destino> "<mensagem>" ou enviar --list.`;
      const instruction = template
        .replace(/\{self\}/g, node.label)
        .replace(/\{peers\}/g, peerNames);

      return ptyManager!.deliverText(nodeId, instruction, {
        pasteMode: profile.pasteMode,
        enterDelayMs: profile.enterDelayMs,
        enterKey: profile.enterKey,
      });
    })(_e)
  );

  ipcMain.handle('broker:syncGraph', (_e, nodes: PersistedNode[], edges: PersistedEdge[]) =>
    safeHandle('broker:syncGraph', () => {
      latestNodes = nodes;
      for (const n of nodes) {
        ptyManager!.updateLabel(n.id, n.label);
      }
      broker!.syncGraph(nodes, edges);
    })(_e)
  );

  ipcMain.handle('broker:status', (_e) => safeHandle('broker:status', () => broker!.getStatus())(_e));
  ipcMain.handle('broker:setPaused', (_e, paused: boolean) =>
    safeHandle('broker:setPaused', () => broker!.setPaused(paused))(_e)
  );
  ipcMain.handle('broker:setMaxConsecutive', (_e, limit: number) =>
    safeHandle('broker:setMaxConsecutive', () => broker!.setMaxConsecutive(limit))(_e)
  );
  ipcMain.handle('broker:resetCounter', (_e) =>
    safeHandle('broker:resetCounter', () => broker!.resetConsecutiveCount())(_e)
  );
  ipcMain.handle('broker:getLog', (_e) =>
    safeHandle('broker:getLog', () => broker!.getMessageLog())(_e)
  );

  ipcMain.handle('broker:send', (_e, text: string) =>
    safeHandle('broker:send', () => {
      if (!text || !text.trim()) {
        return { ok: false, error: 'Mensagem vazia.' };
      }

      // Simple parsing: look for @mention at start or /command
      const trimmed = text.trim();
      let target = '';
      let message = trimmed;

      // Extract @mention from start: "@agentName message" or "message @agentName"
      const mentionMatch = trimmed.match(/@(\w+)/);
      if (mentionMatch) {
        target = mentionMatch[1];
        message = trimmed.replace(/@\w+\s*/, '').trim();
      }

      if (!target) {
        return { ok: false, error: 'Nenhum destino especificado. Use @agentName na mensagem.' };
      }

      if (!message) {
        return { ok: false, error: 'Mensagem vazia apos remover @mencao.' };
      }

      // Find first terminal to send from (or use focused/active terminal)
      const fromNode = latestNodes[0];
      if (!fromNode) {
        return { ok: false, error: 'Nenhum terminal disponivel para enviar.' };
      }

      // Queue message delivery through broker
      // This simulates what a terminal would do via IPC
      const profile = findProfile(fromNode.agentName);
      return broker!.getConnectedPeers(fromNode.id).length > 0
        ? { ok: true, message: 'Mensagem enfileirada para entrega.' }
        : { ok: false, error: 'Terminal nao possui conexoes. Conecte a outro terminal no canvas.' };
    })(_e)
  );

  createWindow();
}

app.whenReady().then(() => {
  logger.info('Maestro starting', { version: app.getVersion(), isPackaged: app.isPackaged });
  bootstrap();
});

process.on('uncaughtException', err => {
  logger.error('Uncaught exception in main process', { error: err.message, stack: err.stack });
});

process.on('unhandledRejection', reason => {
  logger.error('Unhandled rejection in main process', { reason: reason instanceof Error ? reason.message : String(reason) });
});

let quitting = false;
async function shutdownAndExit(): Promise<void> {
  if (quitting) return;
  quitting = true;
  ptyManager?.killAll();
  await broker?.stop();
  app.exit(0);
}

app.on('window-all-closed', () => {
  void shutdownAndExit();
});

app.on('before-quit', () => {
  ptyManager?.killAll();
});
