import React, { memo } from 'react';

export interface ToolbarProps {
  onUndo?: () => void;
  onRedo?: () => void;
  onDeleteSelected?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  canDelete?: boolean;
}

const IconUndo = memo(() => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M3 7v6h6M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
));

const IconRedo = memo(() => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <path d="M21 7v6h-6M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
));

const IconDelete = memo(() => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
    <polyline points="3 6 5 6 21 6" strokeLinecap="round" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" strokeLinecap="round" strokeLinejoin="round" />
    <line x1="10" y1="11" x2="10" y2="17" strokeLinecap="round" />
    <line x1="14" y1="11" x2="14" y2="17" strokeLinecap="round" />
  </svg>
));

/**
 * Compact inline action buttons (Undo, Redo, Delete selected) integrated into the main toolbar row.
 */
export const Toolbar = memo(function Toolbar({
  onUndo,
  onRedo,
  onDeleteSelected,
  canUndo = false,
  canRedo = false,
  canDelete = false,
}: ToolbarProps) {
  return (
    <div className="toolbar-actions-group" role="group" aria-label="Ações do canvas">
      <button
        type="button"
        className="toolbar-icon-btn"
        onClick={onUndo}
        disabled={!canUndo || !onUndo}
        title="Desfazer (Ctrl+Z)"
        aria-label="Desfazer"
      >
        <IconUndo />
      </button>
      <button
        type="button"
        className="toolbar-icon-btn"
        onClick={onRedo}
        disabled={!canRedo || !onRedo}
        title="Refazer (Ctrl+Y)"
        aria-label="Refazer"
      >
        <IconRedo />
      </button>
      <button
        type="button"
        className="toolbar-icon-btn danger"
        onClick={onDeleteSelected}
        disabled={!canDelete || !onDeleteSelected}
        title="Excluir selecionados (Delete)"
        aria-label="Excluir selecionados"
      >
        <IconDelete />
      </button>
    </div>
  );
});

Toolbar.displayName = 'Toolbar';
