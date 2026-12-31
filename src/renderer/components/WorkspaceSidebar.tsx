import React, { memo, useMemo, useState } from 'react';
import type {
  CreateWorkspaceInput,
  WorkspaceCatalog,
  WorkspaceMeta,
} from '../../shared/types';

export interface WorkspaceSidebarProps {
  catalog: WorkspaceCatalog | null;
  activeId: string | undefined;
  onSwitch: (id: string) => void | Promise<void>;
  onChanged: () => void | Promise<unknown>;
}

function shortPath(p: string): string {
  if (!p) return '—';
  const parts = p.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return p;
  return `.../${parts.slice(-2).join('/')}`;
}

interface WorkspaceItemProps {
  workspace: WorkspaceMeta;
  active: boolean;
  deleteDisabled: boolean;
  onSelect: (id: string) => void;
  onTogglePin: (w: WorkspaceMeta) => void;
  onRename: (w: WorkspaceMeta, name: string) => void;
  onClone: (w: WorkspaceMeta) => void;
  onDelete: (w: WorkspaceMeta) => void;
}

const WorkspaceItem = memo(function WorkspaceItem({
  workspace: w,
  active,
  deleteDisabled,
  onSelect,
  onTogglePin,
  onRename,
  onClone,
  onDelete,
}: WorkspaceItemProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(w.name);

  function commitRename() {
    const clean = draft.trim();
    setEditing(false);
    if (clean && clean !== w.name) onRename(w, clean);
    else setDraft(w.name);
  }

  return (
    <div className={`workspace-item${active ? ' active' : ''}`}>
      <button
        type="button"
        className="workspace-item-main"
        onClick={() => onSelect(w.id)}
        title={w.dir}
      >
        <span className={`workspace-item-dot${active ? ' on' : ''}`} aria-hidden="true" />
        <span className="workspace-item-text">
          <span className="workspace-item-name">{w.name}</span>
          <span className="workspace-item-dir">{shortPath(w.dir)}</span>
        </span>
      </button>
      {editing && (
        <input
          className="workspace-rename-input"
          value={draft}
          autoFocus
          aria-label="Novo nome do workspace"
          onChange={e => setDraft(e.target.value)}
          onBlur={commitRename}
          onKeyDown={e => {
            if (e.key === 'Enter') commitRename();
            if (e.key === 'Escape') {
              setDraft(w.name);
              setEditing(false);
            }
          }}
        />
      )}
      <span className="workspace-item-actions">
        <button
          type="button"
          className="workspace-action-btn"
          title={w.pinned ? 'Desafixar' : 'Fixar'}
          aria-label={w.pinned ? `Desafixar ${w.name}` : `Fixar ${w.name}`}
          aria-pressed={Boolean(w.pinned)}
          onClick={() => onTogglePin(w)}
        >
          📌
        </button>
        <button
          type="button"
          className="workspace-action-btn"
          title="Renomear"
          aria-label={`Renomear ${w.name}`}
          onClick={() => {
            setDraft(w.name);
            setEditing(true);
          }}
        >
          ✎
        </button>
        <button
          type="button"
          className="workspace-action-btn"
          title="Clonar workspace"
          aria-label={`Clonar ${w.name}`}
          onClick={() => onClone(w)}
        >
          ⧉
        </button>
        <button
          type="button"
          className="workspace-action-btn danger"
          title="Excluir workspace"
          aria-label={`Excluir ${w.name}`}
          disabled={deleteDisabled}
          onClick={() => onDelete(w)}
        >
          🗑
        </button>
      </span>
    </div>
  );
});

