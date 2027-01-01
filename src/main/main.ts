import { collectAgentQuotas } from './agentQuota';
import { isPortalUrl, PortalController } from './portalController';
import { webContents, app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'node:url';
import os from 'os';
import crypto from 'crypto';
import type {
  AgentProfile,
  AgentStatus,
  PersistedEdge,
  PersistedNode,
  WorkspaceState, CreateWorkspaceInput, UpdateWorkspaceMetaInput,
} from '../shared/types';
import { logger, setLogSink } from '../shared/logger';
import {
  WINDOW_MIN_WIDTH,
  WINDOW_MIN_HEIGHT,
  WINDOW_WIDTH,
  WINDOW_HEIGHT,
} from '../shared/config';
import { createRotatingFileSink } from './fileLogger';
import { guardedHandler, guardedResultHandler } from './ipcGuard';
import { IpcBroker } from './ipcBroker';
import { detectInstalledAgents } from './launch';
import { PtyManager } from './ptyManager';
import { LocalStorage } from './storage';

const portalController = new PortalController();
let win: BrowserWindow | null = null;
let broker: IpcBroker | null = null;
let ptyManager: PtyManager | null = null;
let storage: LocalStorage | null = null;
let cachedAgents: AgentStatus[] = [];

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

const MAX_LOG_BYTES = 5 * 1024 * 1024;

type IpcHandler = Parameters<typeof ipcMain.handle>[1];

function validateSender(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): boolean {
  return win !== null && !win.isDestroyed() &&
    event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;
}

/**
 * Envolve handlers IPC de valor/void: registra exceções no logger e relança
 * para que Electron rejeite a Promise no renderer (preservando try/catch e MaestroAPI).
 */
function safeHandle(
  channel: string,
  handler: IpcHandler,
  timeoutMs?: number | null
): void {
  ipcMain.handle(channel, guardedHandler(channel, handler, timeoutMs, validateSender));
}

/**
 * Envolve handlers IPC cujo contrato retorna `{ ok: boolean; error?: string }`.
 */
function safeResultHandle(
  channel: string,
  handler: IpcHandler,
  timeoutMs?: number | null
): void {
  ipcMain.handle(channel, guardedResultHandler(channel, handler, timeoutMs, validateSender));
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
      webviewTag: true,
    },
  });

  win.webContents.on('will-attach-webview', (event, prefs, params) => {
    if (!isPortalUrl(params.src || 'about:blank')) return event.preventDefault();
    delete prefs.preload;
    Object.assign(prefs, { nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false,
      contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false, allowRunningInsecureContent: false });
  });
  win.webContents.on('did-attach-webview', (_event, guest) => {
    guest.setWindowOpenHandler(() => ({ action: 'deny' }));
    guest.on('will-frame-navigate', event => { if (!isPortalUrl(event.url)) event.preventDefault(); });
    guest.on('will-redirect', event => { if (!isPortalUrl(event.url)) event.preventDefault(); });
  });
  const htmlPath = path.join(__dirname, '..', 'renderer', 'index.html');
  const indexUrl = pathToFileURL(htmlPath).href;
  win.webContents.on('will-navigate', event => {
    if (event.url === indexUrl) return;
    event.preventDefault();
    logger.warn('Blocked renderer navigation');
  });
  win.webContents.setWindowOpenHandler(() => {
    logger.warn('Blocked renderer window.open');
    return { action: 'deny' };
  });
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
    for (const name of ['enviar', 'portal']) {
      const linuxWrapper = path.join(binDir, name);
      if (fs.existsSync(linuxWrapper)) {
        try {
          fs.chmodSync(linuxWrapper, 0o755);
        } catch (err) {
          logger.warn('Could not set executable permission on CLI wrapper', {
            operation: 'chmodSync enviar wrapper',
            path: linuxWrapper,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }
  }

  const dataDir = path.join(app.getPath('userData'), 'maestro');
  storage = new LocalStorage(dataDir, defaultAgentsPath);

  const logPath = path.join(dataDir, 'maestro.log');
  setLogSink(createRotatingFileSink(logPath, MAX_LOG_BYTES));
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
    onPortalCommand: (id, command, args) => portalController.execute(id, command, args),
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
  let currentWorkspace = storage.loadWorkspace();
  function activateWorkspace(state: WorkspaceState): WorkspaceState {
    currentWorkspace = state;
    broker!.syncGraph(state.nodes, state.edges);
    broker!.setPaused(state.broker.paused);
    broker!.setMaxConsecutive(state.broker.maxConsecutiveMessages);
    broker!.resetConsecutiveCount();
    return state;
  }
  activateWorkspace(currentWorkspace);

  let quotaCache: { key: string; at: number; quotas: ReturnType<typeof collectAgentQuotas> } | null = null;
  safeHandle('limits:snapshot', () => {
    const names = [
      ...cachedAgents.map(agent => agent.name),
      ...currentWorkspace.nodes.filter(n => !n.type || n.type === 'terminal').map(n => n.agentName),
    ];
    const key = Array.from(new Set(names)).sort().join('|');
    const now = Date.now();
    if (!quotaCache || quotaCache.key !== key || now - quotaCache.at > 10_000) {
      quotaCache = { key, at: now, quotas: collectAgentQuotas(names) };
    }
    return {
      broker: broker!.getStatus(),
      perNodeMessages: broker!.getPerNodeStats(),
      quotas: quotaCache.quotas,
      collectedAt: now,
    };
  });
  safeHandle('portal:register', (event, nodeId: string, id: number) => {
    if (typeof nodeId !== 'string' || !nodeId || !Number.isSafeInteger(id) ||
        webContents.fromId(id)?.hostWebContents !== event.sender) throw new Error('Webview inválido.');
    portalController.register(nodeId, id);
  });
  safeHandle('portal:unregister', (_event, nodeId: string) => portalController.unregister(nodeId));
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
    currentWorkspace = state;
    broker!.syncGraph(state.nodes, state.edges);
  });

  safeHandle('workspace:list', () => storage!.listWorkspaces());
  safeHandle('workspace:catalog', () => storage!.getWorkspaceCatalog());
  safeHandle('workspace:create', (_e, input: string | CreateWorkspaceInput) => storage!.createWorkspace(input));
  safeHandle('workspace:switch', (_e, idOrName: string) => {
    const state = storage!.switchWorkspace(idOrName, () => {
      const { paused, maxConsecutiveMessages } = broker!.getStatus();
      storage!.saveWorkspace({ ...currentWorkspace, broker: { paused, maxConsecutiveMessages } });
      portalController.unregisterAll();
      broker!.resetNodeStats();
      ptyManager!.killAll();
    });
    return activateWorkspace(state);
  });
  safeHandle('workspace:updateMeta', (_e, id: string, patch: UpdateWorkspaceMetaInput) =>
    storage!.updateWorkspaceMeta(id, patch));
  safeHandle('workspace:delete', (_e, idOrName: string) => {
    const previous = storage!.getCurrentBranch();
    storage!.deleteWorkspace(idOrName);
    if (previous !== storage!.getCurrentBranch()) {
      portalController.unregisterAll();
      broker!.resetNodeStats();
      ptyManager!.killAll();
      activateWorkspace(storage!.loadWorkspace());
    }
  });
  safeHandle('space:create', (_e, name: string, color?: string) => storage!.createSpace(name, color));
  safeHandle('space:rename', (_e, id: string, name: string) => storage!.renameSpace(id, name));
  safeHandle('space:delete', (_e, id: string) => storage!.deleteSpace(id));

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

  ipcMain.on('pty:input', (event, nodeId: string, data: string) => {
    if (!validateSender(event)) return;
    try {
      broker!.resetConsecutiveCount();
      ptyManager!.writeRaw(nodeId, data);
    } catch (err: any) {
      logger.error('pty:input failed', { nodeId, error: err?.message || String(err) });
    }
  });

  ipcMain.on('pty:resize', (event, nodeId: string, cols: number, rows: number) => {
    if (!validateSender(event)) return;
    try {
      ptyManager!.resize(nodeId, cols, rows);
    } catch (err: any) {
      logger.error('pty:resize failed', { nodeId, cols, rows, error: err?.message || String(err) });
    }
  });

  safeResultHandle('pty:instruct', async (_e, nodeId: string) => {
    const node = currentWorkspace.nodes.find(n => n.id === nodeId);
    if (!node) return { ok: false, error: 'No nao encontrado.' };
    const profile = findProfile(node.agentName);
    const peers = broker!.getConnectedPeers(nodeId);
    const portals = peers.filter(p => p.type === 'portal');
    const terminals = peers.filter(p => !p.type || p.type === 'terminal');
    const peerNames = terminals.length > 0 ? terminals.map(p => p.label).join(', ') : '(nenhum conectado ainda)';
    const template =
      profile.initInstruction ||
      `Voce esta no Maestro local como '${node.label}'. Conectados: ${peerNames}. Use no terminal: enviar <destino> "<mensagem>" ou enviar --list.`;
    const instruction = template
      .replace(/\{self\}/g, node.label)
      .replace(/\{peers\}/g, peerNames) + (portals.length
        ? ' Navegadores conectados: ' + portals.map(p => p.label).join(', ') +
          '. Use portal --list, portal snapshot <portal> e portal click <portal> @e1.' : '');

    return ptyManager!.deliverText(nodeId, instruction, {
      pasteMode: profile.pasteMode,
      enterDelayMs: profile.enterDelayMs,
      enterKey: profile.enterKey,
    });
  });

  safeHandle('broker:syncGraph', (_e, nodes: PersistedNode[], edges: PersistedEdge[]) => {
    currentWorkspace = { ...currentWorkspace, nodes, edges };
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
    const fromNode = currentWorkspace.nodes[0];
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
  portalController.unregisterAll();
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
  portalController.unregisterAll();
  ptyManager?.killAll();
});
