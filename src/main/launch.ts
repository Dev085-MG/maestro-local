import fs from 'fs';
import os from 'os';
import path from 'path';
import type { AgentProfile, AgentStatus, PasteMode } from '../shared/types';
import { logger } from '../shared/logger';

export function expandHome(filePath: string, homeDir = os.homedir()): string {
  if (filePath === '~') return homeDir;
  if (filePath.startsWith('~/') || filePath.startsWith('~\\')) {
    return path.join(homeDir, filePath.slice(2));
  }
  return filePath;
}

function getEnvValue(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const exact = env[key];
  if (exact !== undefined) return exact;
  const lower = key.toLowerCase();
  for (const k of Object.keys(env)) {
    if (k.toLowerCase() === lower) return env[k];
  }
  return undefined;
}

function isExecutableFile(candidate: string, platform: NodeJS.Platform): boolean {
  try {
    const stat = fs.lstatSync(candidate);
    // Reject symlinks on POSIX; Windows shims/junctions commonly rely on them.
    if (stat.isSymbolicLink() && platform !== 'win32') return false;
    if (!stat.isFile()) return false;
    if (platform === 'win32') return true;
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      logger.debug('Executable probe failed, treating candidate as not executable', {
        operation: 'isExecutableFile',
        path: candidate,
        platform,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    return false;
  }
}

// Resolve cwd to an absolute path and reject anything that is not an existing directory.
export function validateCwd(cwd: string, homeDir = os.homedir()): string {
  if (typeof cwd !== 'string' || !cwd.trim()) {
    throw new Error('Invalid cwd: expected a non-empty directory path.');
  }
  const resolved = path.resolve(expandHome(cwd.trim(), homeDir));
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error(`Invalid cwd: directory does not exist: ${resolved}`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`Invalid cwd: not a directory: ${resolved}`);
  }
  return resolved;
}

export function resolveExecutable(
  command: string,
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir = os.homedir()
): string | null {
  const trimmed = command.trim();
  if (!trimmed) return null;

  const expanded = expandHome(trimmed, homeDir);
  const hasSeparator = expanded.includes('/') || expanded.includes('\\');
  const pathext =
    platform === 'win32'
      ? (getEnvValue(env, 'PATHEXT') || '.COM;.EXE;.BAT;.CMD;.PS1')
          .split(';')
          .filter(Boolean)
          .map(ext => ext.toLowerCase())
      : [''];

  if (hasSeparator) {
    if (isExecutableFile(expanded, platform)) return expanded;
    if (platform === 'win32') {
      for (const ext of pathext) {
        const candidate = expanded + ext;
        if (isExecutableFile(candidate, platform)) return candidate;
      }
    }
    return null;
  }

  const rawPath = getEnvValue(env, 'PATH') || '';
  const dirs = rawPath.split(platform === 'win32' ? ';' : ':').filter(Boolean);

  // PLANO.md: Agy no Linux fica em ~/.local/bin
  if (platform !== 'win32') {
    const localBin = path.join(homeDir, '.local', 'bin');
    if (!dirs.includes(localBin)) dirs.push(localBin);
  }

  for (const dir of dirs) {
    const cleanDir = dir.replace(/^"+|"+$/g, '');
    if (!cleanDir) continue;

    if (platform === 'win32') {
      const lowerName = expanded.toLowerCase();
      const hasExt = pathext.some(ext => lowerName.endsWith(ext));
      if (hasExt) {
        const candidate = path.join(cleanDir, expanded);
        if (isExecutableFile(candidate, platform)) return candidate;
      } else {
        for (const ext of pathext) {
          const candidate = path.join(cleanDir, expanded + ext);
          if (isExecutableFile(candidate, platform)) return candidate;
        }
      }
    } else {
      const candidate = path.join(cleanDir, expanded);
      if (isExecutableFile(candidate, platform)) return candidate;
    }
  }

  return null;
}

export function detectInstalledAgents(
  profiles: AgentProfile[],
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir = os.homedir()
): AgentStatus[] {
  return profiles.map(profile => {
    const cmd = (profile.command || '').trim();
    if (!cmd) {
      return { ...profile, installed: true };
    }
    const resolved = resolveExecutable(cmd, platform, env, homeDir);
    return {
      ...profile,
      installed: resolved !== null,
      resolvedPath: resolved || undefined,
    };
  });
}

function quotePosix(arg: string): string {
  if (/^[a-zA-Z0-9_./:@%+=,-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

// Decide qual processo abrir para cada perfil, em cada sistema.
// "command" aceita nome no PATH ou caminho completo (incluindo ~ no Linux).
export function resolveLaunch(
  command: string,
  args: string[] = [],
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  homeDir = os.homedir(),
  cwd?: string
): [string, string[]] {
  if (cwd !== undefined) validateCwd(cwd, homeDir);
  const trimmed = (command || '').trim();
  if (platform === 'win32') {
    if (!trimmed) return ['powershell.exe', ['-NoLogo']];
    const resolved = expandHome(trimmed, homeDir);
    // cmd /c resolve os .cmd instalados pelo npm e caminhos completos
    return ['cmd.exe', ['/c', resolved, ...args]];
  }

  const shell = env.SHELL || '/bin/bash';
  if (!trimmed) return [shell, ['-l']];

  const resolved = expandHome(trimmed, homeDir);
  const fullCmd = [quotePosix(resolved), ...args.map(quotePosix)].join(' ');
  // -l e -i carregam o PATH do usuario (ex.: ~/.local/bin)
  return [shell, ['-lic', fullCmd]];
}

export function formatDeliveryPayload(
  text: string,
  pasteMode: PasteMode = 'bracketed',
  allowControlChars = false
): string {
  let clean = text.replace(/[\r\n]+$/, '');
  if (!allowControlChars) {
    // Evita escape de bracketed paste (\x1b[201~) ou sequencias de controle arbitrarias
    clean = clean.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
  }
  if (pasteMode === 'bracketed') {
    return `\x1b[200~${clean}\x1b[201~`;
  }
  return clean;
}

export function formatMessageText(
  fromName: string,
  message: string,
  template?: string,
  raw = false,
  pasteMode: PasteMode = 'bracketed'
): string {
  if (raw) return message;
  const tpl = template || '[Mensagem de {from}]: {message}';
  // Em perfil Shell/plain, achata quebras de linha para evitar execucao acidental de linhas seguintes
  const safeMessage =
    pasteMode === 'plain' ? message.replace(/\r?\n+/g, ' | ') : message;
  return tpl.replace(/\{from\}/g, fromName).replace(/\{message\}/g, safeMessage);
}

export function injectPathEnv(
  baseEnv: NodeJS.ProcessEnv,
  prependDir: string,
  extraEnv: Record<string, string>,
  platform: NodeJS.Platform = process.platform
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v !== undefined) env[k] = v;
  }

  const delimiter = platform === 'win32' ? ';' : ':';
  const existingPathKey =
    Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH';
  const currentPath = env[existingPathKey] || '';
  const parts = currentPath.split(delimiter).filter(Boolean);
  if (!parts.includes(prependDir)) {
    env[existingPathKey] = [prependDir, ...parts].join(delimiter);
  }

  for (const [k, v] of Object.entries(extraEnv)) {
    env[k] = v;
  }

  return env;
}
