# Maestro Local: Code Review & Optimization Report

**Date:** 2026-12-29  
**Focus Areas:** Code quality, TypeScript type safety, build process, Electron-specific optimizations

---

## Executive Summary

The Maestro app demonstrates solid architecture with good separation of concerns (main/renderer/shared), proper Electron security patterns (context isolation, preload validation), and functional TypeScript types. However, there are opportunities for improvement in error handling rigor, build optimization, type safety edge cases, and maintainability. No critical issues found, but several medium-impact improvements recommended.

---

## 1. TypeScript Type Safety

### ✅ Strengths
- Comprehensive shared types (`MaestroAPI`, `BrokerStatus`, `MessageLogEntry`) properly exported
- Strict mode enabled in tsconfig (`"strict": true`)
- Good separation of concerns with `/shared/types.ts`
- Preload type-safe bridging via `contextBridge.exposeInMainWorld`

### ⚠️ Issues & Recommendations

#### Issue 1.1: Loose Typing in Storage Layer
**File:** `src/main/storage.ts`, lines 97–113  
**Problem:** Heavy use of `any` type in validation logic reduces type safety benefits.

```typescript
// Current (loosely typed):
.map((n: any) => {
  const item: any = { ... };
  if (typeof n.commandOverride === 'string' && n.commandOverride.trim()) {
    item.commandOverride = n.commandOverride;
  }
  return item;
})
```

**Recommendation:** Create a stricter validation type and function.
```typescript
// Add to src/shared/types.ts
export interface RawNode {
  id?: unknown;
  label?: unknown;
  agentName?: unknown;
  cwd?: unknown;
  x?: unknown;
  y?: unknown;
  width?: unknown;
  height?: unknown;
  commandOverride?: unknown;
}

// In storage.ts
function validateNode(n: RawNode, defaultCwd: string): PersistedNode | null {
  if (!n || typeof n.id !== 'string') return null;
  
  return {
    id: n.id,
    label: String(n.label || n.agentName || 'Terminal'),
    agentName: String(n.agentName || 'Shell'),
    cwd: (typeof n.cwd === 'string' && n.cwd.trim()) ? n.cwd : defaultCwd,
    x: Number.isFinite(n.x as any) ? (n.x as number) : 60,
    // ...
  };
}
```

#### Issue 1.2: Union Type in Agent Selection
**File:** `src/main/main.ts`, line 46  
**Problem:** Fallback agent creation lacks type consistency.

```typescript
// Returns union of AgentProfile | object—inconsistent with declared return
function findProfile(agentName: string): AgentProfile {
  const found = cachedAgents.find(a => a.name === agentName);
  if (found) return found;
  return { name: agentName || 'Shell', command: '', pasteMode: 'plain', enterDelayMs: 60 };
  // ✓ Actually correct, but implicit
}
```

**Recommendation:** Be explicit and ensure defaults always satisfy the type:
```typescript
function findProfile(agentName: string): AgentProfile {
  const found = cachedAgents.find(a => a.name === agentName);
  if (found) return found;
  
  const fallback: AgentProfile = {
    name: agentName || 'Shell',
    command: '',
    pasteMode: 'plain',
    enterDelayMs: 60,
  };
  return fallback;
}
```

#### Issue 1.3: Event Listener Type Safety
**File:** `src/main/preload.ts`, lines 32–51  
**Problem:** Event listener callbacks use `unknown` for first parameter but don't validate.

```typescript
const listener = (_e: unknown, ev: PtyDataEvent) => cb(ev);
ipcRenderer.on('pty:data', listener);
```

**Recommendation:** Add a type-safe wrapper or at least document the implicit contract:
```typescript
type IpcListener<T> = (_event: Electron.IpcRendererEvent, data: T) => void;

onPtyData: cb => {
  const listener: IpcListener<PtyDataEvent> = (_e, ev) => cb(ev);
  ipcRenderer.on('pty:data', listener);
  return () => ipcRenderer.removeListener('pty:data', listener);
}
```

---

## 2. Build Process & Optimization

