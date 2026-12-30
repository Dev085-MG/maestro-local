import React, { memo, useCallback } from 'react';

export interface ToolbarProps {
  // Node operations
  onNewNode?: () => void;
  onDeleteNode?: () => void;
  
  // Canvas controls
  onZoomIn?: () => void;
  onZoomOut?: () => void;
  onFitView?: () => void;
  
  // Drawing/shapes
  onDrawMode?: () => void;
  onShapeMode?: () => void;
  
  // History
  onUndo?: () => void;
  onRedo?: () => void;
  
  // Settings
  onSettings?: () => void;
  
  // State indicators
  isDrawMode?: boolean;
  isShapeMode?: boolean;
  canUndo?: boolean;
  canRedo?: boolean;
  canDelete?: boolean;
  canZoomIn?: boolean;
  canZoomOut?: boolean;
}

/**
 * Icon components (inline SVG for crisp rendering)
 */
const IconPlus = memo(() => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor">
    <title>Novo node</title>
    <line x1="12" y1="5" x2="12" y2="19" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    <line x1="5" y1="12" x2="19" y2="12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
));

const IconZoomIn = memo(() => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2">
    <title>Aumentar zoom</title>
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.35-4.35" strokeLinecap="round" />
    <line x1="11" y1="8" x2="11" y2="14" strokeLinecap="round" />
    <line x1="8" y1="11" x2="14" y2="11" strokeLinecap="round" />
  </svg>
));

const IconZoomOut = memo(() => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2">
    <title>Diminuir zoom</title>
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.35-4.35" strokeLinecap="round" />
    <line x1="8" y1="11" x2="14" y2="11" strokeLinecap="round" />
  </svg>
));

const IconFitView = memo(() => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2">
    <title>Ajustar à tela</title>
    <path d="M3 3h6v6M3 3l5 5M21 21h-6v-6M21 21l-5-5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
));

const IconDraw = memo(() => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2">
    <title>Modo desenho</title>
    <path d="M3 17.25V21h3.75L17.81 9.94m-6.75-6.75a2.121 2.121 0 0 1 3 3L7.06 20.06" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
));

const IconShape = memo(() => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2">
    <title>Modo formas</title>
    <rect x="3" y="3" width="7" height="7" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="17.5" cy="6.5" r="3.5" strokeLinecap="round" strokeLinejoin="round" />
    <polygon points="3,15 8,20 13,15" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="17.5" cy="17.5" r="3.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
));

const IconDelete = memo(() => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2">
    <title>Deletar node</title>
    <polyline points="3 6 5 6 21 6" strokeLinecap="round" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" strokeLinecap="round" strokeLinejoin="round" />
    <line x1="10" y1="11" x2="10" y2="17" strokeLinecap="round" />
    <line x1="14" y1="11" x2="14" y2="17" strokeLinecap="round" />
  </svg>
));

const IconUndo = memo(() => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2">
    <title>Desfazer</title>
    <path d="M3 7v6h6M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
));

const IconRedo = memo(() => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2">
    <title>Refazer</title>
    <path d="M21 7v6h-6M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
));

const IconSettings = memo(() => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2">
    <title>Configurações</title>
    <circle cx="12" cy="12" r="3" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M12 1v6m0 6v6M4.22 4.22l4.24 4.24m5.08 5.08l4.24 4.24M1 12h6m6 0h6m-16.78 7.78l4.24-4.24m5.08-5.08l4.24-4.24" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
));

/**
 * ToolbarButton: single icon button with hover/active states
 */
const ToolbarButton = memo(
  ({
    onClick,
    disabled = false,
    active = false,
    children,
    className = '',
  }: {
    onClick?: () => void;
    disabled?: boolean;
    active?: boolean;
    children: React.ReactNode;
    className?: string;
  }) => (
    <button
      type="button"
      className={`toolbar-icon-btn ${active ? 'active' : ''} ${className}`}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
    >
      {children}
    </button>
  )
);

