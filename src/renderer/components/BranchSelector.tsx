import React, { useEffect, useState, useCallback } from 'react';
import type { WorkspaceBranch } from '../../shared/types';

interface BranchSelectorProps {
  onSwitch: (name: string) => void;
  onRefresh: () => void;
}

export const BranchSelector: React.FC<BranchSelectorProps> = ({ onSwitch, onRefresh }) => {
  const [branches, setBranches] = useState<WorkspaceBranch[]>([]);
  const [current, setCurrent] = useState('main');
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');

  const load = useCallback(async () => {
    const list = await window.maestro.listWorkspaces();
    setBranches(list);
    // Find active or default to main
    // Note: LocalStorage doesn't expose current branch via IPC yet, 
    // but switchWorkspace returns the state of the new branch.
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async () => {
    if (!newName.trim()) return;
    try {
      await window.maestro.createWorkspace(newName);
      setNewName('');
      setShowCreate(false);
      load();
      handleSwitch(newName);
    } catch (err: any) {
      alert(err.message);
    }
  };

  const handleSwitch = async (name: string) => {
    setCurrent(name);
    onSwitch(name);
  };

  const handleDelete = async (name: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (name === 'main') return;
    if (!confirm(`Excluir workspace "${name}"?`)) return;
    await window.maestro.deleteWorkspace(name);
    if (current === name) handleSwitch('main');
    load();
  };

  return (
    <div className="branch-selector toolbar-group">
      <div className="badge" style={{ cursor: 'pointer' }} onClick={() => load()}>
        <span className="badge-dot" />
        <span style={{ marginLeft: 4 }}>Branch:</span>
      </div>
      <select 
        value={current} 
        onChange={(e) => handleSwitch(e.target.value)}
        style={{ minWidth: '100px' }}
      >
        {branches.map(b => (
          <option key={b.name} value={b.name}>
            {b.name}
          </option>
        ))}
      </select>
      
      {!showCreate ? (
        <button className="icon-btn" onClick={() => setShowCreate(true)} title="Nova Branch">
          +
        </button>
      ) : (
        <div style={{ display: 'flex', gap: 4 }}>
          <input 
            autoFocus
            placeholder="Nome..." 
            value={newName} 
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleCreate()}
            onBlur={() => !newName && setShowCreate(false)}
            style={{ width: '80px', height: '30px' }}
          />
          <button className="icon-btn primary" onClick={handleCreate}>✓</button>
          <button className="icon-btn" onClick={() => setShowCreate(false)}>×</button>
        </div>
      )}

      {current !== 'main' && (
        <button className="icon-btn close" onClick={(e) => handleDelete(current, e)} title="Excluir Branch Atual">
          🗑
        </button>
      )}
    </div>
  );
};