### ✅ Strengths
- Separates main (CJS/Node) and renderer (IIFE/browser) builds correctly
- esbuild for fast bundling
- Proper external declarations (`electron`, `node-pty`)
- CSS/font loaders configured
- Source maps enabled

### ⚠️ Issues & Recommendations

#### Issue 2.1: No Production Minification
**File:** `build.mjs`  
**Problem:** Neither main nor renderer builds enable minification, increasing bundle size.

```javascript
// Current:
await esbuild.build({
  entryPoints: ['src/main/main.ts', 'src/main/preload.ts'],
  outdir: 'dist/main',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: true,
  external: ['electron', 'node-pty'],
  // ❌ No minify flag
});
```

**Impact:** Larger bundle → slower app startup, larger packaged app  
**Recommendation:** Add conditional minification for production:

```javascript
const isDev = process.env.NODE_ENV !== 'production';

await esbuild.build({
  entryPoints: [...],
  outdir: 'dist/main',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: isDev, // Only in dev
  minify: !isDev,   // Only in production
  external: ['electron', 'node-pty'],
});
```

**Usage:** `NODE_ENV=production npm run build`

#### Issue 2.2: No Tree-Shaking Directive
**File:** `package.json`  
**Problem:** Missing `"sideEffects": false` prevents optimal tree-shaking.

**Recommendation:** Add to `package.json`:
```json
{
  "sideEffects": false,
  "exports": {
    ".": {
      "import": "./dist/main/main.js",
      "require": "./dist/main/main.js"
    }
  }
}
```

#### Issue 2.3: Build Error Handling
**File:** `build.mjs`, lines 63–65  
**Problem:** Error is logged but no details provided.

```javascript
build().catch(err => {
  console.error(err);
  process.exit(1);
});
```

**Recommendation:** Provide context-aware error messages:
```javascript
build().catch(err => {
  console.error('❌ Build failed:', {
    message: err?.message || String(err),
    location: err?.location || 'unknown',
    notes: err?.notes || [],
  });
  process.exit(1);
});
```

#### Issue 2.4: No Validation of Build Output
**File:** `build.mjs`  
**Problem:** No verification that output files were created or contain expected content.

**Recommendation:** Add post-build validation:
```javascript
async function verifyBuild() {
  const main = path.join(outDir, 'main/main.js');
  const renderer = path.join(outDir, 'renderer/renderer.js');
  const html = path.join(outDir, 'renderer/index.html');

  for (const file of [main, renderer, html]) {
    if (!fs.existsSync(file)) {
      throw new Error(`Build verification failed: ${file} not found`);
    }
  }
  console.log('✅ Build verified');
}

build().then(verifyBuild).catch(err => {
  // ...
});
```

---

## 3. Electron-Specific Optimizations

### ✅ Strengths
- Context isolation enabled (`contextIsolation: true`)
- No node integration (`nodeIntegration: false`)
- Preload script properly sandboxed
- Resource path resolution handles both dev and packaged modes
- Binary unpacking for `node-pty` configured in `electron-builder`
- File permissions (chmod) correctly set for executables

### ⚠️ Issues & Recommendations

#### Issue 3.1: Resource Path Resolution Edge Case
**File:** `src/main/main.ts`, lines 23–28  
**Problem:** Assumes `__dirname` relative structure; could fail if build layout changes.

```typescript
function resolveResourcePath(relPath: string): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, relPath);
  }
  return path.join(__dirname, '..', '..', relPath); // ❌ Hardcoded depth
}
```

