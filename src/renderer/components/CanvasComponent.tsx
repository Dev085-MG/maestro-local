import { ThemeContext } from '../hooks/usePreferences';
import React, { useCallback, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  ConnectionMode,
  ViewportPortal as ViewportComponent,
  type ReactFlowInstance,
  type Node,
  type Edge,
  type Connection,
  type Viewport,
  type OnNodesChange,
  type OnEdgesChange,
} from '@xyflow/react';
import type { TerminalFlowNode } from '../TerminalNode';
import './Canvas.styles.css';

export interface CanvasComponentProps {
  /** Nodes (terminais) exibidos no canvas. */
  nodes: TerminalFlowNode[];
  /** Edges (conexões) brutos — estado total. */
  edges: Edge[];
  /** Edges renderizadas (com animação, classe active, etc). */
  renderedEdges: Edge[];
  /** Carregado? Se false, o canvas não é renderizado. */
  loaded: boolean;
  /** Viewport inicial (zoom/pan persistidos). */
  initialViewport: Viewport;
  /** Tipos de node customizados (ex.: { terminal: TerminalNode }). */
  nodeTypes: { terminal: React.ComponentType<any> };
  /** Notifica o App sobre mudanças de posição/dimensão/seleção de nodes. */
  onNodesChange: OnNodesChange<TerminalFlowNode>;
  /** Notifica o App sobre mudanças de edges (remoção/seleção). */
  onEdgesChange: OnEdgesChange<Edge>;
  /** Criação de conexão entre dois nodes. */
  onConnect: (connection: Connection) => void;
  /** Duplo clique em uma edge (remoção). */
  onEdgeDoubleClick?: (event: React.MouseEvent, edge: Edge) => void;
  /** Recebe a instância do React Flow quando inicializado. */
  onInit?: (instance: ReactFlowInstance<TerminalFlowNode, Edge>) => void;
  /** Persiste o viewport quando o usuário termina de mover/dar zoom. */
  onMoveEnd?: (event: unknown, viewport: Viewport) => void;
  /** Ref opcional compartilhada com o App (para ações externas). */
  rfRef?: React.MutableRefObject<ReactFlowInstance<TerminalFlowNode, Edge> | null>;
  /** Exibe a pílula de controle de zoom no canto inferior direito. */
  showZoomOverlay?: boolean;
  /** Exibe o minimapa do canvas. */
  showMinimap?: boolean;
  /** Alterna a visibilidade do minimapa. */
  onToggleMinimap?: () => void;
  /** Oculta a pílula de zoom (pode ser reativada em Preferências). */
  onHideZoomOverlay?: () => void;
  /** Modo desenho ativo: desabilita pan/drag de nós durante o traço. */
  drawMode?: boolean;
  /** SVG path (coords. de flow) do traço em andamento no modo desenho, p/ preview ao vivo. */
  drawPreviewPath?: string | null;
  /** Cor do traço de preview. */
  drawPreviewColor?: string;
}

