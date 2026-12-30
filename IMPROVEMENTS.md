# REA Maestri: Architecture & Extensibility Improvements

**Analysis Date**: 2026-12-29  
**Project**: Electron desktop app (node-pty, xterm.js, React Flow, TypeScript)  
**Scope**: Framework robustness, agent management, deployment, and extensibility

---

## 1. Executive Summary

REA Maestri is a well-structured foundation for multi-agent terminal orchestration. The current architecture is **solid but monolithic**. Opportunities exist to:
- Decouple agent lifecycle management from IPC
- Introduce plugin-based extensibility for agents and brokers
- Strengthen message routing and async error handling
- Standardize agent profile contracts
- Improve deployment via containerization and config management

**Priority tiers**: 
1. **High** (robustness, security): Error handling, process cleanup, IPC stability
2. **Medium** (operations): Logging, metrics, deployment patterns
3. **Low** (nice-to-have): Plugins, advanced broker strategies, UI improvements

---

## 2. Architecture Overview & Current State

### 2.1 Layering

```
┌─────────────────────────────────────┐
│   Renderer (React + React Flow)     │  TerminalNode, App, ptyBus
├─────────────────────────────────────┤
│   IPC Bridge (preload.ts)           │  API exposure
├─────────────────────────────────────┤
│   Main (Electron main process)      │  
│  ├─ ptyManager (node-pty)          │  Process lifecycle
│  ├─ ipcBroker (message routing)    │  Agent-to-agent comm
│  ├─ storage (workspace state)      │  Persistence
│  ├─ launch (agent resolution)      │  Spawn logic
│  └─ preload (IPC whitelist)        │  
└─────────────────────────────────────┘
```

### 2.2 Strengths

✅ **Clear separation**: Renderer/main via IPC, not direct imports  
✅ **React Flow integration**: Node-based canvas UX is intuitive  
✅ **Terminal fidelity**: xterm.js with copy/paste, resizing, scrollback  
✅ **Flexible agent profiles**: JSON-based agent discovery + command overrides  
✅ **State persistence**: Workspace layout + broker settings saved to disk  
✅ **Loop protection**: Consecutive message counter prevents runaway chains  

### 2.3 Gaps & Risks

❌ **Single ptyManager**: All PTY lifecycle in one class → hard to scale horizontally  
❌ **Monolithic ipcBroker**: Message routing, state, event emission mixed together  
❌ **Limited error resilience**: No circuit breaker, no retry policy, no dead-letter queue  
❌ **Implicit agent contracts**: AgentProfile loosely typed; no validation schema  
❌ **No audit/observability**: Message log is ephemeral (only in-memory); no structured logging  
❌ **IPC sync assumptions**: Some calls assume instant response; no timeout handling  
❌ **Hard-coded paste modes**: Only 'bracketed' | 'plain'; not extensible  
❌ **No process pooling**: Each agent spawns fresh; no reuse/warm start  
❌ **Weak deployment story**: Manual agents.json edits; no Helm/Docker standardization  

---

## 3. Detailed Improvement Proposals

### 3.1 AGENT MANAGEMENT: Plugin-Based Agent Registry

**Problem**: Adding new agent types requires modifying `agents.json` and restarting. No runtime agent loading or hot-swap. Agent profiles have no validation.

**Proposal**: Create an extensible **Agent Registry** with schema validation and optional plugin support.

#### 3.1.1 Define an Agent Profile Schema (Zod)

```typescript
// src/shared/agentSchema.ts
import { z } from 'zod';

export const PasteModeSchema = z.enum(['bracketed', 'plain', 'custom']);

export const AgentProfileSchema = z.object({
  name: z.string().min(1).max(32),
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  pasteMode: PasteModeSchema.default('bracketed'),
  enterDelayMs: z.number().int().min(0).default(50),
  enterKey: z.enum(['\n', '\r\n', '\r']).default('\n'),
  prefixTemplate: z.string().optional(),
  initInstruction: z.string().optional(),
  
  // NEW: Schema validation & runtime info
  env: z.record(z.string()).optional(),
  cwd: z.string().optional(),
  timeout: z.number().int().min(1000).default(30000),
  restartOnFail: z.boolean().default(false),
  maxRetries: z.number().int().min(0).default(3),
  
  // Plugin metadata
  plugin: z.object({
    id: z.string(),
    version: z.string(),
  }).optional(),
});

export type AgentProfile = z.infer<typeof AgentProfileSchema>;
```

