import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { LocalStorage } from '../src/main/storage';
import type { WorkspaceState } from '../src/shared/types';

export function runStorageTests() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-storage-'));
  const defaultAgents = path.join(tmpDir, 'default-agents.json');
  const dataDir = path.join(tmpDir, 'userData');

  try {
    fs.writeFileSync(
      defaultAgents,
      JSON.stringify([
        { name: 'Shell', command: '', pasteMode: 'plain', enterDelayMs: 60 },
        { name: 'Codex', command: 'codex', pasteMode: 'bracketed', enterDelayMs: 220 }
      ]),
      'utf8'
    );

    const store = new LocalStorage(dataDir, defaultAgents);

    // Agents file copied to userData
    const agents = store.loadAgents();
    assert.strictEqual(agents.length, 2);
    assert.ok(fs.existsSync(store.agentsPath));

    // Default workspace on first run
    const def = store.loadWorkspace('/work');
    assert.strictEqual(def.nodes.length, 1);
    assert.strictEqual(def.nodes[0].cwd, '/work');

    // Persist 4 terminals + connections + viewport + broker settings
    const saved: WorkspaceState = {
      version: 1,
      nodes: [
        { id: 'n1', label: 'Claude-1', agentName: 'Claude Code', cwd: '/proj/a', x: 10, y: 20, width: 500, height: 320 },
        { id: 'n2', label: 'Codex-1', agentName: 'Codex', commandOverride: 'codex --model o3', cwd: '/proj/b', x: 560, y: 20, width: 520, height: 340 },
        { id: 'n3', label: 'Agy-1', agentName: 'Agy', cwd: '/proj/c', x: 10, y: 400, width: 500, height: 320 },
        { id: 'n4', label: 'Shell-1', agentName: 'Shell', cwd: '/proj/d', x: 560, y: 400, width: 500, height: 320 },
      ],
      edges: [
        { id: 'e1', source: 'n1', target: 'n2', sourceHandle: 'right', targetHandle: 'left' },
        { id: 'e2', source: 'n2', target: 'n3', sourceHandle: 'bottom', targetHandle: 'top' },
      ],
      viewport: { x: -45, y: 12, zoom: 0.85 },
      broker: { paused: true, maxConsecutiveMessages: 9 },
    };

    store.saveWorkspace(saved);
    const reloaded = store.loadWorkspace('/fallback');
    assert.deepStrictEqual(reloaded, saved);

    // Corrupt workspace falls back cleanly
    const workspaceFile = path.join(store.workspacesDir, 'workspace_main.json');
    fs.writeFileSync(workspaceFile, '{not valid json', 'utf8');
    const recovered = store.loadWorkspace('/fallback');
    assert.strictEqual(recovered.nodes.length, 1);
    assert.strictEqual(recovered.nodes[0].cwd, '/fallback');

    console.log('  [ok] storage.test.ts');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
