#!/usr/bin/env node
'use strict';

const fs = require('fs');
const net = require('net');

function usage() {
  console.error('Uso:');
  console.error('  enviar --list                 Lista agentes conectados a este terminal');
  console.error('  enviar <destino> <mensagem>   Envia mensagem para um agente conectado');
  console.error('  enviar --raw <destino> <msg>  Envia sem prefixo de remetente');
  console.error('  echo "msg" | enviar <destino> Envia mensagem lida da entrada padrao');
}

const MAX_STDIN_BYTES = 120 * 1024;

function readStdin() {
  return new Promise((resolve, reject) => {
    if (process.stdin.isTTY) return resolve('');
    let buf = '';
    let bytes = 0;
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', chunk => {
      bytes += Buffer.byteLength(chunk, 'utf8');
      if (bytes > MAX_STDIN_BYTES) {
        process.stdin.destroy();
        reject(new Error('Entrada padrao excede o limite de 120 KB.'));
        return;
      }
      buf += chunk;
    });
    // Remove apenas quebras de linha finais adicionadas pelo shell/pipe, preservando espacos
    process.stdin.on('end', () => resolve(buf.replace(/(?:\r?\n)+$/, '')));
    process.stdin.on('error', () => resolve(''));
  });
}

function request(ipcPath, payload) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(ipcPath);
    let data = '';
    let settled = false;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (err) reject(err);
      else resolve(val);
    };

    socket.setTimeout(10000, () => finish(new Error('Tempo esgotado aguardando o Maestro.')));
    socket.on('error', err => finish(err));
    socket.on('connect', () => {
      socket.write(JSON.stringify(payload) + '\n');
    });
    socket.on('data', chunk => {
      data += chunk.toString('utf8');
      const idx = data.indexOf('\n');
      if (idx !== -1) {
        const line = data.slice(0, idx);
        try {
          finish(null, JSON.parse(line));
        } catch (err) {
          finish(new Error('Resposta invalida do Maestro: ' + err.message));
        }
      }
    });
    socket.on('end', () => {
      if (!settled && data.trim()) {
        try {
          finish(null, JSON.parse(data.trim()));
        } catch (err) {
          finish(new Error('Resposta incompleta do Maestro.'));
        }
      } else if (!settled) {
        finish(new Error('Conexao encerrada sem resposta.'));
      }
    });
  });
}

async function main() {
  const rawArgs = process.argv.slice(2);
  let configPath = '';
  const args = [];
  for (let i = 0; i < rawArgs.length; i++) {
    if (rawArgs[i] === '--config' && i + 1 < rawArgs.length && !configPath) {
      configPath = rawArgs[++i];
    } else {
      args.push(rawArgs[i]);
    }
  }

  let ipcPath = process.env.MAESTRO_IPC;
  let token = process.env.MAESTRO_TOKEN;
  let fromId = process.env.MAESTRO_NODE_ID;

  if (configPath) {
    try {
      const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      if (cfg && typeof cfg === 'object') {
        ipcPath = cfg.ipcPath || ipcPath;
        token = cfg.token || token;
        fromId = cfg.fromId || fromId;
      }
    } catch (err) {
      console.error('Erro ao ler configuracao do terminal Maestro:', err.message);
      process.exit(2);
    }
  }

  if (args.length === 0 || args[0] === '-h' || args[0] === '--help') {
    usage();
    process.exit(args.length === 0 ? 1 : 0);
  }

  if (!ipcPath || !token || !fromId) {
    console.error('Erro: este comando precisa rodar dentro de um terminal aberto pelo Maestro local.');
    process.exit(2);
  }

  if (args[0] === '--list' || args[0] === '--listar' || args[0] === '-l' || args[0] === '--peers') {
    const res = await request(ipcPath, { action: 'list', token, fromId });
    if (!res.ok) {
      console.error('Erro:', res.error || 'falha ao listar conexoes');
      process.exit(1);
    }
    const peers = res.peers || [];
    if (peers.length === 0) {
      console.log('Nenhum agente conectado a este terminal.');
    } else {
      console.log('Agentes conectados:');
      for (const p of peers) {
        console.log(`- ${p.label} (${p.agentName})`);
      }
    }
    if (res.paused) {
      console.log('[Aviso: envio de mensagens esta pausado no Maestro]');
    }
    process.exit(0);
  }

  let raw = false;
  let idx = 0;
  if (args[0] === '--raw') {
    raw = true;
    idx = 1;
  }

  const target = args[idx];
  if (!target) {
    usage();
    process.exit(1);
  }

  let message = args.slice(idx + 1).join(' ');
  if (!message) {
    message = await readStdin();
  }
  if (!message) {
    console.error('Erro: informe a mensagem como argumento ou via stdin.');
    process.exit(1);
  }

  const res = await request(ipcPath, {
    action: 'send',
    token,
    fromId,
    target,
    message,
    raw,
  });

  if (!res.ok) {
    console.error('Erro:', res.error || 'falha ao enviar mensagem');
    process.exit(1);
  }

  console.log(`Enviado para ${res.toName} (${res.consecutiveCount}/${res.maxConsecutiveMessages}).`);
}

main().catch(err => {
  console.error('Erro ao conectar ao Maestro:', err.message);
  process.exit(1);
});