export function CanvasComponent({
  nodes,
  edges,
  renderedEdges,
  loaded,
  initialViewport,
  nodeTypes,
  onNodesChange,
  onEdgesChange,
  onConnect,
  onEdgeDoubleClick,
  onInit,
  onMoveEnd,
  rfRef,
  showZoomOverlay = true,
  showMinimap = false,
  onToggleMinimap,
  onHideZoomOverlay,
  drawMode = false,
  drawPreviewPath = null,
  drawPreviewColor = '#8b5cf6',
}: CanvasComponentProps) {
  const theme = React.useContext(ThemeContext);
  const internalRfRef = useRef<ReactFlowInstance<TerminalFlowNode, Edge> | null>(null);
  const finalRfRef = rfRef ?? internalRfRef;
  const [zoomLevel, setZoomLevel] = useState<number>(initialViewport.zoom);

  const syncZoom = useCallback(() => {
    if (finalRfRef.current) {
      setZoomLevel(finalRfRef.current.getZoom());
    }
  }, [finalRfRef]);

  const handleInit = useCallback(
    (instance: ReactFlowInstance<TerminalFlowNode, Edge>) => {
      finalRfRef.current = instance;
      setZoomLevel(instance.getZoom());
      onInit?.(instance);
    },
    [finalRfRef, onInit],
  );

  const handleZoomIn = useCallback(() => {
    finalRfRef.current?.zoomIn({ duration: 200 });
    syncZoom();
  }, [finalRfRef, syncZoom]);

  const handleZoomOut = useCallback(() => {
    finalRfRef.current?.zoomOut({ duration: 200 });
    syncZoom();
  }, [finalRfRef, syncZoom]);

  const handleFitView = useCallback(() => {
    finalRfRef.current?.fitView({ padding: 0.08, duration: 250 });
    syncZoom();
  }, [finalRfRef, syncZoom]);

  const minimapNodeColor = useCallback((node: Node) => {
    if (node.type === 'terminal') {
      return node.data?.running ? 'var(--success)' : 'var(--danger)';
    }
    return theme.accent;
  }, [theme.accent]);

  if (!loaded) {
    return null;
  }

  return (
    <div className="canvas-container">
      <ReactFlow
        nodes={nodes}
        edges={renderedEdges}
        nodeTypes={nodeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onEdgeDoubleClick={onEdgeDoubleClick}
        connectionMode={ConnectionMode.Loose}
        defaultEdgeOptions={{
          type: 'bezier',
          style: { stroke: theme.accent, strokeWidth: 2.2, strokeDasharray: '6 4' },
        }}
        defaultViewport={initialViewport}
        onInit={handleInit}
        onMove={syncZoom}
        onMoveEnd={onMoveEnd}
        deleteKeyCode={null}
        panOnDrag={!drawMode}
        nodesDraggable={!drawMode}
        elementsSelectable={!drawMode}
        minZoom={0.25}
        maxZoom={1.8}
      >
        <Background gap={22} size={1} color={theme.canvasGrid} bgColor={theme.bgPrimary} />
        <Controls showInteractive={false} position="bottom-left" />
        {drawPreviewPath && (
          <ViewportComponent>
            <svg
              style={{ overflow: 'visible', pointerEvents: 'none', position: 'absolute', left: 0, top: 0 }}
              aria-hidden="true"
            >
              <path
                d={drawPreviewPath}
                fill="none"
                stroke={drawPreviewColor}
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                pointerEvents="none"
              />
            </svg>
          </ViewportComponent>
        )}
        {showMinimap && (
          <MiniMap
            nodeColor={minimapNodeColor}
            nodeStrokeColor={(node: Node) => (node.selected ? theme.accent : theme.border)}
            nodeBorderRadius={6}
            bgColor={theme.bgSurface}
            maskColor={theme.bgPrimary + '99'}
            pannable
            zoomable
            position="bottom-right"
          />
        )}
      </ReactFlow>

      {/* Dock discreto no canto inferior direito (estilo Maestri original): toggle minimapa + pílula de zoom */}
      <div className="canvas-bottom-dock">
        {onToggleMinimap && (
          <button
            type="button"
            className={`dock-icon-btn${showMinimap ? ' active' : ''}`}
            onClick={onToggleMinimap}
            aria-pressed={showMinimap}
            title={showMinimap ? 'Ocultar minimapa' : 'Mostrar minimapa'}
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21" />
              <line x1="9" y1="3" x2="9" y2="18" />
              <line x1="15" y1="6" x2="15" y2="21" />
            </svg>
          </button>
        )}
        {showZoomOverlay && (
          <div className="canvas-zoom-pill">
            <button type="button" className="zoom-pill-btn" onClick={handleZoomOut} title="Reduzir zoom">
              −
            </button>
            <button type="button" className="zoom-pill-label" onClick={handleFitView} title="Ajustar visualização (Fit)">
              {Math.round(zoomLevel * 100)}%
            </button>
            <button type="button" className="zoom-pill-btn" onClick={handleZoomIn} title="Aumentar zoom">
              +
            </button>
            {onHideZoomOverlay && (
              <button
                type="button"
                className="zoom-pill-btn zoom-pill-close"
                onClick={onHideZoomOverlay}
                title="Ocultar controle de zoom (reative em Preferências)"
                aria-label="Ocultar controle de zoom"
              >
                ×
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
