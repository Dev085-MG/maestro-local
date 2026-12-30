import assert from 'assert';
import os from 'os';
import path from 'path';
import { IpcBroker } from '../src/main/ipcBroker';
import { PtyManager } from '../src/main/ptyManager';
import type { AgentProfile, PersistedNode } from '../src/shared/types';

function waitFor(
  predicate: () => boolean,
  timeoutMs: number,
  label: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer);
        resolve();
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timeout aguardando: ${label}`));
      }
    }, 50);
  });
}

export async function runLivePtyTest() {
  const outputs = new Map<string, string>();
  const binDir = path.resolve(process.cwd(), 'bin');

  const shellProfile: AgentProfile = {
    name: 'Shell',
    command: '',
    pasteMode: 'plain',
    enterDelayMs: 80,
    enterKey: '\r',
    prefixTemplate: '# [Mensagem de {from}]: {message}',
  };

  const ptyManager = new PtyManager(
    binDir,
    (nodeId, data) => {
      outputs.set(nodeId, (outputs.get(nodeId) || '') + data);
    },
    () => {}
  );

  const broker = new IpcBroker({
    deliver: (targetId, formatted) => ptyManager.deliverText(targetId, formatted),
    getProfile: () => shellProfile,
  });

  await broker.start();

  const nodes: PersistedNode[] = [1, 2, 3, 4].map(i => ({
    id: `n-${i}`,
    label: `Shell-${i}`,
    agentName: 'Shell',
    cwd: os.homedir(),
    x: i * 100,
    y: 0,
    width: 500,
    height: 300,
  }));

  broker.syncGraph(nodes, [{ id: 'e-12', source: 'n-1', target: 'n-2' }]);

  try {
    // 1. Spawn 4 PTYs simultaneously
    for (const n of nodes) {
      const res = ptyManager.spawnFresh({
        nodeId: n.id,
        label: n.label,
        profile: shellProfile,
        cwd: n.cwd,
        cols: 100,
        rows: 24,
        extraEnv: {
          MAESTRO_IPC: broker.ipcPath,
          MAESTRO_TOKEN: broker.token,
          MAESTRO_NODE_ID: n.id,
          MAESTRO_NODE_NAME: n.label,
          MAESTRO_NODE: process.execPath,
        },
      });
      assert.strictEqual(res.ok, true, `Falha ao abrir ${n.label}: ${res.error}`);
    }

    // Wait for all 4 PowerShell prompts ("PS ")
    await waitFor(
      () => nodes.every(n => (outputs.get(n.id) || '').includes('PS ')),
      12000,
      'prompt inicial dos 4 terminais'
    );

    // Resize all 4 PTYs
    for (const n of nodes) {
      ptyManager.resize(n.id, 110, 30);
    }

    // 2. Shell-1 invokes real `enviar` CLI (from injected PATH using MAESTRO_NODE) to Shell-2
    ptyManager.writeRaw('n-1', 'enviar --raw Shell-2 "Write-Output (\'LIVE_\' + \'MSG_OK\')"\r');
    await waitFor(
      () => (outputs.get('n-2') || '').includes('LIVE_MSG_OK'),
      12000,
      'Shell-2 executar LIVE_MSG_OK enviado por Shell-1 via enviar'
    );

    await new Promise(r => setTimeout(r, 300));

    // 3. Shell-2 replies back to Shell-1 over the same edge
    ptyManager.writeRaw('n-2', 'enviar --raw Shell-1 "Write-Output (\'LIVE_\' + \'REPLY_OK\')"\r');
    await waitFor(
      () => (outputs.get('n-1') || '').includes('LIVE_REPLY_OK'),
      12000,
      'Shell-1 executar LIVE_REPLY_OK enviado por Shell-2 via enviar'
    );

    assert.strictEqual(broker.getStatus().consecutiveCount, 2);

    // PowerShell pipes stdin through enviar.cmd to a connected terminal.
    ptyManager.writeRaw('n-1', '"Write-Output (\'LIVE_PIPE_\' + \'OK\')" | enviar --raw Shell-2\r');
    await waitFor(
      () => (outputs.get('n-2') || '').includes('LIVE_PIPE_OK'),
      12000,
      'Shell-2 executar mensagem recebida via pipe'
    );
    assert.strictEqual(broker.getStatus().consecutiveCount, 3);
    console.log('  [ok] ptyLive.test.ts (4 PTYs + enviar bidirecional e stdin)');
  } finally {
    ptyManager.killAll();
    await broker.stop();
  }
}
