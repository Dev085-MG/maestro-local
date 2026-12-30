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

    // Invalid JSON in agents falls back to the bundled default agents
    fs.writeFileSync(store.agentsPath, '{not valid json', 'utf8');
    const fallbackAgents = store.loadAgents();
    assert.strictEqual(fallbackAgents.length, 2);
    assert.strictEqual(fallbackAgents[0].name, 'Shell');
    assert.strictEqual(fallbackAgents[1].name, 'Codex');

    // Wrong-shape agents JSON (not an array) also falls back to defaults
    fs.writeFileSync(store.agentsPath, JSON.stringify({ agents: [] }), 'utf8');
    assert.strictEqual(store.loadAgents().length, 2);

    // Wrong-shape workspace JSON (nodes is not an array) falls back to defaults
    fs.writeFileSync(workspaceFile, JSON.stringify({ nodes: 'nope' }), 'utf8');
    const wrongShape = store.loadWorkspace('/fallback2');
    assert.strictEqual(wrongShape.nodes.length, 1);
    assert.strictEqual(wrongShape.nodes[0].cwd, '/fallback2');

    // Invalid node/edge entries are dropped; missing fields get defaults
    fs.writeFileSync(
      workspaceFile,
      JSON.stringify({
        nodes: [{ id: 42 }, { id: 'ok' }],
        edges: [
          { id: 'self', source: 'ok', target: 'ok' },
          { id: 'ghost', source: 'ok', target: 'missing' },
        ],
        viewport: { x: 'bad' },
        broker: { maxConsecutiveMessages: 0 },
      }),
      'utf8'
    );
    const sanitized = store.loadWorkspace('/fallback3');
    assert.strictEqual(sanitized.nodes.length, 1);
    assert.strictEqual(sanitized.nodes[0].id, 'ok');
    assert.strictEqual(sanitized.nodes[0].cwd, '/fallback3');
    assert.strictEqual(sanitized.nodes[0].x, 60);
    assert.strictEqual(sanitized.nodes[0].width, 540);
    assert.strictEqual(sanitized.edges.length, 0);
    assert.deepStrictEqual(sanitized.viewport, { x: 0, y: 0, zoom: 1 });
    assert.strictEqual(sanitized.broker.maxConsecutiveMessages, 6);

    console.log('  [ok] storage.test.ts');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
