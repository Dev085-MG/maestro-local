import assert from 'assert';
import { execFile } from 'child_process';
import fs from 'fs';
import net from 'net';
import { once } from 'events';
import os from 'os';
import path from 'path';
import { IpcBroker, MAX_ACTIVE_CONNECTIONS } from '../src/main/ipcBroker';
import { LocalStorage } from '../src/main/storage';
import type { AgentProfile, PersistedEdge, PersistedNode, WorkspaceState } from '../src/shared/types';

function runEnviar(
  args: string[],
  env: Record<string, string>,
  stdin = ''
): Promise<{ code: number; stdout: string; stderr: string }> {
  const script = path.resolve(process.cwd(), 'bin', 'enviar.js');
  return new Promise(resolve => {
    const child = execFile(
      process.execPath,
      [script, ...args],
      { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 15000 },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ code: 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
        } else {
          const code = typeof (err as any).code === 'number' ? (err as any).code : 1;
          resolve({ code, stdout: String(stdout || ''), stderr: String(stderr || '') });
        }
      }
    );
    child.stdin?.end(stdin);
  });
}

export async function runIpcBrokerTests() {
  const delivered: Array<{ targetNodeId: string; text: string }> = [];
  const profiles: Record<string, AgentProfile> = {
    'Claude Code': {
      name: 'Claude Code',
      command: 'claude',
      pasteMode: 'bracketed',
      enterDelayMs: 10,
      prefixTemplate: '[Mensagem de {from}]: {message}',
    },
    Codex: {
      name: 'Codex',
      command: 'codex',
      pasteMode: 'bracketed',
      enterDelayMs: 10,
      prefixTemplate: '[Mensagem de {from}]: {message}',
    },
    Shell: {
      name: 'Shell',
      command: '',
      pasteMode: 'plain',
      enterDelayMs: 10,
      prefixTemplate: '# [Mensagem de {from}]: {message}',
    },
  };

  const broker = new IpcBroker({
    deliver: async (targetNodeId, formattedText) => {
      delivered.push({ targetNodeId, text: formattedText });
      return { ok: true };
    },
    getProfile: name => profiles[name],
  });

  await broker.start();

  try {
    const nodes: PersistedNode[] = [
      { id: 'n-claude', label: 'Claude-1', agentName: 'Claude Code', cwd: '.', x: 0, y: 0, width: 500, height: 300 },
      { id: 'n-codex', label: 'Codex-1', agentName: 'Codex', cwd: '.', x: 600, y: 0, width: 500, height: 300 },
      { id: 'n-shell', label: 'Shell-1', agentName: 'Shell', cwd: '.', x: 0, y: 400, width: 500, height: 300 },
    ];
    const edges: PersistedEdge[] = [
      { id: 'e-1', source: 'n-claude', target: 'n-codex' },
    ];
    broker.syncGraph(nodes, edges);
    broker.setMaxConsecutive(2);

    const claudeEnv = {
      MAESTRO_IPC: broker.ipcPath,
      MAESTRO_TOKEN: broker.token,
      MAESTRO_NODE_ID: 'n-claude',
    };
    const codexEnv = {
      MAESTRO_IPC: broker.ipcPath,
      MAESTRO_TOKEN: broker.token,
      MAESTRO_NODE_ID: 'n-codex',
    };

    const held: net.Socket[] = [];
    try {
      for (let i = 0; i < MAX_ACTIVE_CONNECTIONS; i++) {
        const socket = net.createConnection(broker.ipcPath);
        held.push(socket);
        await once(socket, 'connect');
      }
      const excess = net.createConnection(broker.ipcPath);
      held.push(excess);
      excess.setTimeout(3000, () => excess.destroy(new Error('Expected broker to close excess connection')));
      let reply = '';
      excess.setEncoding('utf8').on('data', chunk => { reply += chunk; });
      await once(excess, 'close');
      assert.deepStrictEqual(JSON.parse(reply), { ok: false, error: 'Limite de conexoes simultaneas atingido.' });

      const closed = once(held[0], 'close');
      held[0].end();
      await closed;
      const next = await runEnviar(['--list'], claudeEnv);
      assert.strictEqual(next.code, 0, next.stderr);
    } finally {
      for (const socket of held) socket.destroy();
    }

    // 1. Invalid token must be rejected
    const badToken = await runEnviar(['--list'], { ...claudeEnv, MAESTRO_TOKEN: 'wrong' });
    assert.notStrictEqual(badToken.code, 0);
    assert.match(badToken.stderr, /Token/i);

    // 2. List connected peers
    const listRes = await runEnviar(['--list'], claudeEnv);
    assert.strictEqual(listRes.code, 0);
    assert.match(listRes.stdout, /Codex-1/);
    assert.doesNotMatch(listRes.stdout, /Shell-1/);

    // 3. Claude sends task to Codex
    const send1 = await runEnviar(['Codex-1', 'Implemente a funcao X'], claudeEnv);
    assert.strictEqual(send1.code, 0, send1.stderr);
    assert.strictEqual(delivered.length, 1);
    assert.deepStrictEqual(delivered[0], {
      targetNodeId: 'n-codex',
      text: '[Mensagem de Claude-1]: Implemente a funcao X',
    });

    // 4. Codex replies back to Claude over the same edge (bidirectional)
    const send2 = await runEnviar(['Claude-1', 'Pronto, revise o diff'], codexEnv);
    assert.strictEqual(send2.code, 0, send2.stderr);
    assert.strictEqual(delivered.length, 2);
    assert.deepStrictEqual(delivered[1], {
      targetNodeId: 'n-claude',
      text: '[Mensagem de Codex-1]: Pronto, revise o diff',
    });

    // 5. Loop protection triggers on 3rd consecutive message (limit = 2)
    const send3 = await runEnviar(['Codex-1', 'Terceira seguida'], claudeEnv);
    assert.notStrictEqual(send3.code, 0);
    assert.match(send3.stderr, /Limite de 2 mensagens seguidas/);
    assert.strictEqual(delivered.length, 2);

    // 6. Resetting counter (human intervention) unlocks messaging
    broker.resetConsecutiveCount();
    const sendUnconnected = await runEnviar(['Shell-1', 'Oi'], claudeEnv);
    assert.notStrictEqual(sendUnconnected.code, 0);
    assert.match(sendUnconnected.stderr, /nao esta conectado/i);

    // 7. Pause button blocks messages
    broker.setPaused(true);
    const sendPaused = await runEnviar(['Codex-1', 'Durante pausa'], claudeEnv);
    assert.notStrictEqual(sendPaused.code, 0);
    assert.match(sendPaused.stderr, /pausado/i);

    // 8. Unpause delivers again (also matching by agent name "codex")
    broker.setPaused(false);
    const sendResumed = await runEnviar(['codex', 'Retomado'], claudeEnv);
    assert.strictEqual(sendResumed.code, 0, sendResumed.stderr);
    assert.strictEqual(delivered.length, 3);

    broker.resetConsecutiveCount();
    nodes[1].label = 'Códex Equipe';
    broker.syncGraph(nodes, edges);
    const message = 'Primeira linha: ação & <teste> "aspas"\nSegunda linha: ç 漢字';
    const piped = await runEnviar(['Códex Equipe'], claudeEnv, message + '\n');
    assert.strictEqual(piped.code, 0, piped.stderr);
    assert.deepStrictEqual(delivered.at(-1), {
      targetNodeId: 'n-codex',
      text: `[Mensagem de Claude-1]: ${message}`,
    });

    // Recreate storage and broker to exercise the same restoration sequence as main.
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-restart-'));
    const state: WorkspaceState = {
      version: 1, nodes, edges,
      viewport: { x: 10, y: -20, zoom: 0.8 },
      broker: { paused: true, maxConsecutiveMessages: 4 },
    };
    let restarted: IpcBroker | undefined;
    try {
      new LocalStorage(tempDir, '').saveWorkspace(state);
      await broker.stop();
      const restored = new LocalStorage(tempDir, '').loadWorkspace();
      assert.deepStrictEqual(restored.nodes, state.nodes);
      assert.deepStrictEqual(restored.viewport, state.viewport);
      restarted = new IpcBroker({
        deliver: async (targetNodeId, text) => {
          delivered.push({ targetNodeId, text });
          return { ok: true };
        },
        getProfile: name => profiles[name],
      });
      await restarted.start();
      restarted.syncGraph(restored.nodes, restored.edges);
      restarted.setPaused(restored.broker.paused);
      restarted.setMaxConsecutive(restored.broker.maxConsecutiveMessages);
      assert.strictEqual(restarted.getStatus().paused, true);
      assert.strictEqual(restarted.getStatus().maxConsecutiveMessages, 4);
      assert.deepStrictEqual(restarted.getConnectedPeers('n-claude').map(n => n.label), ['Códex Equipe']);
      const restartedEnv = { ...claudeEnv, MAESTRO_IPC: restarted.ipcPath, MAESTRO_TOKEN: restarted.token };
      const blocked = await runEnviar(['Códex Equipe', 'pausado'], restartedEnv);
      assert.match(blocked.stderr, /pausado/i);
      restarted.setPaused(false);
      const afterRestart = await runEnviar(['Códex Equipe', 'restaurado'], restartedEnv);
      assert.strictEqual(afterRestart.code, 0, afterRestart.stderr);
      assert.strictEqual(delivered.at(-1)?.text, '[Mensagem de Claude-1]: restaurado');
    } finally {
      await restarted?.stop();
      fs.rmSync(tempDir, { recursive: true, force: true });
    }

    console.log('  [ok] ipcBroker.test.ts');
  } finally {
    await broker.stop();
  }
}