**Benefit**: Runtime validation, IDE autocomplete, fails fast on bad config.

#### 3.1.2 Agent Registry Service

```typescript
// src/main/agentRegistry.ts
import { AgentProfileSchema, type AgentProfile } from '../shared/agentSchema';

export class AgentRegistry {
  private profiles = new Map<string, AgentProfile>();
  private plugins = new Map<string, AgentPlugin>();
  
  constructor() {
    this.loadDefaults();
  }
  
  private loadDefaults() {
    // Load from agents.json + validate
    const raw = fs.readJsonSync(AGENTS_JSON_PATH);
    for (const item of raw) {
      const parsed = AgentProfileSchema.parse(item);
      this.register(parsed);
    }
  }
  
  register(profile: AgentProfile) {
    AgentProfileSchema.parse(profile); // validate
    this.profiles.set(profile.name, profile);
  }
  
  async loadPlugin(path: string) {
    // Dynamically require plugin
    const mod = await import(path);
    const plugin: AgentPlugin = mod.default;
    this.plugins.set(plugin.id, plugin);
    for (const agent of plugin.agents) {
      this.register(agent);
    }
  }
  
  get(name: string): AgentProfile | null {
    return this.profiles.get(name) ?? null;
  }
  
  list() {
    return Array.from(this.profiles.values());
  }
}

export interface AgentPlugin {
  id: string;
  version: string;
  agents: AgentProfile[];
  hooks?: {
    onBeforeSpawn?: (profile: AgentProfile) => Promise<void>;
    onAfterSpawn?: (nodeId: string, process: any) => Promise<void>;
  };
}
```

**Benefit**: Decouples agent discovery from main process, allows runtime loading.

---

### 3.2 PTY MANAGEMENT: Process Lifecycle Service

**Problem**: `ptyManager.ts` holds all PTY state; no graceful shutdown, no process pooling, no health checks.

**Proposal**: Split into smaller, focused services:

```typescript
// src/main/services/ptyPool.ts
export class PtyPool {
  private processes = new Map<string, PtyProcess>();
  
  async spawn(nodeId: string, opts: SpawnOpts): Promise<PtyProcess> {
    const proc = new PtyProcess(nodeId, opts);
    
    // Add health checks
    const healthCheck = setInterval(async () => {
      if (!proc.isAlive()) {
        this.emit('health-check-failed', { nodeId });
        clearInterval(healthCheck);
      }
    }, 5000);
    
    proc.on('exit', () => clearInterval(healthCheck));
    this.processes.set(nodeId, proc);
    return proc;
  }
  
  async killAll(signal = 'SIGTERM', timeout = 5000) {
    // Graceful shutdown: SIGTERM → wait → SIGKILL
    const procs = Array.from(this.processes.values());
    
    for (const proc of procs) {
      try {
        proc.kill(signal);
      } catch (e) {
        // ignore
      }
    }
    
    return new Promise<void>((resolve) => {
      const deadline = setTimeout(() => {
        for (const proc of procs) {
          if (proc.isAlive()) proc.kill('SIGKILL');
        }
        resolve();
      }, timeout);
      
      const checkDone = setInterval(() => {
        if (procs.every(p => !p.isAlive())) {
          clearInterval(checkDone);
          clearTimeout(deadline);
          resolve();
        }
      }, 100);
    });
  }
}

// src/main/services/ptyProcess.ts
export class PtyProcess extends EventEmitter {
  private pty: IPty;
  private buffer = '';
  private lastActivity = Date.now();
  
  constructor(
    private nodeId: string,
    private opts: SpawnOpts
  ) {
    super();
    this.pty = spawn(opts.command, opts.args, {
      name: 'xterm-256color',
      cols: opts.cols,
      rows: opts.rows,
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env },
    });
    
    this.pty.on('data', (data) => {
      this.lastActivity = Date.now();
      this.buffer += data;
      this.emit('data', data);
    });
    
    this.pty.on('exit', (code) => {
      this.emit('exit', code);
    });
  }
  
  write(data: string) {
    this.lastActivity = Date.now();
    this.pty.write(data);
  }
  
  isAlive() {
    return !this.pty.killed;
  }
  
  getBuffer() {
    return this.buffer;
  }
  
  getIdleTime() {
    return Date.now() - this.lastActivity;
  }
}
```