**Recommendation:** Use a more robust approach:
```typescript
function resolveResourcePath(relPath: string): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, relPath);
  }
  // In dev, relative to src/main: __dirname -> dist/main
  // So we go up: dist/main -> dist -> . (project root)
  const projectRoot = path.resolve(__dirname, '..', '..');
  return path.join(projectRoot, relPath);
}

// Add validation:
function ensureResourceExists(relPath: string): string {
  const resolved = resolveResourcePath(relPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Resource not found: ${relPath} (resolved: ${resolved})`);
  }
  return resolved;
}
```

#### Issue 3.2: Window Creation Without Error Handling
**File:** `src/main/main.ts`, lines 77–81  
**Problem:** `loadFile()` can fail silently; no error handler.

```typescript
const htmlPath = path.join(__dirname, '..', 'renderer', 'index.html');
win.loadFile(htmlPath); // ❌ No error handling
win.on('closed', () => {
  win = null;
});
```

**Recommendation:** Add error handler and dev tools in development:
```typescript
createWindow(): void {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 800,
    minHeight: 540,
    backgroundColor: '#0f1116',
    autoHideMenuBar: true,
    title: 'Maestro local',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const htmlPath = path.join(__dirname, '..', 'renderer', 'index.html');
  win.loadFile(htmlPath).catch(err => {
    console.error('Failed to load renderer:', err);
    app.quit();
  });

  if (!app.isPackaged) {
    win.webContents.openDevTools();
  }

  win.on('closed', () => {
    win = null;
  });
}
```

#### Issue 3.3: IPC Handler Error Boundaries
**File:** `src/main/main.ts`, lines 155–167  
**Problem:** No try-catch around async handlers; renderer may hang on error.

```typescript
ipcMain.handle('pty:spawn', (_e, opts) => {
  const profile = findProfile(opts.agentName);
  return ptyManager.spawnOrAttach({
    // ... if any step throws, promise rejects with no context
  });
});
```

**Recommendation:** Wrap handlers with error boundaries:
```typescript
function safeHandle<T, R>(
  handler: (e: Electron.IpcMainInvokeEvent, arg: T) => Promise<R>
) {
  return async (e: Electron.IpcMainInvokeEvent, arg: T) => {
    try {
      return await handler(e, arg);
    } catch (err: any) {
      console.error('IPC handler error:', {
        channel: e.channel,
        error: err?.message || String(err),
      });
      return { ok: false, error: err?.message || 'Internal error' };
    }
  };
}

ipcMain.handle('pty:spawn', safeHandle(async (_e, opts) => {
  const profile = findProfile(opts.agentName);
  return ptyManager.spawnOrAttach({ ... });
}));
```

#### Issue 3.4: Memory Leak in PTY Sessions
**File:** `src/main/ptyManager.ts`, lines 200–216  
**Problem:** Session listeners (`onData`, `onExit`) maintain references; cleanup on kill doesn't remove listeners.

```typescript
proc.onData(data => {
  // ✓ Has guard: if (this.sessions.get(opts.nodeId) !== session) return;
  // But listeners are never explicitly removed
});

proc.onExit(({ exitCode }) => {
  // Same issue
});
```

**Recommendation:** Add explicit listener cleanup:
```typescript
private registerSessionListeners(
  nodeId: string,
  session: PtySession
): () => void {
  const unsubscribeData = session.process.onData(data => {
    if (this.sessions.get(nodeId) !== session) return;
    // ...
  });

  const unsubscribeExit = session.process.onExit(({ exitCode }) => {
    if (this.sessions.get(nodeId) !== session) return;
    // ...
  });

  return () => {
    unsubscribeData?.();
    unsubscribeExit?.();
  };
}

spawnFresh(opts: SpawnOptions): { ok: boolean; error?: string } {
  // ...
  const session: PtySession = { ... };
  const unsubscribe = this.registerSessionListeners(opts.nodeId, session);
  session.unsubscribe = unsubscribe; // Store for cleanup
  // ...
}

kill(nodeId: string): void {
  const session = this.sessions.get(nodeId);
  if (!session) return;
  this.sessions.delete(nodeId);
  this.removeShimDir(session.shimDir);
  session.unsubscribe?.(); // ✓ Cleanup
  // ...
}
```

---

## 4. Error Handling & Logging

### ⚠️ Issues & Recommendations

#### Issue 4.1: Silent Failures ("// ignore" Comments)
**Files:** Multiple  
**Problem:** Blanket catch blocks hide real errors, making debugging difficult.

```typescript
// src/main/ptyManager.ts, line 55
try {
  fs.chmodSync(path.join(__dirname, 'bin/enviar'), 0o755);
} catch {
  // ignore
}

