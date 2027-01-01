#!/usr/bin/env node
'use strict';

const fs = require('fs');
const net = require('net');

function usage() {
  console.error('Uso: portal --list | portal <comando> <portal> [argumentos...]');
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
    socket.setEncoding('utf8');
    socket.on('data', chunk => {
      data += chunk;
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

  const list = args[0] === '--list';
  const [command, target, ...values] = args;
  if (!list && !target) { usage(); process.exitCode = 1; return; }
  const res = await request(ipcPath, list ? { action: 'list', token, fromId } :
    { action: 'portal', command, target, args: values, token, fromId });
  if (!res.ok) throw new Error(res.error || 'Falha no portal.');
  const data = list ? res.portals : res.data;
  if (data !== undefined) console.log(typeof data === 'string' ? data : JSON.stringify(data, null, 2));
}

main().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
