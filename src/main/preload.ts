import { contextBridge, ipcRenderer } from 'electron';
import type {
  BrokerStatus,
  MaestroAPI,
  MessageLogEntry,
  PtyDataEvent,
  PtyExitEvent,
} from '../shared/types';

const api: MaestroAPI = {
  getAgentLimits: () => ipcRenderer.invoke('limits:snapshot'),
  registerPortalWebContents: (nodeId, id) => ipcRenderer.invoke('portal:register', nodeId, id),
  unregisterPortalWebContents: nodeId => ipcRenderer.invoke('portal:unregister', nodeId),
  getAgents: () => ipcRenderer.invoke('agents:list'),
  reloadAgents: () => ipcRenderer.invoke('agents:reload'),
  openDataFolder: () => ipcRenderer.invoke('app:openDataFolder'),
  loadWorkspace: () => ipcRenderer.invoke('workspace:load'),
  saveWorkspace: state => ipcRenderer.invoke('workspace:save', state),
  pickFolder: defaultPath => ipcRenderer.invoke('dialog:pickFolder', defaultPath),

  spawnPty: opts => ipcRenderer.invoke('pty:spawn', opts),
  restartPty: opts => ipcRenderer.invoke('pty:restart', opts),
  killPty: nodeId => ipcRenderer.invoke('pty:kill', nodeId),
  inputPty: (nodeId, data) => ipcRenderer.send('pty:input', nodeId, data),
  resizePty: (nodeId, cols, rows) => ipcRenderer.send('pty:resize', nodeId, cols, rows),
  sendInitInstruction: nodeId => ipcRenderer.invoke('pty:instruct', nodeId),

  listWorkspaces: () => ipcRenderer.invoke('workspace:list'),
  getWorkspaceCatalog: () => ipcRenderer.invoke('workspace:catalog'),
  createWorkspace: input => ipcRenderer.invoke('workspace:create', input),
  updateWorkspaceMeta: (id, patch) => ipcRenderer.invoke('workspace:updateMeta', id, patch),
  createSpace: (name, color) => ipcRenderer.invoke('space:create', name, color),
  renameSpace: (id, name) => ipcRenderer.invoke('space:rename', id, name),
  deleteSpace: id => ipcRenderer.invoke('space:delete', id),
  switchWorkspace: (name: string) => ipcRenderer.invoke('workspace:switch', name),
  deleteWorkspace: (name: string) => ipcRenderer.invoke('workspace:delete', name),

  syncGraph: (nodes, edges) => ipcRenderer.invoke('broker:syncGraph', nodes, edges),
  getBrokerStatus: () => ipcRenderer.invoke('broker:status'),
  setBrokerPaused: paused => ipcRenderer.invoke('broker:setPaused', paused),
  setMaxConsecutive: limit => ipcRenderer.invoke('broker:setMaxConsecutive', limit),
  resetBrokerCounter: () => ipcRenderer.invoke('broker:resetCounter'),
  brokerSend: (text: string) => ipcRenderer.invoke('broker:send', text),
  getMessageLog: () => ipcRenderer.invoke('broker:getLog'),

  onPtyData: cb => {
    const listener = (_e: unknown, ev: PtyDataEvent) => cb(ev);
    ipcRenderer.on('pty:data', listener);
    return () => ipcRenderer.removeListener('pty:data', listener);
  },
  onPtyExit: cb => {
    const listener = (_e: unknown, ev: PtyExitEvent) => cb(ev);
    ipcRenderer.on('pty:exit', listener);
    return () => ipcRenderer.removeListener('pty:exit', listener);
  },
  onBrokerStatus: cb => {
    const listener = (_e: unknown, status: BrokerStatus) => cb(status);
    ipcRenderer.on('broker:status', listener);
    return () => ipcRenderer.removeListener('broker:status', listener);
  },
  onBrokerMessage: cb => {
    const listener = (_e: unknown, entry: MessageLogEntry) => cb(entry);
    ipcRenderer.on('broker:message', listener);
    return () => ipcRenderer.removeListener('broker:message', listener);
  },
};

contextBridge.exposeInMainWorld('maestro', api);
