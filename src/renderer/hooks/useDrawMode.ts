import { useCallback, useState } from 'react';
import { ShapeData } from '../../shared/types';

export interface DrawState {
  isDrawing: boolean;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  points: Array<{ x: number; y: number }>;
  color: string;
  strokeWidth: number;
  fill: string;
}

export interface UseDrawModeReturn {
  drawMode: boolean;
  enableDrawMode: () => void;
  disableDrawMode: () => void;
  drawState: DrawState;
  startDrawing: (x: number, y: number) => void;
  updateDrawing: (x: number, y: number) => void;
  endDrawing: () => ShapeData | null;
  setDrawColor: (color: string) => void;
  setStrokeWidth: (width: number) => void;
  setFill: (fill: string) => void;
  resetDrawState: () => void;
}

const initialDrawState: DrawState = {
  isDrawing: false,
  startX: 0,
  startY: 0,
  endX: 0,
  endY: 0,
  points: [],
  color: '#8b5cf6',
  strokeWidth: 2,
  fill: 'none',
};

export function useDrawMode(): UseDrawModeReturn {
  const [drawMode, setDrawMode] = useState(false);
  const [drawState, setDrawState] = useState<DrawState>(initialDrawState);

  const enableDrawMode = useCallback(() => {
    setDrawMode(true);
  }, []);

  const disableDrawMode = useCallback(() => {
    setDrawMode(false);
    resetDrawState();
  }, []);

  const startDrawing = useCallback((x: number, y: number) => {
    if (!drawMode) return;
    
    setDrawState(prev => ({
      ...prev,
      isDrawing: true,
      startX: x,
      startY: y,
      endX: x,
      endY: y,
      points: [{ x, y }],
    }));
  }, [drawMode]);

  const updateDrawing = useCallback((x: number, y: number) => {
    setDrawState(prev => {
      if (!prev.isDrawing) return prev;
      
      return {
        ...prev,
        endX: x,
        endY: y,
        points: [...prev.points, { x, y }],
      };
    });
  }, []);

  const endDrawing = useCallback((): ShapeData | null => {
    setDrawState(prev => ({ ...prev, isDrawing: false }));

    if (drawState.points.length < 2) {
      resetDrawState();
      return null;
    }

    // Create SVG path from points
    const path = generatePathFromPoints(drawState.points);

    const shapeData: ShapeData = {
      path,
      color: drawState.color,
      strokeWidth: drawState.strokeWidth,
      fill: drawState.fill,
    };

    resetDrawState();
    return shapeData;
  }, [drawState]);

  const setDrawColor = useCallback((color: string) => {
    setDrawState(prev => ({ ...prev, color }));
  }, []);

  const setStrokeWidth = useCallback((width: number) => {
    setDrawState(prev => ({ ...prev, strokeWidth: width }));
  }, []);

  const setFill = useCallback((fill: string) => {
    setDrawState(prev => ({ ...prev, fill }));
  }, []);

  const resetDrawState = useCallback(() => {
    setDrawState(initialDrawState);
  }, []);

  return {
    drawMode,
    enableDrawMode,
    disableDrawMode,
    drawState,
    startDrawing,
    updateDrawing,
    endDrawing,
    setDrawColor,
    setStrokeWidth,
    setFill,
    resetDrawState,
  };
}

/**
 * Generate SVG path from array of points
 * Uses quadratic Bezier curves for smooth lines
 */
function generatePathFromPoints(
  points: Array<{ x: number; y: number }>
): string {
  if (points.length < 2) return '';

  let path = `M ${points[0].x} ${points[0].y}`;

  for (let i = 1; i < points.length; i += 1) {
    const point = points[i];
    path += ` L ${point.x} ${point.y}`;
  }

  return path;
}