ToolbarButton.displayName = 'ToolbarButton';

/**
 * Toolbar: horizontal icon toolbar for canvas controls
 * 
 * Layout:
 * [NEW] [ZOOM+ ZOOM- FIT] [DRAW SHAPES] [DELETE] [UNDO REDO] [SETTINGS]
 */
export const Toolbar = memo(function Toolbar({
  onNewNode,
  onDeleteNode,
  onZoomIn,
  onZoomOut,
  onFitView,
  onDrawMode,
  onShapeMode,
  onUndo,
  onRedo,
  onSettings,
  isDrawMode = false,
  isShapeMode = false,
  canUndo = false,
  canRedo = false,
  canDelete = false,
  canZoomIn = true,
  canZoomOut = true,
}: ToolbarProps) {
  const handleNewNode = useCallback(() => onNewNode?.(), [onNewNode]);
  const handleDeleteNode = useCallback(() => onDeleteNode?.(), [onDeleteNode]);
  const handleZoomIn = useCallback(() => onZoomIn?.(), [onZoomIn]);
  const handleZoomOut = useCallback(() => onZoomOut?.(), [onZoomOut]);
  const handleFitView = useCallback(() => onFitView?.(), [onFitView]);
  const handleDrawMode = useCallback(() => onDrawMode?.(), [onDrawMode]);
  const handleShapeMode = useCallback(() => onShapeMode?.(), [onShapeMode]);
  const handleUndo = useCallback(() => onUndo?.(), [onUndo]);
  const handleRedo = useCallback(() => onRedo?.(), [onRedo]);
  const handleSettings = useCallback(() => onSettings?.(), [onSettings]);

  return (
    <div className="toolbar" role="toolbar" aria-label="Canvas controls">
      {/* New node */}
      <div className="toolbar-group">
        <ToolbarButton onClick={handleNewNode} disabled={!onNewNode}>
          <IconPlus />
        </ToolbarButton>
      </div>

      {/* Zoom controls */}
      <div className="toolbar-group">
        <ToolbarButton onClick={handleZoomIn} disabled={!canZoomIn || !onZoomIn}>
          <IconZoomIn />
        </ToolbarButton>
        <ToolbarButton onClick={handleZoomOut} disabled={!canZoomOut || !onZoomOut}>
          <IconZoomOut />
        </ToolbarButton>
        <ToolbarButton onClick={handleFitView} disabled={!onFitView}>
          <IconFitView />
        </ToolbarButton>
      </div>

      {/* Drawing modes */}
      <div className="toolbar-group">
        <ToolbarButton 
          onClick={handleDrawMode} 
          active={isDrawMode}
          disabled={!onDrawMode}
        >
          <IconDraw />
        </ToolbarButton>
        <ToolbarButton 
          onClick={handleShapeMode}
          active={isShapeMode}
          disabled={!onShapeMode}
        >
          <IconShape />
        </ToolbarButton>
      </div>

      {/* Delete */}
      <div className="toolbar-group">
        <ToolbarButton 
          onClick={handleDeleteNode}
          disabled={!canDelete || !onDeleteNode}
          className="danger"
        >
          <IconDelete />
        </ToolbarButton>
      </div>

      {/* History */}
      <div className="toolbar-group">
        <ToolbarButton 
          onClick={handleUndo}
          disabled={!canUndo || !onUndo}
        >
          <IconUndo />
        </ToolbarButton>
        <ToolbarButton 
          onClick={handleRedo}
          disabled={!canRedo || !onRedo}
        >
          <IconRedo />
        </ToolbarButton>
      </div>

      {/* Settings */}
      <div className="toolbar-group">
        <ToolbarButton onClick={handleSettings} disabled={!onSettings}>
          <IconSettings />
        </ToolbarButton>
      </div>
    </div>
  );
});

Toolbar.displayName = 'Toolbar';
