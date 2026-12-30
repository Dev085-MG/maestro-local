
const { IpcBroker } = require('./dist/main/ipcBroker');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

async function runVerification() {
  const token = crypto.randomBytes(24).toString('hex');
  const ipcPath = process.platform === 'win32' ? `\\\\.\\pipe\\maestro-test-${crypto.randomBytes(6).toString('hex')}` : path.join('/tmp', `maestro-test-${crypto.randomBytes(6).toString('hex')}.sock`);
  
  const broker = new IpcBroker({
    deliver: async (targetNodeId, formattedText) => {
      console.log(`[DELIVERED] to ${targetNodeId}: ${formattedText}`);
      return { ok: true };
    },
    getProfile: (name) => ({ name, command: '', pasteMode: 'plain', enterDelayMs: 0 }),
  }, ipcPath);

  await broker.start();
  
  broker.syncGraph([
    { id: 'n-1', label: 'Claude-1', agentName: 'Claude Code', cwd: '.', x: 0, y: 0, width: 100, height: 100 },
    { id: 'n-2', label: 'Codex-1', agentName: 'Codex', cwd: '.', x: 100, y: 0, width: 100, height: 100 },
    { id: 'n-3', label: 'OpenCode-1', agentName: 'OpenCode', cwd: '.', x: 200, y: 0, width: 100, height: 100 },
    { id: 'n-4', label: 'Agy-1', agentName: 'Agy', cwd: '.', x: 300, y: 0, width: 100, height: 100 },
    { id: 'n-5', label: 'Freebuff-1', agentName: 'Freebuff', cwd: '.', x: 400, y: 0, width: 100, height: 100 },
  ], [
    { source: 'n-1', target: 'n-2' },
    { source: 'n-1', target: 'n-3' },
    { source: 'n-1', target: 'n-4' },
    { source: 'n-1', target: 'n-5' },
  ]);

  console.log(JSON.stringify({ ipcPath, token, brokerReady: true }));
}

runVerification().catch(console.error);