// src/main/ipcBroker.ts, lines 94–99
if (process.platform !== 'win32' && fs.existsSync(this.ipcPath)) {
  try {
    fs.unlinkSync(this.ipcPath);
  } catch {
    // ignore
  }
}
```

**Recommendation:** Distinguish between expected and unexpected errors:
```typescript
// Expected: file doesn't exist yet
try {
  fs.chmodSync(linuxWrapper, 0o755);
} catch (err: any) {
  // Only ignore ENOENT (file not found) or permission errors in specific contexts
  if (err?.code === 'ENOENT') return;
  console.warn('Warning: could not set executable permission on enviar:', err.message);
}

// Unexpected: socket cleanup failure
try {
  fs.unlinkSync(this.ipcPath);
} catch (err: any) {
  if (err?.code === 'ENOENT') return; // Expected if socket already gone
  console.error('Warning: failed to clean up IPC socket:', this.ipcPath, err.message);
}
```

#### Issue 4.2: No Structured Logging
**File:** All  
**Problem:** Mix of `console.log`, `console.error`, no log levels or context.

**Recommendation:** Implement a simple logger:
```typescript
// src/shared/logger.ts
export interface Logger {
  debug(msg: string, data?: any): void;
  info(msg: string, data?: any): void;
  warn(msg: string, data?: any): void;
  error(msg: string, data?: any): void;
}

const isDev = !process.env.MAESTRO_PRODUCTION;

export const logger: Logger = {
  debug: (msg, data) => {
    if (isDev) console.log(`[DEBUG] ${msg}`, data || '');
  },
  info: (msg, data) => console.log(`[INFO] ${msg}`, data || ''),
  warn: (msg, data) => console.warn(`[WARN] ${msg}`, data || ''),
  error: (msg, data) => console.error(`[ERROR] ${msg}`, data || ''),
};

export default logger;
```

Usage:
```typescript
import { logger } from '../shared/logger';

try {
  fs.chmodSync(wrapper, 0o755);
} catch (err: any) {
  logger.warn('Could not set execute permission on wrapper', {
    path: wrapper,
    error: err?.message,
  });
}
```

#### Issue 4.3: Async Error Handling in Broker
**File:** `src/main/ipcBroker.ts`, lines 140–150  
**Problem:** Promise rejections in socket.on('data') handler not caught.

```typescript
socket.on('data', chunk => {
  // ...
  this.handleLine(line)
    .then(res => {
      if (!socket.destroyed) socket.write(JSON.stringify(res) + '\n');
    })
    .catch(err => {
      // ❌ Generic catch; no context about which line failed
      if (!socket.destroyed) {
        socket.write(
          JSON.stringify({ ok: false, error: err?.message || 'Erro interno' }) + '\n'
        );
      }
    });
});
```

**Recommendation:** Add more context:
```typescript
socket.on('data', chunk => {
  // ...
  this.handleLine(line)
    .then(res => {
      if (!socket.destroyed) socket.write(JSON.stringify(res) + '\n');
    })
    .catch(err => {
      logger.error('IPC handler failed', {
        line: line.substring(0, 100), // Log first 100 chars for debugging
        error: err?.message || String(err),
      });
      if (!socket.destroyed) {
        socket.write(
          JSON.stringify({ ok: false, error: 'Internal error processing request' }) + '\n'
        );
      }
    });
});
```

---

## 5. Code Quality & Maintainability

### ⚠️ Issues & Recommendations

#### Issue 5.1: Magic Numbers Throughout Codebase
**Files:** Multiple

```typescript
// src/main/ptyManager.ts, line 10
const MAX_BUFFER_CHARS = 65536;

// src/main/ipcBroker.ts, lines 31–33
const MAX_LOG_ENTRIES = 200;
const DEFAULT_MAX_REQUEST_BYTES = 128 * 1024;
const DEFAULT_SOCKET_TIMEOUT_MS = 15000;

