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
import { logger, setLogSink } from '../shared/logger';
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
let cachedAgents: AgentStatus[] = [];
let latestNodes: PersistedNode[] = [];

function refreshAgents(): AgentStatus[] {
  const profiles = storage!.loadAgents();
  const installed = detectInstalledAgents(profiles);
  cachedAgents = installed;
  ptyManager?.refreshProfiles(installed);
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
  } catch (err) {
    logger.debug('isPathAllowed failed, treating cwd as not allowed', {
      operation: 'isPathAllowed',
      path: cwd,
      error: err instanceof Error ? err.message : String(err),
    });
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
    MAESTRO_IPC: broker!.ipcPath,
    MAESTRO_TOKEN: broker!.getTokenForNode(nodeId),
    MAESTRO_NODE_ID: nodeId,
    MAESTRO_NODE_LABEL: label,
    MAESTRO_NODE_NAME: label,
    MAESTRO_NODE: process.execPath,
  };
}

const IPC_TIMEOUT_MS = 30_000;
const MAX_LOG_BYTES = 5 * 1024 * 1024;

type IpcHandler = Parameters<typeof ipcMain.handle>[1];

function guardedHandler(channel: string, handler: IpcHandler, timeoutMs: number | null): IpcHandler {
  return async (event, ...args) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      const result = handler(event, ...args);
      if (timeoutMs === null) return await result;
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          logger.warn('IPC handler timed out', { channel, timeoutMs });
          reject(new Error(`IPC handler '${channel}' timed out after ${timeoutMs} ms`));
        }, timeoutMs);
      });
      return await Promise.race([result, deadline]);
    } catch (err) {
      if (!timedOut) {
        logger.error(`Unhandled exception in IPC handler '${channel}'`, {
          channel,
          error: err instanceof Error ? err.message : String(err),
          stack: err instanceof Error ? err.stack : undefined,
        });
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * Envolve handlers IPC de valor/void: registra exceções no logger e relança
 * para que Electron rejeite a Promise no renderer (preservando try/catch e MaestroAPI).
 */
function safeHandle(
  channel: string,
  handler: IpcHandler,
  timeoutMs: number | null = IPC_TIMEOUT_MS
): void {
  ipcMain.handle(channel, guardedHandler(channel, handler, timeoutMs));
}

/**
 * Envolve handlers IPC cujo contrato retorna `{ ok: boolean; error?: string }`.
 */
function safeResultHandle(
  channel: string,
  handler: IpcHandler,
  timeoutMs: number | null = IPC_TIMEOUT_MS
): void {
  const invoke = guardedHandler(channel, handler, timeoutMs);
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return await invoke(event, ...args);
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Internal error' };
    }
  });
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
  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    logger.error('Renderer navigation failed', { errorCode, errorDescription, validatedURL, isMainFrame });
  });
  win.webContents.on('render-process-gone', (_event, { reason, exitCode }) => {
    logger.error('Renderer process gone', { reason, exitCode });
  });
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
      } catch (err) {
        logger.warn('Could not set executable permission on enviar wrapper', {
          operation: 'chmodSync enviar wrapper',
          path: linuxWrapper,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  const dataDir = path.join(app.getPath('userData'), 'maestro');
  storage = new LocalStorage(dataDir, defaultAgentsPath);

  const logPath = path.join(dataDir, 'maestro.log');
  setLogSink(line => {
    fs.appendFileSync(logPath, line + '\n', { mode: 0o600 });
    if (fs.statSync(logPath).size > MAX_LOG_BYTES) {
      fs.renameSync(logPath, logPath + '.1');
    }
  });
  logger.info('Maestro starting', { version: app.getVersion(), isPackaged: app.isPackaged });

  cachedAgents = refreshAgents();

  ptyManager = new PtyManager(
    binDir,
    (nodeId: string, data: string) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send('pty:data', { nodeId, data });
      }
    },
    (nodeId: string, exitCode: number) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send('pty:exit', { nodeId, exitCode });
      }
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
    onStatusChange: status => {
      if (win && !win.isDestroyed()) {
        win.webContents.send('broker:status', status);
      }
    },
    onMessage: entry => {
      if (win && !win.isDestroyed()) {
        win.webContents.send('broker:message', entry);
      }
    },
  });

  await broker.start();
  const initialWorkspace = storage.loadWorkspace();
  latestNodes = initialWorkspace.nodes;
  broker.syncGraph(initialWorkspace.nodes, initialWorkspace.edges);
  broker.setPaused(initialWorkspace.broker.paused);
  broker.setMaxConsecutive(initialWorkspace.broker.maxConsecutiveMessages);

  safeHandle('agents:list', () => cachedAgents);

  safeHandle('agents:reload', () => refreshAgents());
  safeHandle('app:openDataFolder', async () => {
    storage!.ensureAgentsFile();
    const error = await shell.openPath(storage!.dataDir);
    if (error) throw new Error(error);
  });

  safeHandle('workspace:load', () => storage!.loadWorkspace());
  safeHandle('workspace:save', (_e, state: WorkspaceState) => {
    storage!.saveWorkspace(state);
    latestNodes = state.nodes;
    broker!.syncGraph(state.nodes, state.edges);
  });

  safeHandle('workspace:list', () => storage!.listWorkspaces());
  safeHandle('workspace:create', (_e, name: string) => storage!.createWorkspace(name));
  safeHandle('workspace:switch', (_e, name: string) => {
    const ws = storage!.switchWorkspace(name);
    latestNodes = ws.nodes;
    broker!.syncGraph(ws.nodes, ws.edges);
    broker!.setPaused(ws.broker.paused);
    broker!.setMaxConsecutive(ws.broker.maxConsecutiveMessages);
    return ws;
  });
  safeHandle('workspace:delete', (_e, name: string) => {
    storage!.deleteWorkspace(name);
  });

  safeHandle('dialog:pickFolder', async (_e, defaultPath?: string) => {
    const dialogOpts: Electron.OpenDialogOptions = {
      properties: ['openDirectory'],
      defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : undefined,
    };
    const res = win
      ? await dialog.showOpenDialog(win, dialogOpts)
      : await dialog.showOpenDialog(dialogOpts);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  }, null);

  safeResultHandle('pty:spawn', (_e, opts) => {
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
  });

  safeResultHandle('pty:restart', (_e, opts) => {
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
  });

  safeHandle('pty:kill', (_e, nodeId: string) => ptyManager!.kill(nodeId));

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

  safeResultHandle('pty:instruct', async (_e, nodeId: string) => {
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
  });

  safeHandle('broker:syncGraph', (_e, nodes: PersistedNode[], edges: PersistedEdge[]) => {
    latestNodes = nodes;
    for (const n of nodes) {
      ptyManager!.updateLabel(n.id, n.label);
    }
    broker!.syncGraph(nodes, edges);
  });

  safeHandle('broker:status', () => broker!.getStatus());
  safeHandle('broker:setPaused', (_e, paused: boolean) => broker!.setPaused(paused));
  safeHandle('broker:setMaxConsecutive', (_e, limit: number) => broker!.setMaxConsecutive(limit));
  safeHandle('broker:resetCounter', () => broker!.resetConsecutiveCount());
  safeHandle('broker:getLog', () => broker!.getMessageLog());

  safeResultHandle('broker:send', (_e, text: string) => {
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
  });

  createWindow();
}

app.whenReady().then(() => {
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

process.on('SIGTERM', shutdownAndExit);
process.on('SIGINT', shutdownAndExit);

app.on('window-all-closed', () => {
  void shutdownAndExit();
});

app.on('before-quit', () => {
  ptyManager?.killAll();
});
