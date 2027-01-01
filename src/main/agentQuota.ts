import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { AgentQuotaSnapshot, UsageWindow } from '../shared/types';

const DAY = 86_400_000;

function* files(dir: string, pattern: RegExp): Generator<{ file: string; modified: number }> {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return; }
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* files(file, pattern);
    else if (entry.isFile() && pattern.test(entry.name)) {
      try { yield { file, modified: fs.statSync(file).mtimeMs }; }
      catch { /* Session removed during collection. */ }
    }
  }
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
}

function* events(file: string, marker: string): Generator<Record<string, unknown>> {
  const buffer = Buffer.allocUnsafe(65536);
  const decoder = new StringDecoder('utf8');
  let pending = '';
  let fd: number | undefined;
  try {
    fd = fs.openSync(file, 'r');
    for (;;) {
      const bytes = fs.readSync(fd, buffer);
      pending += bytes ? decoder.write(buffer.subarray(0, bytes)) : decoder.end() + '\n';
      let start = 0;
      for (let end = pending.indexOf('\n'); end !== -1; end = pending.indexOf('\n', start)) {
        const line = pending.slice(start, end);
        start = end + 1;
        if (!line.includes(marker)) continue;
        try { yield record(JSON.parse(line)); } catch { /* Partial JSONL event. */ }
      }
      pending = pending.slice(start);
      if (!bytes) break;
    }
  } catch { /* Local usage logs are optional. */ }
  finally { if (fd !== undefined) fs.closeSync(fd); }
}

function codex(home: string, snapshot: AgentQuotaSnapshot) {
  let latest: { file: string; modified: number } | undefined;
  for (const entry of files(path.join(home, '.codex', 'sessions'), /^rollout-.*\.jsonl$/)) {
    if (!latest || entry.modified > latest.modified) latest = entry;
  }
  if (!latest) return;
  for (const event of events(latest.file, 'token_count')) {
    const payload = record(event.payload);
    if (payload.type !== 'token_count' || !payload.rate_limits) continue;
    const limits = record(payload.rate_limits);
    const windows: UsageWindow[] = [];
    for (const key of ['primary', 'secondary']) {
      const w = record(limits[key]);
      if (typeof w.used_percent !== 'number') continue;
      windows.push({ label: key, usedPercent: w.used_percent,
        detail: typeof w.window_minutes === 'number' ? w.window_minutes + ' min' : undefined,
        resetsAt: typeof w.resets_at === 'number' ? w.resets_at * 1000 : undefined });
    }
    if (!windows.length) continue;
    const tokens = record(record(payload.info).total_token_usage).total_tokens;
    Object.assign(snapshot, { available: true, source: 'codex-rollout', windows,
      plan: typeof limits.plan_type === 'string' ? limits.plan_type : undefined,
      updatedAt: Date.parse(String(event.timestamp)) || latest.modified,
      note: typeof tokens === 'number' ? `Tokens acumulados na sessão: ${tokens}.` : undefined });
  }
}

function claude(home: string, snapshot: AgentQuotaSnapshot) {
  const now = Date.now();
  const cutoff = now - DAY;
  const totals = new Map<string, number>();
  let anonymous = 0;
  let updatedAt = 0;
  for (const { file, modified } of files(path.join(home, '.claude', 'projects'), /\.jsonl$/)) {
    if (modified < cutoff) continue;
    for (const event of events(file, '"usage"')) {
      const time = Date.parse(String(event.timestamp));
      if (!(time >= cutoff && time <= now)) continue;
      const message = record(event.message);
      const usage = record(message.usage);
      const counts = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']
        .map(key => usage[key]).filter((n): n is number => typeof n === 'number' && n >= 0);
      if (!counts.length) continue;
      const total = counts.reduce((a, b) => a + b, 0);
      if (typeof message.id === 'string') totals.set(message.id, Math.max(total, totals.get(message.id) ?? 0));
      else anonymous += total;
      updatedAt = Math.max(time, updatedAt);
    }
  }
  if (updatedAt) Object.assign(snapshot, { available: true, source: 'claude-jsonl', updatedAt,
    tokensToday: [...totals.values()].reduce((a, b) => a + b, anonymous),
    note: 'Consumo registrado nas últimas 24h, incluindo cache. Limite do plano indisponível.' });
}

export function collectAgentQuotas(agentNames: string[], homeDir = os.homedir()): AgentQuotaSnapshot[] {
  return [...new Set(agentNames)].map(agentName => {
    const snapshot: AgentQuotaSnapshot = { agentName, available: false, source: 'broker-only', windows: [],
      note: 'Sem dados locais de cota disponíveis. As mensagens do broker são contabilizadas separadamente.' };
    if (agentName.toLowerCase() === 'codex') codex(homeDir, snapshot);
    if (agentName.toLowerCase() === 'claude code') claude(homeDir, snapshot);
    return snapshot;
  });
}
