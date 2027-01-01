import { webContents } from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export function isPortalUrl(url: string): boolean {
  if (url === 'about:blank') return true;
  try { return ['http:', 'https:'].includes(new URL(url).protocol); }
  catch { return false; }
}

// Serialized into the sandboxed guest's isolated world. Keep this function self-contained.
function domCommand(command: string, args: string[]) {
  const ref = args[0];
  const limit = 64 * 1024;
  if (command === 'snapshot') {
    for (const old of document.querySelectorAll('[data-maestro-ref]')) old.removeAttribute('data-maestro-ref');
    const items: { ref: string; tag: string; name: string }[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('a[href],button,input,select,textarea,[role=button],[role=link],[contenteditable=true],[tabindex]')) {
      if (!el.getClientRects().length || !el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const ref = '@e' + (items.length + 1);
      el.setAttribute('data-maestro-ref', ref);
      items.push({ ref, tag: el.tagName.toLowerCase(),
        name: (el.getAttribute('aria-label') || el.innerText || el.getAttribute('placeholder') || el.title || '').trim().slice(0, 120) });
      if (items.length >= 200) break;
    }
    return items;
  }
  if (command === 'scroll') {
    const [x, y] = args.length === 1 ? [0, Number(args[0])] : args.map(Number);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Informe o deslocamento em pixels.');
    window.scrollBy(x, y);
    return;
  }
  const el = ref && /^@e\d+$/.test(ref)
    ? document.querySelector<HTMLElement>('[data-maestro-ref="' + ref + '"]') : null;
  if (ref && !el) throw new Error('Referência inválida. Execute snapshot novamente.');
  if (command === 'text') return (el || document.body).innerText.slice(0, limit);
  if (command === 'html') return (el || document.documentElement).outerHTML.slice(0, limit);
  if (!el) throw new Error('Informe uma referência do snapshot.');
  el.focus();
  if (command === 'click') el.click();
  if (command === 'fill') {
    const value = args.slice(1).join(' ');
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) el.value = value;
    else if (el.isContentEditable) el.textContent = value;
    else throw new Error('Elemento não editável.');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

export class PortalController {
  private readonly ids = new Map<string, number>();

  register(nodeId: string, webContentsId: number) {
    const guest = webContents.fromId(webContentsId);
    if (guest?.getType() !== 'webview') throw new Error('Webview inválido.');
    for (const [other, id] of this.ids) {
      if (id === webContentsId && other !== nodeId) throw new Error('Webview já registrado.');
    }
    this.ids.set(nodeId, webContentsId);
  }

  unregister(nodeId: string) { this.ids.delete(nodeId); }
  unregisterAll() { this.ids.clear(); }

  async execute(nodeId: string, command: string, args: string[]) {
    try {
      const id = this.ids.get(nodeId);
      const guest = id === undefined ? undefined : webContents.fromId(id);
      if (!guest || guest.isDestroyed()) throw new Error('Portal não registrado.');
      const dom = (action: string, values: string[]) => guest.executeJavaScriptInIsolatedWorld(1001, [{
        code: '(' + domCommand.toString() + ')(' + JSON.stringify(action) + ',' + JSON.stringify(values) + ')',
      }]);
      let data: unknown;
      switch (command) {
        case 'info':
          data = { url: guest.getURL(), title: guest.getTitle(), canGoBack: guest.navigationHistory.canGoBack(),
            canGoForward: guest.navigationHistory.canGoForward() };
          break;
        case 'navigate':
          if (!args[0] || !isPortalUrl(args[0]) || args[0] === 'about:blank') throw new Error('Use uma URL HTTP ou HTTPS.');
          await guest.loadURL(args[0]);
          break;
        case 'back': if (guest.navigationHistory.canGoBack()) guest.navigationHistory.goBack(); break;
        case 'forward': if (guest.navigationHistory.canGoForward()) guest.navigationHistory.goForward(); break;
        case 'reload': guest.reload(); break;
        case 'snapshot': case 'click': case 'fill': case 'scroll': case 'text': case 'html':
          data = await dom(command, args);
          break;
        case 'type':
        case 'key': {
          const values = [...args];
          if (values[0]?.startsWith('@')) await dom('focus', [values.shift()!]);
          const value = values.join(' ');
          if (!value) throw new Error('Informe texto ou tecla.');
          if (command === 'type') await guest.insertText(value);
          else {
            guest.sendInputEvent({ type: 'keyDown', keyCode: value });
            guest.sendInputEvent({ type: 'keyUp', keyCode: value });
          }
          break;
        }
        case 'eval':
          data = await guest.executeJavaScriptInIsolatedWorld(1001, [{ code: args.join(' ') }]);
          // Keep the reply serializable by the line-based JSON protocol.
          if (data !== undefined) data = JSON.parse(JSON.stringify(data));
          break;
        case 'screenshot': {
          const file = path.join(os.tmpdir(), 'maestro-portal-' + randomUUID() + '.png');
          await fs.writeFile(file, (await guest.capturePage()).toPNG(), { flag: 'wx', mode: 0o600 });
          data = file;
          break;
        }
        default: throw new Error('Comando de portal desconhecido.');
      }
      return { ok: true, data };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
