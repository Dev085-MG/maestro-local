// Run after building: electron test/themes.e2e.cjs
const assert = require('node:assert/strict');
const path = require('node:path');
const { app, BrowserWindow, ipcMain } = require('electron');

async function run() {
  const broker = { paused: false, consecutiveCount: 0, maxConsecutiveMessages: 6 };
  const node = { id: 'theme-test', label: 'Shell', agentName: 'Shell', cwd: '.', x: 0, y: 0, width: 540, height: 360 };
  let spawns = 0;
  ipcMain.handle('workspace:load', () => ({
    version: 1, nodes: [node], edges: [], viewport: { x: 0, y: 0, zoom: 1 }, broker,
  }));
  ipcMain.handle('workspace:catalog', () => ({
    activeId: 'main', spaces: [{ id: 'default', name: 'Padrao' }],
    workspaces: [{ id: 'main', name: 'Principal', dir: process.cwd(), spaceId: 'default', createdAt: 1, lastModified: 1 }],
  }));
  ipcMain.handle('limits:snapshot', () => ({ broker, perNodeMessages: [], quotas: [], collectedAt: Date.now() }));
  ipcMain.handle('portal:register', () => {});
  ipcMain.handle('portal:unregister', () => {});
  ipcMain.handle('broker:status', () => broker);
  for (const channel of ['agents:list', 'workspace:list', 'broker:getLog']) ipcMain.handle(channel, () => []);
  for (const channel of ['workspace:save', 'broker:syncGraph']) ipcMain.handle(channel, () => {});
  ipcMain.handle('pty:spawn', () => { spawns++; return { ok: true, buffer: 'theme test' }; });

  const win = new BrowserWindow({ show: false, webPreferences: {
    partition: 'theme-test', backgroundThrottling: false,
    preload: path.resolve(__dirname, '../dist/main/preload.js'),
  } });
  const page = path.resolve(__dirname, '../dist/renderer/index.html');
  const evaluate = script => win.webContents.executeJavaScript(script);
  const waitFor = async script => {
    const deadline = Date.now() + 5000;
    while (!await evaluate('Boolean(' + script + ')')) {
      assert.ok(Date.now() < deadline, 'Timed out waiting for ' + script);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  try {
    await win.loadFile(page);
    await waitFor("document.querySelector('.terminal-body .xterm') && document.querySelector('select[aria-label=Tema]')");
    await evaluate("window.originalTerminal = document.querySelector('.terminal-body .xterm'); true");
    const initialSpawns = spawns;
    assert.ok(initialSpawns > 0);
    const ids = await evaluate("Array.from(document.querySelector('select[aria-label=Tema]').options, o => o.value)");
    assert.equal(new Set(ids).size, 10);
    for (const id of ids) {
      await evaluate(`{
        const select = document.querySelector('select[aria-label=Tema]');
        select.value = ${JSON.stringify(id)};
        select.dispatchEvent(new Event('change', { bubbles: true }));
      }`);
      await waitFor(`document.documentElement.dataset.theme === ${JSON.stringify(id)}`);
      assert.ok(await evaluate("window.originalTerminal === document.querySelector('.terminal-body .xterm')"));
    }
    assert.equal(spawns, initialSpawns);
    await evaluate("document.querySelector('button[title^=Preferências]').click()");
    await waitFor("document.querySelector('#color-terminalBg')");
    await evaluate(`{
      const input = document.querySelector('#color-terminalBg');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '#123456');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }`);
    await waitFor("document.documentElement.style.getPropertyValue('--terminal-bg') === '#123456'");
    await waitFor("Array.from(window.originalTerminal.querySelectorAll('*')).some(el => getComputedStyle(el).backgroundColor === 'rgb(18, 52, 86)')");
    await evaluate("document.querySelector('button[title=Nord]').click()");
    await waitFor("document.querySelector('select[aria-label=Tema]').value === 'nord'");
    assert.equal(spawns, initialSpawns);
    await win.loadFile(page);
    await waitFor("document.documentElement.dataset.theme === 'nord'");
    assert.equal(await evaluate("JSON.parse(localStorage.getItem('maestro-custom-colors')).terminalBg"), '#123456');
    await evaluate("localStorage.setItem('maestro-theme', 'unknown-theme')");
    await win.loadFile(page);
    await waitFor("document.documentElement.dataset.theme === 'dark'");
  } finally {
    win.destroy();
  }
}

app.whenReady().then(run).then(() => {
  console.log('[ok] themes.e2e');
  app.exit(0);
}, err => { console.error(err); app.exit(1); });
