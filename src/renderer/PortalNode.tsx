import React, { memo, useEffect, useRef, useState } from 'react';
import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
import type { PortalData } from '../shared/types';

export interface PortalNodeData extends Record<string, unknown> {
  label: string;
  url?: string;
  title?: string;
  platform?: 'web' | 'android' | 'app';
  connectedAgents: string[];
  onRename: (nodeId: string, label: string) => void;
  onPortalChange: (nodeId: string, patch: { url?: string; title?: string }) => void;
  onClose: (nodeId: string) => void;
}

export type PortalFlowNode = Node<PortalNodeData, 'portal'>;

// Minimal typings for Electron's <webview> tag (no @types available; keep surface small).
interface WebviewElement extends HTMLElement {
  src: string;
  getURL(): string;
  getTitle(): string;
  getWebContentsId(): number;
  canGoBack(): boolean;
  canGoForward(): boolean;
  goBack(): void;
  goForward(): void;
  reload(): void;
  addEventListener(type: string, listener: (event: any) => void): void;
  removeEventListener(type: string, listener: (event: any) => void): void;
}

// JSX <webview> attributes (src/partition/allowpopups) come from @types/react's
// WebViewHTMLAttributes; only the ref needs a cast to the element interface above.
function normalizeUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export const PortalNode = memo(function PortalNode({ id, data, selected }: NodeProps<PortalFlowNode>) {
  const webviewRef = useRef<WebviewElement | null>(null);
  const [editingLabel, setEditingLabel] = useState(false);
  const [draftLabel, setDraftLabel] = useState(data.label);
  const [src, setSrc] = useState(() => normalizeUrl(data.url || '') || 'https://example.com');
  const [urlDraft, setUrlDraft] = useState(data.url || 'https://example.com');
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);

  // Keep latest callbacks/persisted values readable from long-lived webview listeners.
  const latestRef = useRef(data);
  latestRef.current = data;

  useEffect(() => {
    setDraftLabel(data.label);
  }, [data.label]);

  useEffect(() => {
    setUrlDraft(data.url || '');
  }, [data.url]);

  function commitLabel() {
    const clean = draftLabel.trim();
    setEditingLabel(false);
    if (clean && clean !== data.label) {
      data.onRename(id, clean);
    } else {
      setDraftLabel(data.label);
    }
  }

  function navigate(input: string) {
    const normalized = normalizeUrl(input);
    if (!normalized) return;
    setSrc(normalized);
    setUrlDraft(normalized);
    latestRef.current.onPortalChange(id, { url: normalized });
  }

  // Register webContents with main so broker `portal` commands can drive this webview.
  useEffect(() => {
    const webview = webviewRef.current;
    if (!webview) return;

    const syncNavState = () => {
      try {
        setCanBack(webview.canGoBack());
        setCanForward(webview.canGoForward());
      } catch {
        setCanBack(false);
        setCanForward(false);
      }
    };

    const handleDomReady = () => {
      try {
        void window.maestro
          .registerPortalWebContents(id, webview.getWebContentsId())
          .catch(() => undefined);
      } catch {
        // older preload without portal registration: webview still browses normally
      }
      syncNavState();
    };

    const handleNavigate = (event: { url?: string }) => {
      const url = event?.url || webview.getURL();
      if (url) {
        setUrlDraft(url);
        latestRef.current.onPortalChange(id, { url });
      }
      syncNavState();
    };

    const handleTitleUpdated = (event: { title?: string }) => {
      const title = event?.title || webview.getTitle();
      if (title && title !== latestRef.current.title) {
        latestRef.current.onPortalChange(id, { title });
      }
    };

    webview.addEventListener('dom-ready', handleDomReady);
    webview.addEventListener('did-navigate', handleNavigate);
    webview.addEventListener('did-navigate-in-page', handleNavigate);
    webview.addEventListener('page-title-updated', handleTitleUpdated);
    // Guard against fast loads where dom-ready already fired before listener attach
    try {
      const wcId = webview.getWebContentsId();
      if (typeof wcId === 'number' && wcId > 0) handleDomReady();
    } catch {
      // Expected before webview is attached/ready
    }
    return () => {
      webview.removeEventListener('dom-ready', handleDomReady);
      webview.removeEventListener('did-navigate', handleNavigate);
      webview.removeEventListener('did-navigate-in-page', handleNavigate);
      webview.removeEventListener('page-title-updated', handleTitleUpdated);
    };
  }, [id]);

  useEffect(() => {
    return () => {
      try {
        void window.maestro.unregisterPortalWebContents(id).catch(() => undefined);
      } catch {
        // older preload without portal registration
      }
    };
  }, [id]);

  const connectedAgents = data.connectedAgents ?? [];

  return (
    <div className={`portal-node${selected ? ' selected' : ''}`}>
      <NodeResizer
        minWidth={360}
        minHeight={280}
        isVisible={selected}
        lineStyle={{ borderColor: 'var(--accent-primary)' }}
        handleStyle={{ width: 9, height: 9, background: 'var(--accent-primary)', borderRadius: 2 }}
      />

      <Handle type="source" position={Position.Top} id="top" />
      <Handle type="source" position={Position.Right} id="right" />
      <Handle type="source" position={Position.Bottom} id="bottom" />
      <Handle type="source" position={Position.Left} id="left" />

      <div className="portal-header">
        <span className="portal-globe" aria-hidden="true">🌐</span>
        {editingLabel ? (
          <input
            className="node-label-input nodrag"
            value={draftLabel}
            autoFocus
            aria-label="Nome do portal"
            onChange={e => setDraftLabel(e.target.value)}
            onBlur={commitLabel}
            onKeyDown={e => {
              if (e.key === 'Enter') commitLabel();
              if (e.key === 'Escape') {
                setDraftLabel(data.label);
                setEditingLabel(false);
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="node-label-btn nodrag"
            title="Clique para renomear"
            onClick={() => setEditingLabel(true)}
          >
            {data.label}
          </button>
        )}
        <span className="portal-nav-btns nodrag">
          <button
            type="button"
            className="icon-btn"
            title="Voltar"
            aria-label="Voltar"
            disabled={!canBack}
            onClick={() => webviewRef.current?.goBack()}
          >
            ‹
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Avançar"
            aria-label="Avançar"
            disabled={!canForward}
            onClick={() => webviewRef.current?.goForward()}
          >
            ›
          </button>
          <button
            type="button"
            className="icon-btn"
            title="Recarregar"
            aria-label="Recarregar"
            onClick={() => webviewRef.current?.reload()}
          >
            ↻
          </button>
          <button
            type="button"
            className="icon-btn close"
            title="Fechar portal"
            aria-label="Fechar portal"
            onClick={() => data.onClose(id)}
          >
            ×
          </button>
        </span>
      </div>

      <form
        className="portal-url-bar nodrag"
        onSubmit={e => {
          e.preventDefault();
          navigate(urlDraft);
        }}
      >
        <input
          type="text"
          value={urlDraft}
          aria-label="URL do portal"
          placeholder="https://example.com"
          spellCheck={false}
          onChange={e => setUrlDraft(e.target.value)}
        />
        <button type="submit" className="icon-btn" title="Navegar" aria-label="Navegar">
          Ir
        </button>
      </form>

      <webview
        ref={el => {
          webviewRef.current = el as unknown as WebviewElement | null;
        }}
        className="portal-webview nodrag nowheel"
        src={src}
        partition="persist:maestro-portals"
        allowpopups={false}
      />

      <div className="portal-footer nodrag">
        {connectedAgents.length > 0 ? (
          <span title={data.title || undefined}>Conectado a: {connectedAgents.join(', ')}</span>
        ) : (
          <span>Conecte a um terminal para liberar o comando portal</span>
        )}
      </div>
    </div>
  );
});
