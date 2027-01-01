import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { collectAgentQuotas } from '../src/main/agentQuota';

export function runAgentQuotaTests() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-quotas-'));
  try {
    const agents = ['Codex', 'Claude Code', 'Shell'];
    assert.ok(collectAgentQuotas(agents, home).every(q => !q.available && q.source === 'broker-only' && q.note));
    const dir = path.join(home, '.codex/sessions/2027/01/01');
    fs.mkdirSync(dir, { recursive: true });
    const event = (used: number) => JSON.stringify({ payload: { type: 'token_count',
      rate_limits: { plan_type: 'pro', primary: { used_percent: used, window_minutes: 300, resets_at: 1800000000 },
        secondary: { used_percent: 19, window_minutes: 10080 } },
      info: { total_token_usage: { total_tokens: 1234 } } } });
    const old = path.join(dir, 'rollout-old.jsonl');
    fs.writeFileSync(old, event(99));
    fs.utimesSync(old, 1, 1);
    fs.writeFileSync(path.join(dir, 'rollout-new.jsonl'), [event(3), event(7), '{incomplete'].join('\n'));

    const project = path.join(home, '.claude/projects/example');
    fs.mkdirSync(project, { recursive: true });
    const usage = (id: string, time: number) => JSON.stringify({ timestamp: new Date(time).toISOString(),
      message: { id, usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 2 } } });
    const now = Date.now();
    fs.writeFileSync(path.join(project, 'session.jsonl'), [
      usage('old', now - 2 * 86400000), usage('a', now), usage('a', now), usage('b', now),
    ].join('\n'));
    const [codex, claude, shell] = collectAgentQuotas(agents, home);
    assert.equal(codex.plan, 'pro');
    assert.equal(codex.available, true);
    assert.match(codex.note ?? '', /1234/);
    assert.deepEqual(codex.windows.map(w => [w.usedPercent, w.detail, w.resetsAt]), [
      [7, '300 min', 1800000000000], [19, '10080 min', undefined],
    ]);
    assert.equal(claude.available, true);
    assert.equal(claude.tokensToday, 32);
    assert.equal(shell.available, false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
  console.log('  [ok] agentQuota.test.ts');
}
