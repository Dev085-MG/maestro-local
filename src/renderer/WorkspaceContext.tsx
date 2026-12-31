import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { WorkspaceCatalog, WorkspaceState } from '../shared/types';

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
  catalog: WorkspaceCatalog | null;
  setCatalog: React.Dispatch<React.SetStateAction<WorkspaceCatalog | null>>;
  activeWorkspace: WorkspaceCatalog['workspaces'][number] | undefined;
  refreshCatalog: () => Promise<WorkspaceCatalog>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

// Safe fallback when an older mock/preload does not implement getWorkspaceCatalog yet:
// derive a minimal catalog from the legacy listWorkspaces() branch list.
async function fetchCatalog(): Promise<WorkspaceCatalog> {
  const api = window.maestro as Partial<typeof window.maestro>;
  if (typeof api.getWorkspaceCatalog === 'function') {
    try {
      const catalog = await api.getWorkspaceCatalog();
      if (catalog && Array.isArray(catalog.workspaces) && Array.isArray(catalog.spaces)) {
        return catalog;
      }
    } catch {
      // fall through to legacy derivation
    }
  }
  try {
    const branches = typeof api.listWorkspaces === 'function' ? await api.listWorkspaces() : [];
    const workspaces = branches.map(b => ({
      id: b.name,
      name: b.name,
      dir: b.path,
      spaceId: 'main',
      createdAt: b.createdAt,
      lastModified: b.lastModified,
    }));
    return {
      activeId: workspaces[0]?.id ?? 'main',
      spaces: [{ id: 'main', name: 'Main' }],
      workspaces,
    };
  } catch {
    return { activeId: 'main', spaces: [{ id: 'main', name: 'Main' }], workspaces: [] };
  }
}

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [workspace, setWorkspace] = useState<WorkspaceState>(DEFAULT_WORKSPACE);
  const [loaded, setLoaded] = useState(false);
  const [catalog, setCatalog] = useState<WorkspaceCatalog | null>(null);

  const refreshCatalog = useCallback(async (): Promise<WorkspaceCatalog> => {
    const next = await fetchCatalog();
    setCatalog(next);
    return next;
  }, []);

  const reloadWorkspace = useCallback(async (): Promise<WorkspaceState> => {
    const [ws] = await Promise.all([window.maestro.loadWorkspace(), refreshCatalog()]);
    setWorkspace(ws);
    setLoaded(true);
    return ws;
  }, [refreshCatalog]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [ws, nextCatalog] = await Promise.all([
          window.maestro.loadWorkspace(),
          fetchCatalog(),
        ]);
        if (!cancelled) {
          setWorkspace(ws);
          setCatalog(nextCatalog);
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

  const activeWorkspace = useMemo(() => {
    if (!catalog) return undefined;
    return (
      catalog.workspaces.find(w => w.id === catalog.activeId) ?? catalog.workspaces[0]
    );
  }, [catalog]);

  const value = useMemo(
    () => ({
      workspace,
      setWorkspace,
      loaded,
      reloadWorkspace,
      catalog,
      setCatalog,
      activeWorkspace,
      refreshCatalog,
    }),
    [workspace, loaded, reloadWorkspace, catalog, activeWorkspace, refreshCatalog]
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
