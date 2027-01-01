import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import type {
  AgentProfile,
  BrokerStatus,
  MessageLogEntry,
  NodeMessageStats,
  PersistedEdge,
  PersistedNode,
} from '../shared/types';
import { logger } from '../shared/logger';
import { formatMessageText } from './launch';
import {
  MAX_LOG_ENTRIES,
  DEFAULT_MAX_REQUEST_BYTES,
  DEFAULT_SOCKET_TIMEOUT_MS,
  DEFAULT_MAX_CONSECUTIVE_MESSAGES,
} from '../shared/config';

export const MAX_ACTIVE_CONNECTIONS = 32;

export type DeliverFn = (
  targetNodeId: string,
  formattedText: string,
  targetProfile?: AgentProfile
) => Promise<{ ok: boolean; error?: string }>;

interface PortalResult { ok: boolean; data?: unknown; error?: string }

function isTerminal(node: PersistedNode): boolean {
  return !node.type || node.type === 'terminal';
}

export interface BrokerCallbacks {
  onPortalCommand?: (targetNodeId: string, command: string, args: string[]) => Promise<PortalResult>;
  deliver: DeliverFn;
  getProfile: (agentName: string) => AgentProfile | undefined;
  onStatusChange?: (status: BrokerStatus) => void;
  onMessage?: (entry: MessageLogEntry) => void;
  strictPerNodeTokens?: boolean;
  maxRequestBytes?: number;
  socketTimeoutMs?: number;
}

