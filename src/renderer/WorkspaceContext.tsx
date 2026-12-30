import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { WorkspaceState } from '../shared/types';

const DEFAULT_WORKSPACE: WorkspaceState = {
  version: 1,
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  broker: { paused: false, maxConsecutiveMessages: 6 },
};

interface WorkspaceContextValue {
  workspace: WorkspaceState;
  setWorkspace: React.Dispatch<React.SetStateAction<WorkspaceState>>;
  loaded: boolean;
  reloadWorkspace: () => Promise<WorkspaceState>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [workspace, setWorkspace] = useState<WorkspaceState>(DEFAULT_WORKSPACE);
  const [loaded, setLoaded] = useState(false);

  const reloadWorkspace = async (): Promise<WorkspaceState> => {
    const ws = await window.maestro.loadWorkspace();
    setWorkspace(ws);
    setLoaded(true);
    return ws;
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const ws = await window.maestro.loadWorkspace();
        if (!cancelled) {
          setWorkspace(ws);
          setLoaded(true);
        }
      } catch (err) {
        console.error('[WorkspaceProvider] Failed to load workspace:', err);
        if (!cancelled) {
          setLoaded(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo(
    () => ({ workspace, setWorkspace, loaded, reloadWorkspace }),
    [workspace, loaded]
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return ctx;
}