**Benefit**: Easier to test, scale, add monitoring. No process leaks.

---

### 3.3 MESSAGE BROKER: Structured Routing & Resilience

**Problem**: Current broker uses simple consecutive counter; no retry, dead-letter, or complex routing strategies.

**Proposal**: Implement **message queue pattern** with pluggable strategies.

```typescript
// src/main/broker/messageQueue.ts
export interface Message {
  id: string;
  fromId: string;
  toId: string;
  text: string;
  createdAt: number;
  deliveryAttempts: number;
  lastError?: string;
}

export interface BrokerStrategy {
  shouldDeliver(msg: Message, brokerState: BrokerState): boolean;
  onDeliveryFail(msg: Message, error: Error, brokerState: BrokerState): 'retry' | 'dead-letter' | 'discard';
}

export class MessageQueue {
  private queue: Message[] = [];
  private deadLetter: Message[] = [];
  private inFlight = new Map<string, Message>();
  
  constructor(
    private strategy: BrokerStrategy,
    private state: BrokerState,
    private ptyBus: PtyBus
  ) {}
  
  enqueue(msg: Omit<Message, 'id' | 'createdAt' | 'deliveryAttempts'>) {
    const full: Message = {
      ...msg,
      id: uuid(),
      createdAt: Date.now(),
      deliveryAttempts: 0,
    };
    this.queue.push(full);
    this.tryDeliver();
  }
  
  private async tryDeliver() {
    while (this.queue.length > 0) {
      const msg = this.queue[0];
      
      if (!this.strategy.shouldDeliver(msg, this.state)) {
        break; // Broker paused, rate-limited, etc.
      }
      
      this.queue.shift();
      this.inFlight.set(msg.id, msg);
      
      try {
        await this.deliver(msg);
        this.inFlight.delete(msg.id);
      } catch (error) {
        const action = this.strategy.onDeliveryFail(
          msg,
          error as Error,
          this.state
        );
        
        if (action === 'retry' && msg.deliveryAttempts < 3) {
          msg.deliveryAttempts++;
          msg.lastError = (error as Error).message;
          this.queue.unshift(msg); // Re-queue at front
        } else if (action === 'dead-letter') {
          this.deadLetter.push(msg);
        }
        // 'discard' does nothing
      }
    }
  }
  
  private async deliver(msg: Message): Promise<void> {
    // Send message via enviar to target PTY
    const toPty = this.ptyBus.get(msg.toId);
    if (!toPty) throw new Error('Target PTY not found');
    
    // Wait for prompt
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error('Delivery timeout')),
        msg.createdAt + 10000 < Date.now() ? 2000 : 5000
      );
      
      toPty.write(msg.text);
      
      // TODO: add heuristic for prompt detection
      const unwatch = this.ptyBus.onData(msg.toId, () => {
        clearTimeout(timeout);
        unwatch();
        resolve();
      });
    });
  }
}
```

**Benefit**: Decouples message handling logic, testable strategies, recoverable from transient failures.

---

### 3.4 IPC STABILITY: Timeout & Error Boundaries

**Problem**: IPC calls assume instant response; no timeouts; unhandled rejections crash main.

**Proposal**: Add defensive wrappers:

