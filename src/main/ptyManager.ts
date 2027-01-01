import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { IDisposable, IPty } from 'node-pty';
import type { spawn } from 'node-pty';
import type { AgentProfile, PasteMode } from '../shared/types';
import { formatDeliveryPayload, injectPathEnv, resolveLaunch, validateCwd } from './launch';
import { logger } from '../shared/logger';

const MAX_BUFFER_CHARS = 65536;

function escapeCmdPath(p: string): string {
  return p.replace(/%/g, '%%');
}

function quotePosixSingle(p: string): string {
  return `'${p.replace(/'/g, `'\\''`)}'`;
}

export interface SpawnOptions {
  nodeId: string;
  label: string;
  profile: AgentProfile;
  commandOverride?: string;
  cwd: string;
  cols: number;
  rows: number;
  extraEnv: Record<string, string>;
}

type ManagedPty = Pick<IPty, 'onData' | 'onExit' | 'write' | 'kill' | 'resize'>;
type SpawnFn = (...args: Parameters<typeof spawn>) => ManagedPty;

interface PtySession {
  nodeId: string;
  label: string;
  profile: AgentProfile;
  process: ManagedPty;
  listeners: IDisposable[];
  buffer: string;
  exited: boolean;
  shimDir?: string;
}

export class PtyManager {
  private sessions = new Map<string, PtySession>();
  private readonly binDir: string;
  private readonly shimRoot: string;
  private readonly onData: (nodeId: string, data: string) => void;
  private readonly onExit: (nodeId: string, exitCode: number) => void;

  constructor(
    binDir: string,
    onData: (nodeId: string, data: string) => void,
    onExit: (nodeId: string, exitCode: number) => void,
    private readonly spawnFn: SpawnFn = require('node-pty').spawn
  ) {
    this.binDir = binDir;
    this.shimRoot = path.join(
      os.tmpdir(),
      `maestro-bin-${process.pid}-${crypto.randomBytes(4).toString('hex')}`
    );
    this.onData = onData;
    this.onExit = onExit;
  }

  private createNodeShim(
    nodeId: string,
    extraEnv: Record<string, string>
  ): string | undefined {
    const ipcPath = extraEnv.MAESTRO_IPC;
    const token = extraEnv.MAESTRO_TOKEN;
    const fromId = extraEnv.MAESTRO_NODE_ID || nodeId;
    if (!ipcPath || !token || !fromId) return undefined;

    const safeName = nodeId.replace(/[^a-zA-Z0-9_-]/g, '_');
    const dir = path.join(this.shimRoot, `${safeName}-${crypto.randomBytes(3).toString('hex')}`);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

    try {
      const ctxPath = path.join(dir, 'ctx.json');
      fs.writeFileSync(
        ctxPath,
        JSON.stringify({ ipcPath, token, fromId }),
        { encoding: 'utf8', mode: 0o600 }
      );

      for (const tool of ['enviar', 'portal']) {
        const scriptPath = path.join(this.binDir, tool + '.js');
        const nodeExec = extraEnv.MAESTRO_NODE || process.execPath;

        if (process.platform === 'win32') {
          // Copy enviar.js next to ctx.json so the .cmd only references %~dp0.
          // cmd.exe does not strip a UTF-8 BOM (it breaks "@echo off" as "'´╗┐@echo'"),
          // so keep line 1 pure ASCII and switch to UTF-8 via chcp 65001 before nodeExec.
          const localScript = path.join(dir, tool + '.js');
          fs.copyFileSync(scriptPath, localScript);
          const cmdContent = [
            '@echo off',
            'chcp 65001 >nul',
            'setlocal',
            'set "ELECTRON_RUN_AS_NODE=1"',
            `"${escapeCmdPath(nodeExec)}" "%~dp0${tool}.js" --config "%~dp0ctx.json" %*`,
            'exit /b %ERRORLEVEL%',
            '',
          ].join('\r\n');
          fs.writeFileSync(path.join(dir, tool + '.cmd'), cmdContent, 'utf8');
        } else {
          const shContent = [
            '#!/usr/bin/env sh',
            'DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"',
            `ELECTRON_RUN_AS_NODE=1 exec ${quotePosixSingle(nodeExec)} ${quotePosixSingle(scriptPath)} --config "$DIR/ctx.json" "$@"`,
            '',
          ].join('\n');
          const shPath = path.join(dir, tool);
          fs.writeFileSync(shPath, shContent, { encoding: 'utf8', mode: 0o700 });
          try {
            fs.chmodSync(shPath, 0o700);
          } catch (err) {
            logger.warn('Could not set executable permission on node shim', {
              operation: 'chmodSync shim',
              nodeId,
              path: shPath,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
      }

      return dir;
    } catch (err) {
      this.removeShimDir(dir);
      throw err;
    }
  }

  private removeShimDir(dir?: string): void {
    if (!dir) return;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      logger.debug('Could not remove shim directory', {
        operation: 'removeShimDir',
        path: dir,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  hasRunning(nodeId: string): boolean {
    const s = this.sessions.get(nodeId);
    return Boolean(s && !s.exited);
  }

  getBuffer(nodeId: string): string {
    return this.sessions.get(nodeId)?.buffer || '';
  }

  getSessionProfile(nodeId: string): AgentProfile | undefined {
    return this.sessions.get(nodeId)?.profile;
  }

  updateLabel(nodeId: string, label: string): void {
    const s = this.sessions.get(nodeId);
    if (s) s.label = label;
  }

  refreshProfiles(profiles: AgentProfile[]): void {
    const byName = new Map(profiles.map(p => [p.name, p]));
    for (const session of this.sessions.values()) {
      const updated = byName.get(session.profile.name);
      if (updated) {
        session.profile = updated;
      }
    }
  }

  spawnOrAttach(opts: SpawnOptions): { ok: boolean; error?: string; buffer?: string } {
    const existing = this.sessions.get(opts.nodeId);
    if (existing && !existing.exited) {
      return { ok: true, buffer: existing.buffer };
    }
    return this.spawnFresh(opts);
  }

  spawnFresh(opts: SpawnOptions): { ok: boolean; error?: string } {
    this.kill(opts.nodeId);

    const command =
      opts.commandOverride !== undefined && opts.commandOverride.trim() !== ''
        ? opts.commandOverride.trim()
        : opts.profile.command;
    const args = opts.profile.args || [];
    let cwd: string;
    try {
      cwd = validateCwd(opts.cwd);
    } catch (err: any) {
      // Saved workspaces may point at folders that no longer exist; fall back instead of failing the spawn.
      logger.warn('Invalid terminal cwd, falling back to home directory', {
        nodeId: opts.nodeId,
        cwd: opts.cwd,
        error: err?.message || String(err),
      });
      cwd = os.homedir();
    }
    const cols = Math.max(20, Math.floor(opts.cols || 80));
    const rows = Math.max(5, Math.floor(opts.rows || 24));

    const [file, spawnArgs] = resolveLaunch(command, args);
    const shimDir = this.createNodeShim(opts.nodeId, opts.extraEnv);
    const envWithBin = injectPathEnv(process.env, this.binDir, {
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      ...opts.extraEnv,
    });
    const env = shimDir ? injectPathEnv(envWithBin, shimDir, {}) : envWithBin;

    try {
      const proc = this.spawnFn(file, spawnArgs, {
        name: 'xterm-256color',
        cols,
        rows,
        cwd,
        env,
      });

      const session: PtySession = {
        nodeId: opts.nodeId,
        label: opts.label,
        profile: opts.profile,
        process: proc,
        listeners: [],
        buffer: '',
        exited: false,
        shimDir,
      };
      this.sessions.set(opts.nodeId, session);

      session.listeners.push(proc.onData(data => {
        if (this.sessions.get(opts.nodeId) !== session) return;
        session.buffer += data;
        if (session.buffer.length > MAX_BUFFER_CHARS) {
          session.buffer = session.buffer.slice(-MAX_BUFFER_CHARS);
        }
        this.onData(opts.nodeId, data);
      }));

      session.listeners.push(proc.onExit(({ exitCode }) => {
        if (this.sessions.get(opts.nodeId) !== session) return;
        session.exited = true;
        this.releaseSessionResources(session);
        const msg = `\r\n[processo encerrado, codigo ${exitCode}]\r\n`;
        session.buffer += msg;
        this.onData(opts.nodeId, msg);
        this.onExit(opts.nodeId, exitCode);
      }));

      return { ok: true };
    } catch (err: any) {
      this.kill(opts.nodeId);
      this.removeShimDir(shimDir);
      return { ok: false, error: err?.message || String(err) };
    }
  }

  writeRaw(nodeId: string, data: string): boolean {
    const session = this.sessions.get(nodeId);
    if (!session || session.exited) return false;
    try {
      session.process.write(data);
      return true;
    } catch (err) {
      logger.debug('Write to PTY process failed', {
        operation: 'writeRaw',
        nodeId,
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  deliverText(
    nodeId: string,
    text: string,
    overrides?: { pasteMode?: PasteMode; enterDelayMs?: number; enterKey?: string }
  ): Promise<{ ok: boolean; error?: string }> {
    const session = this.sessions.get(nodeId);
    if (!session || session.exited) {
      return Promise.resolve({ ok: false, error: 'Terminal destino nao esta em execucao.' });
    }

    const pasteMode: PasteMode =
      overrides?.pasteMode || session.profile.pasteMode || 'bracketed';
    const enterDelayMs =
      overrides?.enterDelayMs ?? session.profile.enterDelayMs ?? 200;
    const enterKey = overrides?.enterKey || session.profile.enterKey || '\r';
    const payload = formatDeliveryPayload(text, pasteMode);

    return new Promise(resolve => {
      try {
        session.process.write(payload);
      } catch (err: any) {
        return resolve({ ok: false, error: err?.message || 'Falha ao escrever no terminal.' });
      }

      setTimeout(() => {
        if (this.sessions.get(nodeId) !== session || session.exited) {
          return resolve({ ok: false, error: 'Terminal destino encerrou durante o envio.' });
        }
        try {
          session.process.write(enterKey);
          resolve({ ok: true });
        } catch (err: any) {
          resolve({ ok: false, error: err?.message || 'Falha ao enviar Enter.' });
        }
      }, Math.max(0, enterDelayMs));
    });
  }

  resize(nodeId: string, cols: number, rows: number): void {
    const session = this.sessions.get(nodeId);
    if (!session || session.exited) return;
    if (cols > 0 && rows > 0) {
      try {
        session.process.resize(Math.floor(cols), Math.floor(rows));
      } catch (err) {
        logger.debug('Resize of PTY process failed (process may have exited)', {
          operation: 'resize process',
          nodeId,
          cols,
          rows,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  private releaseSessionResources(session: PtySession): void {
    for (const listener of session.listeners.splice(0)) {
      try {
        listener.dispose();
      } catch (err) {
        logger.debug('Failed to dispose PTY listener', {
          operation: 'dispose listener',
          nodeId: session.nodeId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    this.removeShimDir(session.shimDir);
    session.shimDir = undefined;
  }

  kill(nodeId: string): void {
    const session = this.sessions.get(nodeId);
    if (!session) return;
    this.sessions.delete(nodeId);
    this.releaseSessionResources(session);
    if (!session.exited) {
      session.exited = true;
      try {
        session.process.kill();
      } catch (err) {
        logger.debug('Kill of PTY process failed (process may already be dead)', {
          operation: 'kill process',
          nodeId,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  killAll(): void {
    for (const id of Array.from(this.sessions.keys())) {
      this.kill(id);
    }
    this.removeShimDir(this.shimRoot);
  }
}
