# Maestro local: plano

App de desktop para Windows e Linux, com vários agentes de IA em terminais num canvas, trocando mensagens. Uso próprio.

**Base:** Electron, node-pty, xterm.js. React, React Flow e TypeScript entram na fase 2. Dados em JSON local.

## Fases

| Fase | Entrega | Pronta quando |
|---|---|---|
| 0. Ambiente | Node.js, Git, ferramentas de compilação | A janela abre nos dois sistemas |
| 1. Terminal | Um terminal com seletor de agente | Cada agente abre e redimensiona direito, nos dois sistemas |
| 2. Canvas | Vários terminais; listar só os agentes instalados | Quatro terminais ao mesmo tempo |
| 3. Persistência | Posições, pastas, comandos e conexões | Reabrir traz o mesmo layout |
| 4. Comunicação | Conexões e comando `enviar` | Claude Code e Codex trocam tarefa e resposta; depois OpenCode, Agy e Freebuff, um por vez |
| 5. Empacotamento | `.exe` e AppImage, gerados em cada sistema | Funciona fora do ambiente de desenvolvimento |

## Perfis de agente (`agents.json`)

Nome e comando (ou caminho completo). Na fase 4 entram: forma de colar o texto, intervalo antes do Enter e instrução inicial sobre o `enviar`. O perfil Shell cobre outras ferramentas.

## Diferenças entre sistemas

| Item | Windows | Linux |
|---|---|---|
| Shell | PowerShell | `$SHELL` |
| Terminal virtual | ConPTY (Windows 10 1809+) | PTY nativo |
| Compilação | Visual Studio Build Tools, Python | `build-essential`, Python 3 |
| Canal do `enviar` | Named pipe | Unix socket |

## Riscos

- Mensagem digitada e não enviada: testar o intervalo antes do Enter.
- Agentes em loop: limite de mensagens seguidas e botão de pausa.
- Dois agentes no mesmo arquivo: no começo, um escreve e o outro revisa.
- Servidor do `enviar`: só local, com token; manter a aprovação de comandos dos agentes.
- Freebuff no Windows: há relato de falha na CLI; testar antes, ou usar Linux/WSL.
- Agy no Linux: fica em `~/.local/bin`; se não abrir, use o caminho completo.

**Fora da primeira versão:** notas, desenhos, navegador, SSH e macOS.
