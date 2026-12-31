import React from 'react';
import { createRoot } from 'react-dom/client';
import '@xterm/xterm/css/xterm.css';
import './styles.css';
import { WorkspaceProvider } from './WorkspaceContext';
import { App } from './App';

const rootEl = document.getElementById('root');
if (rootEl) {
  const reactRoot = createRoot(rootEl);
  reactRoot.render(
    <React.StrictMode>
      <WorkspaceProvider>
        <App />
      </WorkspaceProvider>
    </React.StrictMode>
  );
}
