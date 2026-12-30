import type { MaestroAPI } from '../shared/types';

declare global {
  interface Window {
    maestro: MaestroAPI;
  }
}

type DataHandler = (data: string) => void;
type ExitHandler = (exitCode: number) => void;

const dataListeners = new Map<string, Set<DataHandler>>();
const exitListeners = new Map<string, Set<ExitHandler>>();
let initialized = false;

function ensureInit() {
  if (initialized) return;
  initialized = true;
  window.maestro.onPtyData(({ nodeId, data }) => {
    const set = dataListeners.get(nodeId);
    if (!set) return;
    for (const fn of set) fn(data);
  });
  window.maestro.onPtyExit(({ nodeId, exitCode }) => {
    const set = exitListeners.get(nodeId);
    if (!set) return;
    for (const fn of set) fn(exitCode);
  });
}

export function subscribePtyData(nodeId: string, fn: DataHandler): () => void {
  ensureInit();
  let set = dataListeners.get(nodeId);
  if (!set) {
    set = new Set();
    dataListeners.set(nodeId, set);
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
    if (set && set.size === 0) dataListeners.delete(nodeId);
  };
}

export function subscribePtyExit(nodeId: string, fn: ExitHandler): () => void {
  ensureInit();
  let set = exitListeners.get(nodeId);
  if (!set) {
    set = new Set();
    exitListeners.set(nodeId, set);
  }
  set.add(fn);
  return () => {
    set?.delete(fn);
    if (set && set.size === 0) exitListeners.delete(nodeId);
  };
}