// agents.json
"enterDelayMs": 60, 220, 250
```

**Recommendation:** Create a centralized config file:
```typescript
// src/shared/config.ts
export const CONFIG = {
  pty: {
    maxBufferChars: 65536,
    defaultCols: 80,
    defaultRows: 24,
    minCols: 20,
    minRows: 5,
  },
  broker: {
    maxLogEntries: 200,
    maxRequestBytes: 128 * 1024,
    socketTimeoutMs: 15000,
    defaultMaxConsecutiveMessages: 6,
  },
  storage: {
    defaultNodeWidth: 540,
    defaultNodeHeight: 360,
    minNodeWidth: 280,
    minNodeHeight: 200,
  },
  agents: {
    defaultEnterDelayMs: {
      shell: 60,
      claude: 220,
      codex: 220,
      opencode: 250,
      agy: 250,
      freebuff: 250,
    },
  },
} as const;
```

#### Issue 5.2: Long Methods Without Documentation
**File:** `src/main/ipcBroker.ts`, lines 328–457 (`handleLine` method)  
**Problem:** 130-line method handles list, auth, resolution, rate limiting, delivery—no comments explaining flow.

**Recommendation:** Break into smaller, documented functions:
```typescript
private async handleLine(line: string): Promise<Record<string, unknown>> {
  let req: any;
  try {
    req = JSON.parse(line);
  } catch {
    return { ok: false, error: 'JSON invalido.' };
  }

  // 1. Authenticate
  const authResult = this.authenticate(req);
  if (!authResult.ok) return authResult;
  const sender = authResult.sender!;

  // 2. Dispatch by action
  if (req.action === 'list') {
    return this.handleListPeers(sender);
  }
  if (req.action !== 'send') {
    return { ok: false, error: `Acao desconhecida: ${String(req.action)}` };
  }

  // 3. Send message (rate-limited)
  return this.handleSendMessage(sender, req);
}

private authenticate(req: any): { ok: boolean; sender?: PersistedNode; error?: string } {
  const fromId = typeof req?.fromId === 'string' ? req.fromId : '';
  const providedToken = typeof req?.token === 'string' ? req.token : '';
  
  if (!this.isValidToken(providedToken, fromId)) {
    return { ok: false, error: 'Token de autenticacao invalido.' };
  }

  const sender = this.nodes.get(fromId);
  if (!sender) {
    return { ok: false, error: 'Terminal remetente nao encontrado no canvas.' };
  }

  return { ok: true, sender };
}

private handleListPeers(sender: PersistedNode): Record<string, unknown> {
  const peers = this.getConnectedPeers(sender.id).map(p => ({
    id: p.id,
    label: p.label,
    agentName: p.agentName,
  }));
  return { ok: true, peers, paused: this.paused };
}