```typescript
// src/main/ipc/ipcHandler.ts
export class IpcHandler {
  private timeouts = new Map<string, NodeJS.Timeout>();
  private pendingCalls = new Map<string, Promise<any>>();
  
  registerHandler<T, R>(
    channel: string,
    handler: (arg: T) => Promise<R>,
    timeoutMs = 30000
  ) {
    ipcMain.handle(channel, async (event, arg: T) => {
      const callId = uuid();
      let timer: NodeJS.Timeout | null = null;
      
      try {
        const promise = handler(arg);
        this.pendingCalls.set(callId, promise);
        
        timer = setTimeout(() => {
          const err = new Error(`IPC handler timeout: ${channel}`);
          this.pendingCalls.delete(callId);
          // Log & don't throw (let handler finish or timeout naturally)
          console.error(err);
        }, timeoutMs);
        
        const result = await promise;
        clearTimeout(timer);
        this.pendingCalls.delete(callId);
        return result;
      } catch (error) {
        clearTimeout(timer);
        this.pendingCalls.delete(callId);
        
        // Structured error response
        return {
          ok: false,
          error: (error as Error).message || 'Unknown error',
          code: (error as any).code || 'INTERNAL_ERROR',
        };
      }
    });
  }
  
  async killPending() {
    for (const [, promise] of this.pendingCalls) {
      // Can't truly cancel, but we can stop waiting
    }
    this.pendingCalls.clear();
  }
}
```

**Benefit**: Predictable failures, easier debugging, safer shutdowns.

---

### 3.5 OBSERVABILITY: Structured Logging & Metrics

**Problem**: Message log is ephemeral; no structured logging; no metrics for operator visibility.

**Proposal**: Add logging service + optional metrics export:

```typescript
// src/main/services/logger.ts
import winston from 'winston';

export class MaestroLogger {
  private logger: winston.Logger;
  
  constructor(dataDir: string) {
    this.logger = winston.createLogger({
      level: process.env.LOG_LEVEL || 'info',
      format: winston.format.combine(
        winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
        winston.format.errors({ stack: true }),
        winston.format.json()
      ),
      defaultMeta: { service: 'maestro' },
      transports: [
        new winston.transports.File({
          filename: path.join(dataDir, 'maestro.log'),
          maxsize: 10 * 1024 * 1024, // 10 MB
          maxFiles: 5,
        }),
      ],
    });
    
    if (process.env.NODE_ENV !== 'production') {
      this.logger.add(new winston.transports.Console({
        format: winston.format.simple(),
      }));
    }
  }
  
  info(msg: string, meta?: any) {
    this.logger.info(msg, meta);
  }
  
  error(msg: string, error?: Error, meta?: any) {
    this.logger.error(msg, { error: error?.message, stack: error?.stack, ...meta });
  }
  
  warn(msg: string, meta?: any) {
    this.logger.warn(msg, meta);
  }
  
  debug(msg: string, meta?: any) {
    this.logger.debug(msg, meta);
  }
}

// Usage
logger.info('Message delivered', {
  fromId: msg.fromId,
  toId: msg.toId,
  textLen: msg.text.length,
  deliveryTimeMs: Date.now() - msg.createdAt,
});
```

**Benefit**: Audit trail, debugging, operational insight.

---

### 3.6 DEPLOYMENT: Containerization & Config Management

**Problem**: No clear deployment story; manual setup; hard-coded paths.

**Proposal**: Add Docker support + environment-based config:

```dockerfile
# Dockerfile
FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

RUN npm run build

EXPOSE 3000

ENV NODE_ENV=production
ENV LOG_LEVEL=info
ENV DATA_DIR=/data

VOLUME ["/data"]

CMD ["npm", "start"]
```

```yaml
# docker-compose.yml
version: '3.8'
services:
  maestro:
    build: .
    ports:
      - "3000:3000"
    volumes:
      - maestro-data:/data
    environment:
      NODE_ENV: production
      LOG_LEVEL: info
      MAX_CONSECUTIVE: 6
    restart: unless-stopped

volumes:
  maestro-data:
```

```typescript
// src/main/config.ts
export const config = {
  dataDir: process.env.DATA_DIR || path.join(app.getPath('userData'), 'maestro'),
  logLevel: process.env.LOG_LEVEL || 'info',
  maxConsecutive: parseInt(process.env.MAX_CONSECUTIVE || '6'),
  ipcTimeout: parseInt(process.env.IPC_TIMEOUT || '30000'),
  environment: process.env.NODE_ENV || 'development',
};
```

**Benefit**: Easier distribution, cloud-ready, config management via env.

---

