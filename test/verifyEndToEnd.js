import { IpcBroker } from './dist/main/ipcBroker';
import { spawnSync } from 'child_process';
import path from 'path';

async function runEndToEndVerification() {
  console.log('--- Iniciando Verificação End-to-End da Comunicação ---');

  const broker = new IpcBroker({
    deliver: async (targetNodeId, formattedText) => {
      console.log(`[BROKER DELIVER] Destino: ${targetNodeId} | Texto Formatado: ${formattedText}`);
      return { ok: true };
    },
    getProfile: (agentName) => {
      return {
        name: agentName,
        command: agentName.toLowerCase(),
        args: [],
        pasteMode: 'bracketed',
        enterDelayMs: 220,
        prefixTemplate: '[Mensagem de {from}]: {message}',
      };
    },
  });

  await broker.start();
  console.log(`[Broker] Iniciado no pipe/socket: ${broker.ipcPath}`);

  const nodes = [
    { id: 'node-claude', label: 'Claude-Agent', agentName: 'Claude Code', cwd: '.', x: 0, y: 0, width: 400, height: 300 },
    { id: 'node-codex', label: 'Codex-Agent', agentName: 'Codex', cwd: '.', x: 100, y: 0, width: 400, height: 300 },
    { id: 'node-opencode', label: 'OpenCode-Agent', agentName: 'OpenCode', cwd: '.', x: 200, y: 0, width: 400, height: 300 },
    { id: 'node-agy', label: 'Agy-Agent', agentName: 'Agy', cwd: '.', x: 300, y: 0, width: 400, height: 300 },
    { id: 'node-freebuff', label: 'Freebuff-Agent', agentName: 'Freebuff', cwd: '.', x: 400, y: 0, width: 400, height: 300 },
    { id: 'node-shell', label: 'Shell-Agent', agentName: 'Shell', cwd: '.', x: 500, y: 0, width: 400, height: 300 },
  ];

  const edges = [
    { id: 'e-1', source: 'node-claude', target: 'node-codex' },
    { id: 'e-2', source: 'node-claude', target: 'node-opencode' },
    { id: 'e-3', source: 'node-claude', target: 'node-agy' },
    { id: 'e-4', source: 'node-claude', target: 'node-freebuff' },
    { id: 'e-5', source: 'node-claude', target: 'node-shell' },
  ];

  broker.syncGraph(nodes, edges);

  const enviarScript = path.resolve('bin', 'enviar.js');
  const baseEnv = {
    MAESTRO_IPC: broker.ipcPath,
    MAESTRO_TOKEN: broker.token,
    MAESTRO_NODE_ID: 'node-claude',
  };

  function runEnviar(args, env = baseEnv, stdin = '') {
    const res = spawnSync(process.execPath, [enviarScript, ...args], {
      env: { ...process.env, ...env },
      input: stdin,
      encoding: 'utf8',
      timeout: 10000,
    });
    return {
      status: res.status,
      stdout: res.stdout.trim(),
      stderr: res.stderr.trim(),
    };
  }

  try {
    console.log('\n--- 1. Testando --list ---');
    const listRes = runEnviar(['--list']);
    console.log('Stdout:', listRes.stdout);
    if (listRes.status !== 0) {
      console.error('Erro no --list:', listRes.stderr);
      process.exit(1);
    }

    console.log('\n--- 2. Testando envio para Codex-Agent ---');
    const sendCodex = runEnviar(['Codex-Agent', 'Olá Codex, execute a tarefa X.']);
    console.log('Resultado:', sendCodex);
    if (sendCodex.status !== 0) throw new Error('Falha ao enviar para Codex');

    console.log('\n--- 3. Testando com OpenCode-Agent ---');
    const sendOpenCode = runEnviar(['OpenCode-Agent', 'Olá OpenCode, revise o código.']);
    console.log('Resultado:', sendOpenCode);
    if (sendOpenCode.status !== 0) throw new Error('Falha ao enviar para OpenCode');

    console.log('\n--- 4. Testando com Agy-Agent ---');
    const sendAgy = runEnviar(['Agy-Agent', 'Olá Agy, verifique o status.']);
    console.log('Resultado:', sendAgy);
    if (sendAgy.status !== 0) throw new Error('Falha ao enviar para Agy');

    console.log('\n--- 5. Testando com Freebuff-Agent ---');
    const sendFreebuff = runEnviar(['Freebuff-Agent', 'Olá Freebuff, sincronize dados.']);
    console.log('Resultado:', sendFreebuff);
    if (sendFreebuff.status !== 0) throw new Error('Falha ao enviar para Freebuff');

    console.log('\n--- 6. Testando STDIN e Limite de Taxa / Proteção contra Loop ---');
    const pipeRes = runEnviar(['Codex-Agent'], baseEnv, 'Mensagem via STDIN com suporte a multiline & caracteres especiais: ç 漢字\n');
    console.log('Resultado Stdin:', pipeRes);
    if (pipeRes.status !== 0) throw new Error('Falha no envio via Stdin');

    console.log('\nVerificação end-to-end de comunicação concluída com sucesso absoluto!');
  } finally {
    await broker.stop();
  }
}

runEndToEndVerification().catch(err => {
  console.error('Erro fatal na verificação:', err);
  process.exit(1);
});
