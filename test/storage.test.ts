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

    const legacyDir = path.join(tmpDir, 'legacy');
    const workspaceDir = path.join(legacyDir, 'workspaces');
    const sourceDir = path.join(tmpDir, 'project');
    const cloneDir = path.join(tmpDir, 'clone');
    const outside = sourceDir + '-other';
    fs.mkdirSync(workspaceDir, { recursive: true });
    fs.mkdirSync(sourceDir);
    fs.mkdirSync(cloneDir);
    const original = structuredClone(saved);
    original.nodes[0].cwd = sourceDir;
    original.nodes[1].cwd = path.join(sourceDir, 'nested');
    original.nodes[2].cwd = outside;
    original.nodes[3] = { ...original.nodes[3], type: 'note', data: { text: 'Keep this', color: 'blue' },
      cwd: sourceDir, width: 230, height: 160 };
    for (const id of ['main', 'older']) {
      fs.writeFileSync(path.join(workspaceDir, `workspace_${id}.json`), JSON.stringify(original));
    }

    const migrated = new LocalStorage(legacyDir, defaultAgents);
    const catalog = migrated.getWorkspaceCatalog();
    assert.equal(catalog.activeId, 'main');
    assert.deepEqual(catalog.spaces, [{ id: 'default', name: 'Padrao' }]);
    assert.deepEqual(catalog.workspaces.map(w => [w.id, w.name, w.dir]), [
      ['main', 'Principal', sourceDir], ['older', 'older', sourceDir],
    ]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(workspaceDir, 'index.json'), 'utf8')), catalog);
    assert.equal(migrated.listWorkspaces()[0].path, path.join(workspaceDir, 'workspace_main.json'));
    migrated.deleteWorkspace('older');
    assert.throws(() => migrated.deleteWorkspace('Principal'), /only workspace/);
    assert.throws(() => migrated.createWorkspace('PRINCIPAL'), /already exists/);
    assert.throws(() => migrated.createWorkspace({ name: 'Invalid', dir: outside }), /directory/);
    assert.throws(() => migrated.createWorkspace({ name: 'Invalid', dir: defaultAgents }), /directory/);

    const space = migrated.createSpace('Projetos', '#112233');
    const clone = migrated.createWorkspace({ name: 'Cópia', dir: cloneDir, cloneFromId: 'main', spaceId: space.id, group: 'Grupo' });
    assert.equal(clone.group, 'Grupo');
    assert.equal(clone.spaceId, space.id);
    assert.equal(migrated.getCurrentBranch(), 'main');
    const expected = structuredClone(original);
    expected.nodes[0].cwd = cloneDir;
    expected.nodes[1].cwd = path.join(cloneDir, 'nested');
    assert.deepEqual(migrated.switchWorkspace('CÓPIA'), expected);
    assert.equal(new LocalStorage(legacyDir, defaultAgents).getCurrentBranch(), clone.id);
    assert.deepEqual(migrated.switchWorkspace('main'), original);

    assert.throws(() => migrated.updateWorkspaceMeta(clone.id, { name: 'principal' }), /already exists/);
    const other = migrated.createSpace('Outro');
    assert.equal(migrated.renameSpace(other.id, 'Arquivo').name, 'Arquivo');
    const edited = migrated.updateWorkspaceMeta(clone.id, {
      name: 'Nova', pinned: true, group: 'Novo', spaceId: other.id, dir: sourceDir,
    });
    assert.deepEqual([edited.name, edited.group, edited.pinned, edited.spaceId, edited.dir],
      ['Nova', 'Novo', true, other.id, sourceDir]);
    assert.equal(migrated.updateWorkspaceMeta(clone.id, { group: null, pinned: false }).pinned, false);
    assert.throws(() => migrated.deleteSpace('default'));
    migrated.deleteSpace(other.id);
    const moved = migrated.getWorkspaceCatalog().workspaces.find(w => w.id === clone.id);
    assert.equal(moved?.spaceId, 'default');
    assert.equal(moved?.group, undefined);
    migrated.deleteWorkspace('main');
    const restarted = new LocalStorage(legacyDir, defaultAgents);
    assert.equal(restarted.getCurrentBranch(), clone.id);
    assert.deepEqual(restarted.loadWorkspace(), expected);
    assert.throws(() => restarted.deleteWorkspace(clone.id), /only workspace/);

    console.log('  [ok] storage.test.ts');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
