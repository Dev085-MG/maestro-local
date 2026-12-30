# Maestro local

App de desktop para Windows e Linux com vários agentes de IA em terminais num canvas, trocando mensagens localmente.

## Requisitos de desenvolvimento

- Node.js 22+
- Git
- **Windows:** Visual Studio Build Tools (C++) e Python 3 (opcional para `win32-x64`, pois `node-pty` já traz prebuild N-API).
- **Linux (Debian/Ubuntu):**
  ```bash
  sudo apt update && sudo apt install -y build-essential python3 libfuse2
  ```

## Executar em desenvolvimento

```bash
npm install
npm run typecheck
npm test
node test/runLive.mjs
npm start
```

Se `node-pty` precisar de recompilação no sistema atual:

```bash
npm run rebuild
```

## Como usar

1. **Adicionar terminais:** o seletor lista apenas agentes instalados no `PATH` (mais `Shell`). Clique em `+ Terminal` para abrir vários terminais simultâneos no canvas e `Organizar em grade` para distribuir em grade 2×2.
2. **Organizar:** arraste pela barra de título para mover, redimensione pelas bordas quando selecionado, clique no nome para renomear, clique na pasta para alterar o `cwd` e use `Cmd` para sobrescrever o comando.
3. **Conectar:** arraste de um ponto azul de um terminal até outro para liberar troca bidirecional de mensagens. Duplo clique na linha desconecta.
4. **Comunicação (`enviar`):** o comando `enviar` é injetado automaticamente no `PATH` de cada terminal (usa o próprio binário do Electron via `MAESTRO_NODE` + `ELECTRON_RUN_AS_NODE=1`, sem depender de Node no sistema):
   - `enviar --list` — lista terminais conectados.
   - `enviar <destino> "<mensagem>"` — entrega a mensagem no terminal destino.
   - `echo "msg" | enviar <destino>` — lê da entrada padrão (preservando espaços finais e aceitando multilinha).
   - `enviar --raw <destino> "<texto>"` — envia sem prefixo de remetente.
   - Botão `Instruir` no terminal envia a instrução inicial definida em `agents.json`.
5. **Segurança e proteção contra loop:**
   - Canal exclusivamente local: Named Pipe no Windows, Unix socket (`0600`) no Linux.
   - Token HMAC individual por terminal (`strictPerNodeTokens`), impedindo um terminal de se passar por outro.
   - Limite de 128 KB por requisição, timeout de inatividade (15 s) e fila serializada por terminal destino.
   - Reserva atômica no contador de mensagens seguidas + botão `Pausar mensagens`; qualquer digitação manual zera o contador.
   - Mensagens não-raw para `Shell` (`pasteMode: "plain"`) achatam quebras de linha no comentário `#` para evitar execução acidental; `bracketed` remove sequências `ESC` de escape.
6. **Persistência:** layout, pastas, comandos, conexões, viewport e configurações do broker são salvos em JSON local (`workspace.json` e `agents.json` em `userData` — botão `Config`).

## Perfis de agentes (`agents.json`)

Os perfis padrão (`Shell`, `Claude Code`, `Codex`, `OpenCode`, `Agy`, `Freebuff`) ficam na pasta de dados do app (`Config`). Ao editar `pasteMode`, `enterDelayMs` ou `initInstruction`, clique em `↻ Agentes` para aplicar nos terminais abertos.

- **Agy no Linux:** `~/.local/bin` é verificado automaticamente; se estiver em outro diretório, informe o caminho completo em `command`.
- **Freebuff no Windows:** caso a CLI falhe nativamente no Windows, prefira Linux/WSL.
- **Calibração:** os valores iniciais de `pasteMode` (`bracketed`) e `enterDelayMs` (`220`–`250` ms) são provisórios e podem ser ajustados por perfil se alguma TUI ficar com texto digitado sem enviar Enter.

## Empacotamento (Fase 5)

Os artefatos são gerados em `release/`.

### Windows (`.exe` portátil e instalador NSIS)

```bash
npm run dist:win
```

Gera:
- `release/Maestro Local 1.0.0.exe` (portátil, roda direto sem instalar)
- `release/Maestro Local Setup 1.0.0.exe` (instalador NSIS)

### Linux (`AppImage` — executar em máquina Linux)

```bash
npm install
npm run dist:linux
chmod +x release/*.AppImage
./release/Maestro\ Local-*.AppImage
```

> Nota: `dist:linux` ativa `--config.npmRebuild=true` para compilar `node-pty` contra a ABI do Electron na máquina Linux de destino.