private async handleSendMessage(
  sender: PersistedNode,
  req: any
): Promise<Record<string, unknown>> {
  // ... (remaining logic)
}
```

#### Issue 5.3: Insufficient Input Validation
**File:** `src/main/launch.ts`, lines 24–34  
**Problem:** `isExecutableFile()` doesn't validate symlinks or special files thoroughly.

```typescript
function isExecutableFile(candidate: string, platform: NodeJS.Platform): boolean {
  try {
    const stat = fs.statSync(candidate); // ❌ Follows symlinks
    if (!stat.isFile()) return false;
    if (platform === 'win32') return true;
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
```

**Recommendation:** Validate more strictly:
```typescript
function isExecutableFile(candidate: string, platform: NodeJS.Platform): boolean {
  try {
    const stat = fs.lstatSync(candidate); // Use lstat to detect symlinks
    
    // Reject if it's a symlink (potential security issue)
    if (stat.isSymbolicLink()) {
      return false;
    }
    
    if (!stat.isFile()) {
      return false;
    }
    
    if (platform === 'win32') {
      // On Windows, any file with .exe, .bat, .cmd is considered executable
      return true;
    }
    
    // On Unix, check actual execute permission
    fs.accessSync(candidate, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
```

---

## 6. Security Considerations

### ✅ Strengths
- Context isolation + preload validation prevents main process access from renderer
- HMAC token auth for IPC messages
- Timing-safe token comparison (`crypto.timingSafeEqual`)
- Unix socket permissions (0o600)
- Input size limit (128 KB) on IPC messages

### ⚠️ Issues & Recommendations

#### Issue 6.1: Potential Command Injection in Shell Wrapper
**File:** `src/main/ptyManager.ts`, lines 86–102  
**Problem:** While generally safe, escaping functions could be more robust.

```typescript
function escapeCmdPath(p: string): string {
  return p.replace(/%/g, '%%');
}
```

**Recommendation:** Use established patterns:
```typescript
import { escapeCmd, escapeArg } from 'npm-package-or-util';

// Or implement more thoroughly:
function escapeCmd(cmd: string): string {
  // Escape % and special chars for cmd.exe
  return cmd.replace(/[%&|<>^()]/g, '^$&');
}
```

#### Issue 6.2: No Rate Limiting on IPC Connections
**File:** `src/main/ipcBroker.ts`  
**Problem:** Any client can spam connections; no per-connection rate limiting.

**Recommendation:** Add connection rate limiting:
```typescript
private connectionRateLimiter = new Map<string, number[]>();

private checkConnectionRate(socketAddr: string): boolean {
  const now = Date.now();
  const times = this.connectionRateLimiter.get(socketAddr) || [];
  const recentAttempts = times.filter(t => now - t < 60000); // Last 60s
  
  if (recentAttempts.length > 100) { // Max 100 connections per minute
    return false;
  }
  
  this.connectionRateLimiter.set(socketAddr, [...recentAttempts, now]);
  return true;
}
```

#### Issue 6.3: No Validation of `cwd` Path
**File:** `src/main/ptyManager.ts`, line 167  
**Problem:** `cwd` is used directly without validation; could traverse to restricted dirs.

```typescript
const cwd = fs.existsSync(opts.cwd) ? opts.cwd : os.homedir();
```

**Recommendation:** Validate the path is not outside allowed boundaries:
```typescript
function isPathAllowed(cwd: string): boolean {
  const resolved = path.resolve(cwd);
  const home = os.homedir();
  
  // Allow any path under home directory
  if (resolved.startsWith(home)) return true;
  
  // Allow system-level common dirs
  const allowed = ['/tmp', '/var/tmp', process.cwd()];
  return allowed.some(dir => resolved.startsWith(dir));
}

const cwd = isPathAllowed(opts.cwd) && fs.existsSync(opts.cwd) ? opts.cwd : os.homedir();
```

---

## 7. Test Coverage & Quality Assurance

### ✅ Current State
- Basic test files exist: `ipcBroker.test.ts`, `launch.test.ts`, `storage.test.ts`, `ptyLive.test.ts`
- Test runner in place (`test/run.mjs`)

### ⚠️ Gaps

#### Issue 7.1: No Test Framework Configuration
**Problem:** No `jest.config.js` or similar; unclear what framework is used.

**Recommendation:** Add proper test setup:
```bash
npm install --save-dev vitest ts-node @vitest/ui
```

```typescript
// vitest.config.ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
```

#### Issue 7.2: Missing Test Cases
**Problem:** No tests for critical paths: error handling, socket cleanup, token validation edge cases.

**Recommendation:** Add tests for:
1. `IpcBroker` token generation and validation
2. `PtyManager` resource cleanup on errors
3. `Storage` JSON corruption handling
4. Circular connection detection (if `edges` could cause loops)

```typescript
// test/ipcBroker.test.ts
describe('IpcBroker', () => {
  describe('Token validation', () => {
    it('should reject mismatched tokens', () => {
      const broker = new IpcBroker(callbacks);
      const nodeId = 'test-node';
      const validToken = broker.getTokenForNode(nodeId);
      const invalidToken = 'wrong-token';
      
      expect(broker['isValidToken'](invalidToken, nodeId)).toBe(false);
    });

    it('should use timing-safe comparison', () => {
      // Ensure timingSafeMatch doesn't leak timing info
    });
  });

  describe('Message routing', () => {
    it('should queue messages per target', async () => {
      // Ensure sequential delivery to same target
    });

    it('should respect consecutive message limit', async () => {
      // Test rate limiting
    });
  });
});
```

---

## 8. Build Configuration & Packaging

### ✅ Strengths
- `electron-builder` properly configured
- Binary unpacking for `node-pty` correct
- NSIS installer for Windows
- AppImage for Linux

### ⚠️ Issues

#### Issue 8.1: Incomplete `extraResources` for All Platforms
**File:** `package.json`, lines 55–63  
**Problem:** `bin/` and `agents.json` copied to resources, but no verification they exist.

**Recommendation:** Validate in build script:
```javascript
// build.mjs
async function verifyResources() {
  const requiredFiles = [
    'bin/enviar.js',
    'bin/enviar',
    'agents.json',
  ];

  for (const file of requiredFiles) {
    if (!fs.existsSync(file)) {
      throw new Error(`Missing required resource: ${file}`);
    }
  }
  console.log('✅ Resources verified');
}

build().then(verifyResources).catch(err => { ... });
```

#### Issue 8.2: No Code Signing (macOS Not Supported Yet)
**Note:** Plan mentions "not for first version," but when added:

**Recommendation for future:**
```json
{
  "build": {
    "mac": {
      "target": ["dmg"],
      "certificateFile": "path/to/cert.p12",
      "certificatePassword": "$CSC_KEY_PASSWORD",
      "signingIdentity": "Developer ID Application: Your Name"
    }
  }
}
```

---

## 9. Priority Action Items

### 🔴 High Priority
1. **Add structured logging** (Issue 4.2) — Essential for debugging production issues
2. **Fix IPC error boundaries** (Issue 3.3) — Prevents renderer hangs
3. **Enable build minification** (Issue 2.1) — Significant size/perf win
4. **Add validation of `cwd` paths** (Issue 6.3) — Security risk

### 🟡 Medium Priority
1. **Improve type safety in storage** (Issue 1.1) — Prevents subtle data bugs
2. **Add resource path validation** (Issue 3.1) — Prevents hard-to-debug failures
3. **Implement logger module** (Issue 4.2) — Improves observability
4. **Break up long methods** (Issue 5.2) — Maintainability

### 🟢 Low Priority
1. **Add post-build validation** (Issue 2.4) — Nice-to-have for CI/CD
2. **Reject symlinks in executable check** (Issue 5.3) — Defense in depth
3. **Expand test suite** (Issue 7.2) — Long-term quality

---

## 10. Recommended Changes: Implementation Plan

### Phase 1 (Next sprint): Critical fixes
1. Add logger module + use in top-level error handlers
2. Wrap IPC handlers with error boundaries
3. Enable production minification
4. Validate `cwd` paths

### Phase 2 (Following sprint): Maintainability
1. Create `config.ts` with constants
2. Refactor `handleLine()` into smaller functions
3. Add type validation functions to storage
4. Add pre-build resource verification

### Phase 3: Quality & Testing
1. Set up vitest + add core test cases
2. Document error codes and recovery strategies
3. Add CI/CD linting (ESLint + TypeScript strict checks)

---

## 11. Files for Immediate Review

Prioritize code review of:
1. `src/main/ipcBroker.ts` — Complex routing + security-sensitive
2. `src/main/ptyManager.ts` — Resource management + process handling
3. `src/main/storage.ts` — Type safety in persistence layer
4. `build.mjs` — Build correctness

---

## Conclusion

The Maestro app has a **solid foundation** with good architectural separation, proper Electron security patterns, and functional TypeScript configuration. The main opportunities lie in:

1. **Error handling rigor** — Moving from silent failures to structured logging
2. **Build optimization** — Adding minification and validation
3. **Type safety edge cases** — Stricter validation in dynamic JSON parsing
4. **Maintainability** — Breaking up large methods and centralizing config

**Estimated effort to implement all recommendations: 3–4 days for a focused team.**

No critical bugs identified, but implementing the high-priority items will significantly improve reliability, debuggability, and maintainability.