### 3.7 UI/UX: Enhanced Terminal Node Component

**Problem**: TerminalNode is large (409 lines); tight coupling of concerns; hard to test.

**Proposal**: Decompose into smaller, composable components:

```typescript
// src/renderer/components/TerminalNodeHeader.tsx
export interface TerminalNodeHeaderProps {
  label: string;
  agentName: string;
  running: boolean;
  onRename: (label: string) => void;
  onInstruct: () => void;
  onRestart: () => void;
  onClose: () => void;
}

export const TerminalNodeHeader: React.FC<TerminalNodeHeaderProps> = memo(({
  label,
  agentName,
  running,
  onRename,
  onInstruct,
  onRestart,
  onClose,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(label);
  
  return (
    <div className="terminal-header">
      {/* ... */}
    </div>
  );
});

// src/renderer/components/TerminalNodeFooter.tsx
export interface TerminalNodeFooterProps {
  cwd: string;
  peerLabels: string[];
  onChangeCwd: () => void;
}

export const TerminalNodeFooter: React.FC<TerminalNodeFooterProps> = memo(({
  cwd,
  peerLabels,
  onChangeCwd,
}) => (
  <div className="terminal-meta nodrag">
    {/* ... */}
  </div>
));

// src/renderer/TerminalNode.tsx (refactored)
export const TerminalNode = memo(function TerminalNode(props) {
  const { id, data, selected } = props;
  const [state, dispatch] = useReducer(terminalReducer, initialState);
  
  return (
    <div className={`terminal-node${selected ? ' selected' : ''}`}>
      <TerminalNodeHeader {...state.header} />
      <TerminalNodeFooter {...state.footer} />
      <TerminalNodeBody id={id} {...state.body} />
    </div>
  );
});
```

**Benefit**: Easier to test, reuse, maintain; smaller components.

---

## 4. Implementation Roadmap

### Phase 1: Foundation (Week 1–2)
- [ ] Add Zod schema for agent profiles
- [ ] Create AgentRegistry service
- [ ] Add structured logging (winston)
- [ ] Add IPC timeout wrappers
- **Impact**: Cleaner architecture, safer IPC, better visibility

### Phase 2: Resilience (Week 3–4)
- [ ] Extract PtyPool / PtyProcess services
- [ ] Implement MessageQueue with strategies
- [ ] Add graceful shutdown on app quit
- [ ] Add health checks for PTY processes
- **Impact**: No process leaks, recoverable failures, safer shutdowns

### Phase 3: Deployment (Week 5–6)
- [ ] Add Docker / docker-compose
- [ ] Environment-based config
- [ ] CI/CD pipeline (GitHub Actions / GitLab CI)
- **Impact**: Production-ready, easy distribution

### Phase 4: Polish (Week 7+)
- [ ] Component decomposition (UI)
- [ ] Plugin system (optional agents)
- [ ] Advanced broker strategies (custom routing, priorities)
- **Impact**: Extensible, maintainable, easier to contribute to

---

## 5. File Organization Proposal