export function makeDefaultIpcPath(platform: NodeJS.Platform = process.platform): string {
  const id = `${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  if (platform === 'win32') {
    return `\\\\.\\pipe\\maestro-local-${id}`;
  }
  return path.join(os.tmpdir(), `maestro-local-${id}.sock`);
}

function timingSafeMatch(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

export class IpcBroker {
  readonly ipcPath: string;
  readonly token: string;
  private server: net.Server | null = null;
  private activeSockets = new Set<net.Socket>();
  private targetQueues = new Map<string, Promise<void>>();
  private nodes = new Map<string, PersistedNode>();
  private edges: PersistedEdge[] = [];
  private paused = false;
  private consecutiveCount = 0;
  private maxConsecutiveMessages = 6;
  private readonly nodeCounts = new Map<string, Pick<NodeMessageStats, 'sent' | 'received' | 'blocked'>>();
  private messageLog: MessageLogEntry[] = [];
  private callbacks: BrokerCallbacks;
  private readonly strictPerNodeTokens: boolean;
  private readonly maxRequestBytes: number;
  private readonly socketTimeoutMs: number;

  constructor(callbacks: BrokerCallbacks, ipcPath = makeDefaultIpcPath()) {
    this.callbacks = callbacks;
    this.ipcPath = ipcPath;
    this.token = crypto.randomBytes(24).toString('hex');
    this.strictPerNodeTokens = Boolean(callbacks.strictPerNodeTokens);
    this.maxRequestBytes = callbacks.maxRequestBytes ?? DEFAULT_MAX_REQUEST_BYTES;
    this.socketTimeoutMs = callbacks.socketTimeoutMs ?? DEFAULT_SOCKET_TIMEOUT_MS;
  }

  getTokenForNode(nodeId: string): string {
    return crypto.createHmac('sha256', this.token).update(nodeId).digest('hex');
  }

  private isValidToken(provided: string, fromId: string): boolean {
    if (!provided) return false;
    if (fromId) {
      const nodeToken = this.getTokenForNode(fromId);
      if (timingSafeMatch(provided, nodeToken)) return true;
    }
    if (!this.strictPerNodeTokens && timingSafeMatch(provided, this.token)) {
      return true;
    }
    return false;
  }

  start(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (process.platform !== 'win32' && fs.existsSync(this.ipcPath)) {
        try {
          fs.unlinkSync(this.ipcPath);
        } catch (err) {
          logger.warn('Could not remove stale IPC path', { error: String(err) });
        }
      }

      const server = net.createServer(socket => {
        socket.on('error', err => {
          this.activeSockets.delete(socket);
          logger.debug('IPC socket error', { error: err.message });
        });
        if (this.activeSockets.size >= MAX_ACTIVE_CONNECTIONS) {
          socket.end(JSON.stringify({ ok: false, error: 'Limite de conexoes simultaneas atingido.' }) + '\n', () => socket.destroy());
          return;
        }
        this.activeSockets.add(socket);
        let buf = '';
        let byteLen = 0;
        socket.setEncoding('utf8');
        socket.setTimeout(this.socketTimeoutMs, () => {
          if (!socket.destroyed) {
            socket.end(JSON.stringify({ ok: false, error: 'Conexao expirada por inatividade.' }) + '\n');
            socket.destroy();
          }
        });

        socket.on('close', () => {
          this.activeSockets.delete(socket);
        });

        socket.on('data', chunk => {
          byteLen += Buffer.byteLength(chunk, 'utf8');
          if (byteLen > this.maxRequestBytes) {
            if (!socket.destroyed) {
              socket.end(
                JSON.stringify({
                  ok: false,
                  error: `Payload excede o limite de ${Math.round(this.maxRequestBytes / 1024)} KB.`,
                }) + '\n'
              );
              socket.destroy();
            }
            return;
          }

          buf += chunk;
          let idx: number;
          while ((idx = buf.indexOf('\n')) !== -1) {
            const line = buf.slice(0, idx).trim();
            buf = buf.slice(idx + 1);
            byteLen = Buffer.byteLength(buf, 'utf8');
            if (!line) continue;
            void this.respondToLine(socket, line);
          }
        });
      });

      server.on('error', reject);
      server.listen(this.ipcPath, () => {
        if (process.platform !== 'win32') {
          try {
            fs.chmodSync(this.ipcPath, 0o600);
          } catch (err) {
            logger.warn('Could not set IPC path permissions', { error: String(err) });
          }
        }
        this.server = server;
        resolve();
      });
    });
  }

  stop(): Promise<void> {
    return new Promise(resolve => {
      for (const sock of this.activeSockets) {
        try {
          sock.destroy();
        } catch (err) {
          logger.warn('Could not destroy IPC socket', { error: String(err) });
        }
      }
      this.activeSockets.clear();

      if (!this.server) return resolve();
      const s = this.server;
      this.server = null;
      s.close(() => {
        if (process.platform !== 'win32' && fs.existsSync(this.ipcPath)) {
          try {
            fs.unlinkSync(this.ipcPath);
          } catch (err) {
            logger.warn('Could not remove IPC path on shutdown', { error: String(err) });
          }
        }
        resolve();
      });
    });
  }

  syncGraph(nodes: PersistedNode[], edges: PersistedEdge[]): void {
    this.nodes.clear();
    for (const n of nodes) {
      this.nodes.set(n.id, n);
    }
    this.edges = edges.slice();
    for (const id of this.nodeCounts.keys()) {
      if (!this.nodes.has(id)) this.nodeCounts.delete(id);
    }
    for (const node of nodes) {
      if (isTerminal(node) && !this.nodeCounts.has(node.id)) {
        this.nodeCounts.set(node.id, { sent: 0, received: 0, blocked: 0 });
      }
    }
  }

  getConnectedPeers(nodeId: string): PersistedNode[] {
    const peerIds = new Set<string>();
    for (const e of this.edges) {
      if (e.source === nodeId && e.target !== nodeId) peerIds.add(e.target);
      if (e.target === nodeId && e.source !== nodeId) peerIds.add(e.source);
    }
    const peers: PersistedNode[] = [];
    for (const id of peerIds) {
      const node = this.nodes.get(id);
      if (node) peers.push(node);
    }
    return peers;
  }

  getStatus(): BrokerStatus {
    return {
      paused: this.paused,
      consecutiveCount: this.consecutiveCount,
      maxConsecutiveMessages: this.maxConsecutiveMessages,
      ipcPath: this.ipcPath,
    };
  }

  getMessageLog(): MessageLogEntry[] {
    return this.messageLog.slice();
  }

  setPaused(paused: boolean): BrokerStatus {
    this.paused = Boolean(paused);
    const status = this.getStatus();
    this.callbacks.onStatusChange?.(status);
    return status;
  }

  setMaxConsecutive(limit: number): BrokerStatus {
    if (!Number.isFinite(limit) || limit <= 0) return this.getStatus();
    this.maxConsecutiveMessages = Math.max(1, Math.min(100, Math.floor(limit)));
    const status = this.getStatus();
    this.callbacks.onStatusChange?.(status);
    return status;
  }

  resetConsecutiveCount(): BrokerStatus {
    if (this.consecutiveCount !== 0) {
      this.consecutiveCount = 0;
      const status = this.getStatus();
      this.callbacks.onStatusChange?.(status);
      return status;
    }
    return this.getStatus();
  }

  private pushLog(entry: Omit<MessageLogEntry, 'id' | 'timestamp'>): MessageLogEntry {
    const full: MessageLogEntry = {
      ...entry,
      id: `msg-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      timestamp: Date.now(),
    };
    const from = this.nodeCounts.get(entry.fromId);
    const to = entry.toId ? this.nodeCounts.get(entry.toId) : undefined;
    if (entry.status === 'delivered') {
      if (from) from.sent++;
      if (to) to.received++;
    } else if (from && (entry.status === 'blocked' || entry.status === 'paused')) {
      from.blocked++;
    }
    this.messageLog.push(full);
    if (this.messageLog.length > MAX_LOG_ENTRIES) {
      this.messageLog.shift();
    }
    this.callbacks.onMessage?.(full);
    return full;
  }

  private resolveTarget(fromId: string, query: string): { node?: PersistedNode; error?: string } {
    const peers = this.getConnectedPeers(fromId).filter(isTerminal);
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return { error: 'Destino vazio.' };
    }
    if (peers.length === 0) {
      return { error: 'Este terminal nao possui conexoes no canvas. Conecte-o a outro terminal primeiro.' };
    }

    // 1. Exact ID or exact label (case-insensitive)
    const exact = peers.filter(
      p => p.id.toLowerCase() === normalized || p.label.toLowerCase() === normalized
    );
    if (exact.length === 1) return { node: exact[0] };

    // 2. Agent name match if unique among connected peers (ex.: "codex" -> "Codex-1")
    const byAgent = peers.filter(p => p.agentName.toLowerCase() === normalized);
    if (byAgent.length === 1) return { node: byAgent[0] };
    if (byAgent.length > 1) {
      return {
        error: `Destino "${query}" e ambiguo entre os conectados: ${byAgent.map(p => p.label).join(', ')}. Use o nome exato.`,
      };
    }

    // 3. Prefix match on label if unique
    const byPrefix = peers.filter(p => p.label.toLowerCase().startsWith(normalized));
    if (byPrefix.length === 1) return { node: byPrefix[0] };

    return {
      error: `Destino "${query}" nao esta conectado a este terminal. Conectados: ${peers.map(p => p.label).join(', ')}.`,
    };
  }

  private enqueueForTarget<T>(targetId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.targetQueues.get(targetId) || Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>(r => {
      release = r;
    });
    const chain = prev.then(() => next);
    this.targetQueues.set(targetId, chain);

    return prev.then(async () => {
      try {
        return await fn();
      } finally {
        release();
        if (this.targetQueues.get(targetId) === chain) {
          this.targetQueues.delete(targetId);
        }
      }
    });
  }

  private validateRequest(line: string): {
    req?: Record<string, unknown>;
    error?: string;
  } {
    try {
      return { req: JSON.parse(line) };
    } catch {
      return { error: 'JSON invalido.' };
    }
  }

  resetNodeStats(): void {
    for (const counts of this.nodeCounts.values()) {
      counts.sent = 0;
      counts.received = 0;
      counts.blocked = 0;
    }
  }

  getPerNodeStats(): NodeMessageStats[] {
    return [...this.nodes.values()].filter(isTerminal).map(node => {
      return { nodeId: node.id, label: node.label, agentName: node.agentName, ...this.nodeCounts.get(node.id)!,
        connectedPeers: this.getConnectedPeers(node.id).filter(peer => isTerminal(peer) || peer.type === 'portal').length };
    });
  }

  private async handlePortal(sender: PersistedNode, req: Record<string, unknown>) {
    const target = typeof req.target === 'string' ? req.target.trim() : '';
    const portals = this.getConnectedPeers(sender.id).filter(node => node.type === 'portal');
    const matches = portals.filter(node => node.label.toLowerCase() === target.toLowerCase());
    const portal = portals.find(node => node.id === target) ?? (matches.length === 1 ? matches[0] : undefined);
    const command = typeof req.command === 'string' ? req.command : '';
    const args: unknown = req.args ?? [];
    let result: PortalResult;
    let status: MessageLogEntry['status'] = 'blocked';
    if (!isTerminal(sender) || !portal) result = { ok: false, error: 'Portal não conectado ou nome ambíguo.' };
    else if (this.paused) result = { ok: false, error: 'Broker pausado.' };
    else if (!command || !Array.isArray(args) || !args.every((v): v is string => typeof v === 'string')) {
      result = { ok: false, error: 'Comando ou argumentos inválidos.' };
    } else {
      try {
        result = await this.callbacks.onPortalCommand?.(portal.id, command, args) ??
          { ok: false, error: 'Controle de portal indisponível.' };
      } catch (err) {
        result = { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
      status = result.ok ? 'delivered' : 'error';
    }
    this.pushLog({ fromId: sender.id, fromName: sender.label, toId: portal?.id, toName: portal?.label ?? target,
      text: 'portal ' + command, status, reason: result.error });
    return result;
  }

  private handleListAction(fromId: string): Record<string, unknown> {
    const connected = this.getConnectedPeers(fromId);
    const describe = (node: PersistedNode) => ({ id: node.id, label: node.label, agentName: node.agentName });
    return { ok: true, peers: connected.filter(isTerminal).map(describe),
      portals: connected.filter(node => node.type === 'portal').map(describe), paused: this.paused };
  }

  private checkDeliveryBlockers(
    sender: PersistedNode,
    targetQuery: string,
    rawText: string
  ): { error?: string } {
    if (this.paused) {
      this.pushLog({
        fromId: sender.id,
        fromName: sender.label,
        toName: targetQuery,
        text: rawText,
        status: 'paused',
        reason: 'Envio pausado pelo usuario',
      });
      return { error: 'Envio de mensagens esta pausado no Maestro.' };
    }

    if (this.consecutiveCount >= this.maxConsecutiveMessages) {
      this.pushLog({
        fromId: sender.id,
        fromName: sender.label,
        toName: targetQuery,
        text: rawText,
        status: 'blocked',
        reason: `Limite de ${this.maxConsecutiveMessages} mensagens seguidas atingido`,
      });
      return {
        error: `Limite de ${this.maxConsecutiveMessages} mensagens seguidas atingido (protecao contra loop). Digite em um terminal ou clique em Retomar/Zerar no Maestro.`,
      };
    }

    return {};
  }

  private async handleSendAction(
    sender: PersistedNode,
    targetQuery: string,
    rawText: string,
    rawMode: boolean
  ): Promise<Record<string, unknown>> {
    const { node: target, error: targetErr } = this.resolveTarget(sender.id, targetQuery);
    if (!target) {
      this.pushLog({
        fromId: sender.id,
        fromName: sender.label,
        toName: targetQuery,
        text: rawText,
        status: 'error',
        reason: targetErr,
      });
      return { ok: false, error: targetErr };
    }

    this.consecutiveCount += 1;
    const reservedCount = this.consecutiveCount;
    this.callbacks.onStatusChange?.(this.getStatus());

    const targetProfile = this.callbacks.getProfile(target.agentName);
    const formatted = formatMessageText(
      sender.label,
      rawText,
      targetProfile?.prefixTemplate,
      rawMode,
      targetProfile?.pasteMode || 'bracketed'
    );

    const delivery = await this.enqueueForTarget(target.id, () =>
      this.callbacks.deliver(target.id, formatted, targetProfile)
    );

    if (!delivery.ok) {
      this.consecutiveCount = Math.max(0, this.consecutiveCount - 1);
      this.callbacks.onStatusChange?.(this.getStatus());
      this.pushLog({
        fromId: sender.id,
        fromName: sender.label,
        toId: target.id,
        toName: target.label,
        text: rawText,
        status: 'error',
        reason: delivery.error,
      });
      return { ok: false, error: delivery.error || 'Falha na entrega.' };
    }

    this.pushLog({
      fromId: sender.id,
      fromName: sender.label,
      toId: target.id,
      toName: target.label,
      text: rawText,
      status: 'delivered',
    });

    return {
      ok: true,
      toId: target.id,
      toName: target.label,
      consecutiveCount: reservedCount,
      maxConsecutiveMessages: this.maxConsecutiveMessages,
    };
  }

  private async respondToLine(socket: net.Socket, line: string): Promise<void> {
    try {
      const response = await this.handleLine(line);
      if (!socket.destroyed) socket.write(JSON.stringify(response) + '\n');
    } catch (err) {
      const error = (err as Error)?.message || 'Erro interno';
      if (!socket.destroyed) socket.write(JSON.stringify({ ok: false, error }) + '\n');
    }
  }

  private async handleLine(line: string): Promise<Record<string, unknown>> {
    const { req, error: parseErr } = this.validateRequest(line);
    if (!req) return { ok: false, error: parseErr };

    const auth = this.authenticateRequest(req);
    if ('error' in auth) return { ok: false, error: auth.error };
    return this.routeRequest(req, auth.sender);
  }

  private authenticateRequest(req: Record<string, unknown>): { sender: PersistedNode } | { error: string } {
    const fromId = typeof req.fromId === 'string' ? req.fromId : '';
    const providedToken = typeof req.token === 'string' ? req.token : '';
    if (!this.isValidToken(providedToken, fromId)) {
      return { error: 'Token de autenticacao invalido.' };
    }

    const sender = this.nodes.get(fromId);
    if (!sender) {
      return { error: 'Terminal remetente nao encontrado no canvas.' };
    }

    return { sender };
  }

  private async routeRequest(req: Record<string, unknown>, sender: PersistedNode): Promise<Record<string, unknown>> {
    if (req.action === 'portal') return { ...await this.handlePortal(sender, req) };
    if (req.action === 'list') {
      return this.handleListAction(sender.id);
    }

    if (req.action !== 'send') {
      return { ok: false, error: `Acao desconhecida: ${String(req.action)}` };
    }

    const targetQuery = typeof req.target === 'string' ? req.target : '';
    const rawText = typeof req.message === 'string' ? req.message : '';
    const rawMode = Boolean(req.raw);

    if (!rawText.trim()) {
      return { ok: false, error: 'Mensagem vazia.' };
    }

    const blocker = this.checkDeliveryBlockers(sender, targetQuery, rawText);
    if (blocker.error) return { ok: false, error: blocker.error };

    return this.handleSendAction(sender, targetQuery, rawText, rawMode);
  }
}