export const WorkspaceSidebar = memo(function WorkspaceSidebar({
  catalog,
  activeId,
  onSwitch,
  onChanged,
}: WorkspaceSidebarProps) {
  const [selectedSpaceId, setSelectedSpaceId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDir, setNewDir] = useState('');
  const [newGroup, setNewGroup] = useState('');
  const [cloneFromId, setCloneFromId] = useState('');

  const spaces = catalog?.spaces ?? [];
  const workspaces = catalog?.workspaces ?? [];
  const activeWorkspace = workspaces.find(w => w.id === activeId);
  const effectiveSpaceId =
    selectedSpaceId && spaces.some(s => s.id === selectedSpaceId)
      ? selectedSpaceId
      : activeWorkspace?.spaceId || spaces[0]?.id || 'main';

  const { pinned, root, groups } = useMemo(() => {
    const inSpace = workspaces.filter(w => w.spaceId === effectiveSpaceId);
    const pinned = inSpace.filter(w => w.pinned);
    const unpinned = inSpace.filter(w => !w.pinned);
    const root = unpinned.filter(w => !w.group?.trim());
    const groupMap = new Map<string, WorkspaceMeta[]>();
    for (const w of unpinned) {
      const g = w.group?.trim();
      if (!g) continue;
      const list = groupMap.get(g) ?? [];
      list.push(w);
      groupMap.set(g, list);
    }
    return { pinned, root, groups: [...groupMap.entries()] };
  }, [workspaces, effectiveSpaceId]);

  async function safeChanged() {
    try {
      await onChanged();
    } catch {
      // catalog refresh errors are non-blocking; next open/refresh retries
    }
  }

  async function handleCreateSpace() {
    const name = window.prompt('Nome do novo Space:')?.trim();
    if (!name) return;
    try {
      const space = await window.maestro.createSpace(name);
      setSelectedSpaceId(space.id);
      await safeChanged();
    } catch (err: any) {
      window.alert(err?.message || 'Erro ao criar space.');
    }
  }

  async function handleDeleteSpace(spaceId: string, name: string) {
    if (!window.confirm(`Excluir o Space "${name}"? Os workspaces dele voltam para a raiz.`)) return;
    try {
      await window.maestro.deleteSpace(spaceId);
      if (selectedSpaceId === spaceId) setSelectedSpaceId(null);
      await safeChanged();
    } catch (err: any) {
      window.alert(err?.message || 'Erro ao excluir space.');
    }
  }

  async function handleTogglePin(w: WorkspaceMeta) {
    try {
      await window.maestro.updateWorkspaceMeta(w.id, { pinned: !w.pinned });
      await safeChanged();
    } catch (err: any) {
      window.alert(err?.message || 'Erro ao fixar workspace.');
    }
  }

  async function handleRename(w: WorkspaceMeta, name: string) {
    try {
      await window.maestro.updateWorkspaceMeta(w.id, { name });
      await safeChanged();
    } catch (err: any) {
      window.alert(err?.message || 'Erro ao renomear workspace.');
    }
  }

  async function handleClone(w: WorkspaceMeta) {
    try {
      await window.maestro.createWorkspace({
        name: `${w.name} cópia`,
        dir: w.dir,
        spaceId: w.spaceId,
        group: w.group,
        cloneFromId: w.id,
      });
      await safeChanged();
    } catch (err: any) {
      window.alert(err?.message || 'Erro ao clonar workspace.');
    }
  }

  async function handleDelete(w: WorkspaceMeta) {
    if (!window.confirm(`Excluir o workspace "${w.name}"?`)) return;
    try {
      await window.maestro.deleteWorkspace(w.id);
      await safeChanged();
    } catch (err: any) {
      window.alert(err?.message || 'Erro ao excluir workspace.');
    }
  }

  async function handlePickDir() {
    const picked = await window.maestro.pickFolder(newDir || activeWorkspace?.dir || undefined);
    if (picked) setNewDir(picked);
  }

  async function handleCreateWorkspace() {
    const name = newName.trim();
    if (!name) return;
    const source = cloneFromId ? workspaces.find(w => w.id === cloneFromId) : undefined;
    const input: CreateWorkspaceInput = {
      name,
      dir: newDir.trim() || source?.dir || '',
      spaceId: effectiveSpaceId,
      group: newGroup.trim() || undefined,
      cloneFromId: cloneFromId || undefined,
    };
    try {
      const created = await window.maestro.createWorkspace(input);
      setShowCreate(false);
      setNewName('');
      setNewDir('');
      setNewGroup('');
      setCloneFromId('');
      await safeChanged();
      if (created?.id) await onSwitch(created.id);
    } catch (err: any) {
      window.alert(err?.message || 'Erro ao criar workspace.');
    }
  }

  function toggleSection(key: string) {
    setCollapsed(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const itemProps = {
    deleteDisabled: workspaces.length <= 1,
    onSelect: (id: string) => void onSwitch(id),
    onTogglePin: handleTogglePin,
    onRename: handleRename,
    onClone: handleClone,
    onDelete: handleDelete,
  };

  function renderSection(key: string, title: string, items: WorkspaceMeta[]) {
    if (items.length === 0) return null;
    const closed = collapsed.has(key);
    return (
      <section key={key} className="workspace-section">
        <button
          type="button"
          className="workspace-section-header"
          aria-expanded={!closed}
          onClick={() => toggleSection(key)}
        >
          <span aria-hidden="true">{closed ? '▸' : '▾'}</span>
          <span>{title}</span>
          <span className="workspace-section-count">{items.length}</span>
        </button>
        {!closed &&
          items.map(w => (
            <WorkspaceItem key={w.id} workspace={w} active={w.id === activeId} {...itemProps} />
          ))}
      </section>
    );
  }

  return (
    <aside className="workspace-sidebar" aria-label="Workspaces">
      <div className="workspace-spaces-bar">
        <div className="workspace-spaces-list">
          {spaces.map((space, idx) => (
            <span
              key={space.id}
              className={`workspace-space-chip${space.id === effectiveSpaceId ? ' active' : ''}`}
            >
              <button
                type="button"
                className="workspace-space-name"
                aria-pressed={space.id === effectiveSpaceId}
                onClick={() => setSelectedSpaceId(space.id)}
                title={space.name}
              >
                {space.color && (
                  <span
                    className="workspace-space-dot"
                    style={{ background: space.color }}
                    aria-hidden="true"
                  />
                )}
                {space.name}
              </button>
              {idx > 0 && (
                <button
                  type="button"
                  className="workspace-space-remove"
                  aria-label={`Remover space ${space.name}`}
                  title="Remover space"
                  onClick={() => void handleDeleteSpace(space.id, space.name)}
                >
                  ×
                </button>
              )}
            </span>
          ))}
        </div>
        <button
          type="button"
          className="workspace-space-add"
          title="Novo Space"
          aria-label="Novo Space"
          onClick={() => void handleCreateSpace()}
        >
          +
        </button>
      </div>

      <div className="workspace-sections">
        {workspaces.length === 0 && (
          <div className="workspace-empty">Nenhum workspace.</div>
        )}
        {renderSection('__pinned__', 'Fixados', pinned)}
        {renderSection('__root__', 'Workspaces', root)}
        {groups.map(([group, items]) => renderSection(`group:${group}`, group, items))}
      </div>

      <div className="workspace-sidebar-footer">
        <button
          type="button"
          className="workspace-new-btn"
          onClick={() => setShowCreate(true)}
        >
          + Novo Workspace
        </button>
      </div>

      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <div
            className="modal-container workspace-create-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Novo Workspace"
            onClick={e => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2>Novo Workspace</h2>
              <button
                type="button"
                className="modal-close-btn"
                aria-label="Fechar"
                onClick={() => setShowCreate(false)}
              >
                ×
              </button>
            </div>
            <div className="modal-body workspace-create-body">
              <label className="workspace-create-field">
                <span>Nome</span>
                <input
                  value={newName}
                  autoFocus
                  onChange={e => setNewName(e.target.value)}
                  placeholder="Nome do workspace"
                />
              </label>
              <label className="workspace-create-field">
                <span>Diretório</span>
                <span className="workspace-create-dir-row">
                  <input
                    value={newDir}
                    onChange={e => setNewDir(e.target.value)}
                    placeholder="Caminho da pasta (vazio = herdado ao clonar)"
                  />
                  <button type="button" className="btn-secondary" onClick={() => void handlePickDir()}>
                    Escolher pasta
                  </button>
                </span>
              </label>
              <label className="workspace-create-field">
                <span>Grupo (opcional)</span>
                <input
                  value={newGroup}
                  onChange={e => setNewGroup(e.target.value)}
                  placeholder="Ex.: clientes, estudos..."
                />
              </label>
              <label className="workspace-create-field">
                <span>Clonar layout de</span>
                <select value={cloneFromId} onChange={e => setCloneFromId(e.target.value)}>
                  <option value="">Nenhum</option>
                  {workspaces.map(w => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn-secondary" onClick={() => setShowCreate(false)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={!newName.trim()}
                onClick={() => void handleCreateWorkspace()}
              >
                Criar
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
});
