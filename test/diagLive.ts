import { PtyManager } from '../src/main/ptyManager';
import { IpcBroker } from '../src/main/ipcBroker';
import type { AgentProfile, PersistedNode } from '../src/shared/types';

const outputs = new Map<string, string>();

function waitFor(predicate: () => boolean, timeoutMs: number, label: string) {
  return new Promise<void>((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      if (predicate()) { clearInterval(timer); resolve(); }
      else if (Date.now() - start > timeoutMs) { clearInterval(timer); reject(new Error(`Timeout: ${label}`)); }
    }, 50);
  });
}

async function main() {
  const shellProfile: AgentProfile = {
    name: 'Shell', command: '', pasteMode: 'plain', enterDelayMs: 80,
    enterKey: '\r', prefixTemplate: '# [Mensagem de {from}]: {message}',
  };
  const ptyManager = new PtyManager(process.cwd() + '/bin', (id, data) => {
    outputs.set(id, (outputs.get(id) || '') + data);
  }, () => {});
  const broker = new IpcBroker({
    deliver: (id, text) => ptyManager.deliverText(id, text),
    getProfile: () => shellProfile,
  });
  await broker.start();
  const nodes: PersistedNode[] = [1, 2].map(i => ({
    id: `n-${i}`, label: `Shell-${i}`, agentName: 'Shell', cwd: process.env.HOME || process.cwd(),
    x: 0, y: 0, width: 100, height: 100,
  }));
  broker.syncGraph(nodes, [{ id: 'e', source: 'n-1', target: 'n-2' }]);
  for (const n of nodes) {
    const res = ptyManager.spawnFresh({
      nodeId: n.id, label: n.label, profile: shellProfile, cwd: n.cwd,
      cols: 100, rows: 24,
      extraEnv: {
        MAESTRO_IPC: broker.ipcPath, MAESTRO_TOKEN: broker.token,
        MAESTRO_NODE_ID: n.id, MAESTRO_NODE_NAME: n.label,
        MAESTRO_NODE: process.execPath,
      },
    });
    console.log('spawn', n.id, JSON.stringify(res));
  }
  await waitFor(() => nodes.every(n => (outputs.get(n.id) || '').includes('PS ')), 12000, 'prompt inicial');
  for (const n of nodes) ptyManager.resize(n.id, 110, 30);
  await new Promise(r => setTimeout(r, 500));
  console.log('--- n-1 cmd ---');
  ptyManager.writeRaw('n-1', 'where.exe enviar\r');
  await new Promise(r => setTimeout(r, 1000));
  console.log((outputs.get('n-1') || '').slice(-400));
  ptyManager.writeRaw('n-1', 'enviar --list\r');
  await new Promise(r => setTimeout(r, 1500));
  console.log('n-1 after list:', JSON.stringify(outputs.get('n-1') || ''));
  ptyManager.writeRaw('n-1', "enviar --raw Shell-2 \"Write-Output (\\'LIVE_\\' + \\'MSG_OK\\')\"\r");
  await waitFor(() => (outputs.get('n-2') || '').includes('LIVE_MSG_OK'), 6000, 'Shell-2 executar LIVE_MSG_OK');
  console.log('MSG_OK OK');
  ptyManager.killAll();
  await broker.stop();
}
main().catch(e => { console.error(e); process.exit(1); });
