import React, { useCallback, useRef, useState } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  ConnectionMode,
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
}: CanvasComponentProps) {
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
      return node.data?.running ? '#22c55e' : '#ef4444';
    }
    return '#3b82f6';
  }, []);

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
          style: { stroke: '#8b7bff', strokeWidth: 2.2, strokeDasharray: '6 4' },
        }}
        defaultViewport={initialViewport}
        onInit={handleInit}
        onMove={syncZoom}
        onMoveEnd={onMoveEnd}
        deleteKeyCode={null}
        minZoom={0.25}
        maxZoom={1.8}
      >
        <Background gap={22} size={1} color="#242937" />
        <Controls showInteractive={false} position="bottom-left" />
        <MiniMap
          nodeColor={minimapNodeColor}
          nodeStrokeColor={(node: Node) => (node.selected ? '#8b7bff' : '#2e3546')}
          nodeBorderRadius={6}
          maskColor="rgba(15, 17, 22, 0.6)"
          pannable
          zoomable
          position="bottom-right"
        />
      </ReactFlow>

      {/* Zoom % + botões de controle */}
      <div className="canvas-zoom-display">
        <span className="zoom-label">{Math.round(zoomLevel * 100)}%</span>
        <div className="zoom-buttons">
          <button type="button" className="zoom-btn" onClick={handleZoomOut} title="Reduzir zoom">
            −
          </button>
          <button type="button" className="zoom-btn fit" onClick={handleFitView} title="Ajustar visualização">
            Fit
          </button>
          <button type="button" className="zoom-btn" onClick={handleZoomIn} title="Aumentar zoom">
            +
          </button>
        </div>
      </div>
    </div>
  );
}
