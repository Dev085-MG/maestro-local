import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IPty } from 'node-pty';
import { PtyManager, type SpawnOptions } from '../src/main/ptyManager';

class FakePty {
  data?: Parameters<IPty['onData']>[0];
  exit?: Parameters<IPty['onExit']>[0];
  writes: string[] = [];
  killed = false;
  failDispose = false;

  onData: IPty['onData'] = listener => {
    this.data = listener;
    return { dispose: () => {
      this.data = undefined;
      if (this.failDispose) throw new Error('test dispose failure');
    } };
  };

  onExit: IPty['onExit'] = listener => {
    this.exit = listener;
    return { dispose: () => { this.exit = undefined; } };
  };

  write(data: string) { this.writes.push(data); }
  kill() { this.killed = true; }
  resize() {}
}

export async function runPtyManagerTests() {
  const processes: FakePty[] = [];
  const exits: Array<[string, number]> = [];
  let shimDir = '';
  let failSpawn = false;
  let spawnCwd: string | undefined;
  const manager = new PtyManager(path.resolve('bin'), () => {}, (id, code) => exits.push([id, code]),
    (_file, _args, options) => {
      spawnCwd = options.cwd;
      const env = options.env ?? {};
      const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path');
      assert.ok(pathKey);
      shimDir = env[pathKey]!.split(path.delimiter)[0];
      assert.ok(fs.existsSync(path.join(shimDir, 'ctx.json')));
      if (failSpawn) throw new Error('test spawn failure');
      const proc = new FakePty();
      processes.push(proc);
      return proc;
    });
  const opts: SpawnOptions = {
    nodeId: 'a', label: 'Shell', cwd: os.homedir(), cols: 80, rows: 24,
    profile: { name: 'Shell', command: '', pasteMode: 'bracketed', enterDelayMs: 0 },
    extraEnv: { MAESTRO_IPC: 'test', MAESTRO_TOKEN: 'test' },
  };
  try {
    assert.deepEqual(manager.spawnFresh({ ...opts, cwd: path.join(__filename, 'missing') }), { ok: true });
    assert.equal(spawnCwd, os.homedir());
    const [first] = processes;
    first.data!('discard');
    first.data!('x'.repeat(65536));
    assert.equal(manager.getBuffer('a'), 'x'.repeat(65536));

    assert.deepEqual(await manager.deliverText('a', 'hello', { enterKey: '\n' }), { ok: true });
    assert.deepEqual(first.writes, ['\x1b[200~hello\x1b[201~', '\n']);
    const pending = manager.deliverText('a', 'pending', { pasteMode: 'plain' });
    first.exit!({ exitCode: 7 });
    assert.equal((await pending).ok, false);
    assert.equal((await manager.deliverText('a', 'late')).ok, false);
    assert.deepEqual(first.writes, ['\x1b[200~hello\x1b[201~', '\n', 'pending']);
    assert.deepEqual(exits, [['a', 7]]);
    assert.equal(manager.hasRunning('a'), false);
    assert.equal(first.data, undefined);
    assert.equal(first.exit, undefined);
    assert.equal(fs.existsSync(shimDir), false);

    assert.deepEqual(manager.spawnFresh(opts), { ok: true });
    const second = processes[1];
    second.failDispose = true;
    manager.kill('a');
    assert.equal(second.data, undefined);
    assert.equal(second.exit, undefined);
    assert.equal(second.killed, true);
    assert.equal(manager.getSessionProfile('a'), undefined);
    assert.equal(fs.existsSync(shimDir), false);

    failSpawn = true;
    assert.deepEqual(manager.spawnFresh(opts), { ok: false, error: 'test spawn failure' });
    assert.equal(fs.existsSync(shimDir), false);
    assert.equal(manager.getSessionProfile('a'), undefined);

    failSpawn = false;
    for (const nodeId of ['a', 'b']) {
      assert.deepEqual(manager.spawnFresh({ ...opts, nodeId }), { ok: true });
    }
    const shimRoot = path.dirname(shimDir);
    fs.writeFileSync(path.join(shimRoot, 'orphan-shim'), 'test');
    manager.killAll();
    for (const nodeId of ['a', 'b']) assert.equal(manager.getSessionProfile(nodeId), undefined);
    for (const proc of processes.slice(2)) {
      assert.equal(proc.killed, true);
      assert.equal(proc.data, undefined);
      assert.equal(proc.exit, undefined);
    }
    assert.equal(fs.existsSync(shimRoot), false);
  } finally {
    manager.killAll();
  }
  console.log('  [ok] ptyManager.test.ts');
}
