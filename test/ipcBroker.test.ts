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

// Send one raw line to the broker and resolve with the first response line.
function sendLine(ipcPath: string, line: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(ipcPath);
    let buf = '';
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(
      () => finish(() => { socket.destroy(); reject(new Error('timeout waiting for broker reply')); }),
      8000
    );
    socket.setEncoding('utf8');
    socket.once('error', err =>
      finish(() => (buf.trim() ? resolve(buf.trim()) : reject(err)))
    );
    // write (not end): server sockets are not half-open, FIN would cut delayed replies
    socket.on('connect', () => socket.write(line + '\n'));
    socket.on('data', chunk => {
      buf += chunk;
      const idx = buf.indexOf('\n');
      if (idx !== -1) {
        finish(() => { socket.destroy(); resolve(buf.slice(0, idx)); });
      }
    });
    socket.on('close', () =>
      finish(() => (buf.trim() ? resolve(buf.trim()) : reject(new Error('broker closed without reply'))))
    );
  });
}

// Pipelined variant: write all lines on one connection, collect every response line.
function sendLines(ipcPath: string, lines: string[]): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(ipcPath);
    let buf = '';
    const responses: string[] = [];
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(
      () => finish(() => { socket.destroy(); reject(new Error('timeout waiting for broker replies')); }),
      8000
    );
    socket.setEncoding('utf8');
    socket.once('error', err => finish(() => reject(err)));
    socket.on('connect', () => socket.write(lines.join('\n') + '\n'));
    socket.on('data', chunk => {
      buf += chunk;
      let idx: number;
      while ((idx = buf.indexOf('\n')) !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line) responses.push(line);
      }
      if (responses.length >= lines.length) {
        finish(() => { socket.destroy(); resolve(responses); });
      }
    });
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
    assert.equal(broker.setMaxConsecutive(150).maxConsecutiveMessages, 100);
    assert.equal(broker.setMaxConsecutive(0.5).maxConsecutiveMessages, 1);
    broker.setMaxConsecutive(2);
    for (const invalid of [NaN, Infinity, -Infinity, 0, -1]) {
      assert.equal(broker.setMaxConsecutive(invalid).maxConsecutiveMessages, 2);
    }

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

    // Raw-socket cases against a strict per-node-token broker.
    const queueEvents: string[] = [];
    const portalCalls: string[] = [];
    const strictBroker = new IpcBroker({
      onPortalCommand: async (id, command, args) => {
        portalCalls.push(id);
        return { ok: true, data: { command, args } };
      },
      strictPerNodeTokens: true,
      deliver: async (targetNodeId, text) => {
        const seq = /seq-\d/.exec(text)?.[0];
        if (seq) {
          queueEvents.push(`start:${seq}`);
          // Later messages finish faster: without per-target queuing they would overtake seq-1.
          await new Promise(r => setTimeout(r, (4 - Number(seq.slice(-1))) * 30));
          queueEvents.push(`end:${seq}`);
        }
        delivered.push({ targetNodeId, text });
        return { ok: true };
      },
      getProfile: name => profiles[name],
    });
    await strictBroker.start();
    try {
      const strictNodes: PersistedNode[] = [
        { id: 's-claude', label: 'Claude-1', agentName: 'Claude Code', cwd: '.', x: 0, y: 0, width: 500, height: 300 },
        { id: 's-codex', label: 'Codex-1', agentName: 'Codex', cwd: '.', x: 600, y: 0, width: 500, height: 300 },
      ];
      strictBroker.syncGraph(strictNodes, [{ id: 'se-1', source: 's-claude', target: 's-codex' }]);
      strictBroker.setMaxConsecutive(100);
      const claudeToken = strictBroker.getTokenForNode('s-claude');
      const strictList = (fromId: string, token: string) =>
        JSON.stringify({ action: 'list', fromId, token });

      // 9. Another node's token is rejected under strictPerNodeTokens
      const otherToken = JSON.parse(
        await sendLine(strictBroker.ipcPath, strictList('s-claude', strictBroker.getTokenForNode('s-codex')))
      );
      assert.deepStrictEqual(otherToken, { ok: false, error: 'Token de autenticacao invalido.' });

      // 10. Master token is also rejected under strictPerNodeTokens
      const masterToken = JSON.parse(
        await sendLine(strictBroker.ipcPath, strictList('s-claude', strictBroker.token))
      );
      assert.deepStrictEqual(masterToken, { ok: false, error: 'Token de autenticacao invalido.' });

      // 11. Own per-node token is accepted (control)
      const ownToken = JSON.parse(
        await sendLine(strictBroker.ipcPath, strictList('s-claude', claudeToken))
      );
      assert.strictEqual(ownToken.ok, true);
      assert.deepStrictEqual(ownToken.peers.map((p: { id: string }) => p.id), ['s-codex']);

      // 12. Malformed JSON is rejected before auth
      const malformed = JSON.parse(await sendLine(strictBroker.ipcPath, '{not valid json'));
      assert.deepStrictEqual(malformed, { ok: false, error: 'JSON invalido.' });

      // 13. Unknown action is rejected
      const unknown = JSON.parse(
        await sendLine(
          strictBroker.ipcPath,
          JSON.stringify({ action: 'bogus', fromId: 's-claude', token: claudeToken })
        )
      );
      assert.deepStrictEqual(unknown, { ok: false, error: 'Acao desconhecida: bogus' });

      // 14. Payload above the 128 KB request limit is rejected
      const oversize = JSON.parse(
        await sendLine(
          strictBroker.ipcPath,
          JSON.stringify({
            action: 'send', fromId: 's-claude', token: claudeToken,
            target: 'Codex-1', message: 'x'.repeat(200 * 1024),
          })
        )
      );
      assert.strictEqual(oversize.ok, false);
      assert.match(oversize.error, /Payload excede o limite de 128 KB\./);

      // 15. Deliveries to the same target stay sequential (no interleaving/overtaking)
      const seqLines = ['seq-1', 'seq-2', 'seq-3'].map(message =>
        JSON.stringify({
          action: 'send', fromId: 's-claude', token: claudeToken,
          target: 'Codex-1', message,
        })
      );
      const seqResponses = (await sendLines(strictBroker.ipcPath, seqLines)).map(l => JSON.parse(l));
      assert.strictEqual(seqResponses.length, 3);
      assert.ok(seqResponses.every(r => r.ok === true && r.toId === 's-codex'));
      assert.deepStrictEqual(queueEvents, [
        'start:seq-1', 'end:seq-1',
        'start:seq-2', 'end:seq-2',
        'start:seq-3', 'end:seq-3',
      ]);

      const portal = { ...strictNodes[0], type: 'portal' as const, id: 'browser', label: 'Navegador' };
      strictBroker.syncGraph([...strictNodes, portal], [
        { id: 'agents', source: 's-claude', target: 's-codex' },
        { id: 'browser-edge', source: portal.id, target: 's-claude' },
      ]);
      const list = JSON.parse(await sendLine(strictBroker.ipcPath, strictList('s-claude', claudeToken)));
      assert.deepEqual(list.portals.map((p: PersistedNode) => p.id), [portal.id]);
      const request = (fromId: string, token: string) => sendLine(strictBroker.ipcPath, JSON.stringify({
        action: 'portal', target: portal.label, command: 'snapshot', args: [], fromId, token,
      })).then(line => JSON.parse(line));
      assert.deepEqual(await request('s-claude', claudeToken), { ok: true, data: { command: 'snapshot', args: [] } });
      assert.equal((await request('s-codex', strictBroker.getTokenForNode('s-codex'))).ok, false);
      assert.equal((await request('s-claude', 'invalid')).ok, false);
      assert.deepEqual(portalCalls, ['browser']);
      assert.deepEqual(strictBroker.getPerNodeStats().map(n => [n.nodeId, n.sent, n.received, n.blocked, n.connectedPeers]),
        [['s-claude', 4, 0, 0, 2], ['s-codex', 0, 3, 1, 1]]);
      assert.deepEqual(strictBroker.getMessageLog().slice(-2).map(e => e.status), ['delivered', 'blocked']);

      // 16. stop() destroys live sockets, refuses new connections, and is idempotent
      const heldSocket = net.createConnection(strictBroker.ipcPath);
      await once(heldSocket, 'connect');
      const heldClosed = once(heldSocket, 'close');
      await strictBroker.stop();
      await heldClosed;
      assert.strictEqual(heldSocket.destroyed, true);
      await assert.rejects(sendLine(strictBroker.ipcPath, '{}'));
      await strictBroker.stop();
    } finally {
      await strictBroker.stop();
    }

    console.log('  [ok] ipcBroker.test.ts');
  } finally {
    await broker.stop();
  }
}