```
maestro/
├── src/
│   ├── main/
│   │   ├── index.ts                   (entry point)
│   │   ├── config.ts                  (env-based config)
│   │   ├── preload.ts                 (IPC whitelist)
│   │   │
│   │   ├── services/
│   │   │   ├── agentRegistry.ts       (agent discovery + validation)
│   │   │   ├── ptyPool.ts             (process lifecycle)
│   │   │   ├── ptyProcess.ts          (single PTY wrapper)
│   │   │   ├── logger.ts              (structured logging)
│   │   │   └── storage.ts             (persistence)
│   │   │
│   │   ├── broker/
│   │   │   ├── messageQueue.ts        (queue + strategies)
│   │   │   ├── strategies.ts          (default strategies)
│   │   │   └── types.ts               (interfaces)
│   │   │
│   │   ├── ipc/
│   │   │   ├── ipcHandler.ts          (defensive wrappers)
│   │   │   └── handlers.ts            (all IPC handlers)
│   │   │
│   │   └── utils/
│   │       ├── errors.ts              (custom error types)
│   │       └── shutdown.ts            (graceful shutdown)
│   │
│   ├── renderer/
│   │   ├── App.tsx
│   │   ├── components/
│   │   │   ├── TerminalNode/
│   │   │   │   ├── Header.tsx
│   │   │   │   ├── Body.tsx
│   │   │   │   ├── Footer.tsx
│   │   │   │   └── TerminalNode.tsx
│   │   │   ├── Canvas.tsx
│   │   │   ├── Toolbar.tsx
│   │   │   └── MessageLog.tsx
│   │   │
│   │   └── hooks/
│   │       ├── usePtyData.ts
│   │       ├── useMessageLog.ts
│   │       └── useWorkspace.ts
│   │
│   └── shared/
│       ├── types.ts
│       ├── agentSchema.ts              (Zod schemas)
│       └── errors.ts
│
├── tests/
│   ├── unit/
│   │   ├── agentRegistry.test.ts
│   │   ├── messageQueue.test.ts
│   │   └── ptyPool.test.ts
│   └── integration/
│       └── ipc.test.ts
│
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

---

## 6. Testing Strategy

### Unit Tests (Jest)
```typescript
// tests/unit/messageQueue.test.ts
describe('MessageQueue', () => {
  it('should retry failed deliveries', async () => {
    const strategy = mockStrategy({ shouldDeliver: () => true });
    const queue = new MessageQueue(strategy, state, ptyBus);
    
    ptyBus.onWrite.mockRejectedValueOnce(new Error('Transient failure'));
    queue.enqueue({ fromId: 'a', toId: 'b', text: 'hi' });
    
    await sleep(100); // Let retry happen
    expect(ptyBus.onWrite).toHaveBeenCalledTimes(2);
  });
});
```

### Integration Tests (IPC + ptyManager)
```typescript
// tests/integration/ipc.test.ts
describe('IPC', () => {
  it('should timeout stalled handlers', async () => {
    const ipc = new IpcHandler();
    ipc.registerHandler('slow', async () => {
      await new Promise(() => {}); // Never resolves
    }, 100);
    
    const result = await ipcRenderer.invoke('slow', {});
    expect(result.ok).toBe(false);
    expect(result.error).toContain('timeout');
  });
});
```

---

## 7. Quick Wins (Immediate Actions)

1. **Add `enviro…` default to `launch.ts`**: If `MAESTRO_NODE` env not set, don't pass it.
2. **Fix TerminalNode focus loss**: Add `term.focus()` after paste operations.
3. **Validate agents.json at startup**: Schema parse agents.json before using.
4. **Add process signal handlers**: SIGTERM → graceful shutdown, kill all PTYs.
5. **Export message log to file**: Add "Export" button in log UI → JSON / CSV.

---

## 8. Known Limitations & Mitigations

| Issue | Current | Mitigation |
|-------|---------|-----------|
| No distributed broker | Single process | Add `--remote-broker` flag + socket.io |
| No agent authentication | Scripts run as user | Add ACL framework (phase 4) |
| No terminal resize persistence | Only in memory | Save dims in workspace state |
| enviar command is regex-fragile | Simple string split | Use shellwords parser |
| No dark mode toggle | Hardcoded theme | Add `prefers-color-scheme` media query |
| No agent metrics | Invisible to ops | Add Prometheus exporter (phase 4) |

---

## 9. References & Dependencies

- **Zod** (schema validation): `npm install zod`
- **Winston** (logging): `npm install winston`
- **Docker**: Follow https://docs.docker.com/get-started/
- **React Flow docs**: https://reactflow.dev/api-reference/
- **node-pty**: Already in use; ensure pinned version in package.json

---

## 10. Success Criteria

After implementing these improvements, the codebase should:

✓ **Robustness**: Zero process leaks, graceful shutdowns, timeout-safe IPC  
✓ **Testability**: >80% unit test coverage for core services  
✓ **Observability**: Structured logs at INFO+ levels, audit trail  
✓ **Extensibility**: New agent types via plugins, custom broker strategies  
✓ **Deployment**: Ship as Docker image, config via env  
✓ **Maintainability**: <300 lines per file, clear separation of concerns  

---

**Next Steps**: Review with team, prioritize phases, assign owners to Phase 1 items.
