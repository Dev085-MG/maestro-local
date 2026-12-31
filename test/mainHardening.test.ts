import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createRotatingFileSink } from '../src/main/fileLogger';
import { guardedHandler, guardedResultHandler } from '../src/main/ipcGuard';
import { logger, setLogSink } from '../src/shared/logger';

function testFileRotation() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-log-'));
  try {
    const file = path.join(dir, 'nested', 'maestro.log');
    const append = createRotatingFileSink(file, 4);
    append('abc');
    assert.equal(fs.readFileSync(file, 'utf8'), 'abc\n');
    append('d');
    assert.equal(fs.readFileSync(file + '.1', 'utf8'), 'abc\nd\n');
    append('next');
    assert.equal(fs.readFileSync(file + '.1', 'utf8'), 'next\n');
    append('x');
    assert.equal(fs.readFileSync(file, 'utf8'), 'x\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function testThrowingSink() {
  const failure = new Error('sink failure');
  const warn = mock.method(console, 'warn', () => {});
  try {
    setLogSink(() => { throw failure; });
    assert.doesNotThrow(() => logger.info('test sink'));
    assert.deepEqual(warn.mock.calls[0].arguments, ['Maestro log sink failed', failure]);
  } finally {
    setLogSink(null);
    warn.mock.restore();
  }
}

async function testGuard() {
  const logs: string[] = [];
  const unhandled: unknown[] = [];
  const onUnhandled = (err: unknown) => { unhandled.push(err); };
  const start = mock.method(globalThis, 'setTimeout');
  const clear = mock.method(globalThis, 'clearTimeout');
  process.on('unhandledRejection', onUnhandled);
  setLogSink(line => logs.push(line));
  try {
    let rejectLate!: (reason: Error) => void;
    const pending = new Promise<never>((_, reject) => { rejectLate = reject; });
    await assert.rejects(guardedHandler('slow', () => pending, 5)(), /'slow' timed out after 5 ms/);
    assert.equal(start.mock.callCount(), 1);
    assert.equal(clear.mock.callCount(), 1);
    assert.equal(clear.mock.calls[0].arguments[0], start.mock.calls[0].result);
    rejectLate(new Error('late failure'));
    await nextTurn();
    assert.deepEqual(unhandled, []);
    assert.ok(logs.some(line => line.includes('late failure') && line.includes('slow')));

    const noDeadline = guardedHandler('dialog', async () => {
      await nextTurn();
      return 'selected';
    }, null);
    assert.equal(await noDeadline(), 'selected');
    assert.equal(start.mock.callCount(), 1);

    const never = () => new Promise<never>(() => {});
    assert.deepEqual(await guardedResultHandler('result', never, 5)(), {
      ok: false, error: "IPC handler 'result' timed out after 5 ms",
    });
    const failure = async () => { throw new Error('handler failure'); };
    assert.deepEqual(await guardedResultHandler('result', failure)(), { ok: false, error: 'handler failure' });
  } finally {
    start.mock.restore();
    clear.mock.restore();
    setLogSink(null);
    process.off('unhandledRejection', onUnhandled);
  }
}

export async function runMainHardeningTests() {
  testFileRotation();
  testThrowingSink();
  let calls = 0;
  const handler = (_event: string) => ++calls;
  const validateSender = (event: string) => event === 'main';
  const invoke = guardedHandler('value', handler, null, validateSender);
  const invokeResult = guardedResultHandler('result', handler, null, validateSender);
  await assert.rejects(invoke('subframe'), /Unauthorized IPC sender/);
  assert.deepEqual(await invokeResult('subframe'), { ok: false, error: 'Unauthorized IPC sender' });
  assert.equal(calls, 0);
  assert.equal(await invoke('main'), 1);
  await testGuard();
  console.log('  [ok] mainHardening.test.ts');
}
