import { useCallback, useRef, useState } from 'react';
import { ShapeData } from '../../shared/types';

export interface DrawPoint {
  x: number;
  y: number;
}

export interface FinishedStroke {
  x: number;
  y: number;
  width: number;
  height: number;
  shapeData: ShapeData;
}

export interface UseDrawModeReturn {
  drawMode: boolean;
  enableDrawMode: () => void;
  disableDrawMode: () => void;
  isDrawing: boolean;
  /** SVG path in flow coordinates for the live preview, or null when idle. */
  previewPath: string | null;
  startDrawing: (x: number, y: number) => void;
  updateDrawing: (x: number, y: number) => void;
  endDrawing: () => FinishedStroke | null;
  setDrawColor: (color: string) => void;
  setStrokeWidth: (width: number) => void;
  setFill: (fill: string) => void;
  resetDrawState: () => void;
}

const MIN_POINT_DISTANCE_PX = 2;
const MIN_STROKE_SIZE_PX = 8;

function generatePathFromPoints(points: Array<{ x: number; y: number }>): string {
  if (points.length < 2) return '';
  let path = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length; i += 1) {
    path += ` L ${points[i].x} ${points[i].y}`;
  }
  return path;
}

export function useDrawMode(): UseDrawModeReturn {
  const [drawMode, setDrawMode] = useState(false);
  const [isDrawing, setIsDrawing] = useState(false);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [color, setColor] = useState('#8b5cf6');
  const [strokeWidth, setStrokeWidthState] = useState(2);
  const [fill, setFillState] = useState('none');

  // Points live in refs (source of truth on mouseup): no stale closure, no per-move copies.
  const pointsRef = useRef<DrawPoint[]>([]);
  const isDrawingRef = useRef(false);
  const styleRef = useRef({ color, strokeWidth, fill });
  styleRef.current = { color, strokeWidth, fill };

  const resetDrawState = useCallback(() => {
    pointsRef.current = [];
    isDrawingRef.current = false;
    setIsDrawing(false);
    setPreviewPath(null);
  }, []);

  const enableDrawMode = useCallback(() => {
    setDrawMode(true);
  }, []);

  const disableDrawMode = useCallback(() => {
    setDrawMode(false);
    resetDrawState();
  }, [resetDrawState]);

  const startDrawing = useCallback((x: number, y: number) => {
    pointsRef.current = [{ x, y }];
    isDrawingRef.current = true;
    setIsDrawing(true);
    setPreviewPath(`M ${x} ${y}`);
  }, []);

  const updateDrawing = useCallback((x: number, y: number) => {
    if (!isDrawingRef.current) return;
    const points = pointsRef.current;
    const last = points[points.length - 1];
    if (last) {
      const dx = x - last.x;
      const dy = y - last.y;
      if (dx * dx + dy * dy < MIN_POINT_DISTANCE_PX * MIN_POINT_DISTANCE_PX) return;
    }
    points.push({ x, y });
    setPreviewPath(generatePathFromPoints(points));
  }, []);

  const endDrawing = useCallback((): FinishedStroke | null => {
    if (!isDrawingRef.current) return null;
    const points = pointsRef.current;
    const { color, strokeWidth, fill } = styleRef.current;
    resetDrawState();
    if (points.length < 2) return null;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }

    const padding = strokeWidth + 4;
    const x = minX - padding;
    const y = minY - padding;
    const width = Math.max(MIN_STROKE_SIZE_PX, maxX - minX + padding * 2);
    const height = Math.max(MIN_STROKE_SIZE_PX, maxY - minY + padding * 2);

    // Normalize path to local origin (0..width, 0..height) so dragging the node stays sane.
    const localPoints = points.map(p => ({ x: p.x - x, y: p.y - y }));
    const path = generatePathFromPoints(localPoints);

    return {
      x,
      y,
      width,
      height,
      shapeData: { path, color, strokeWidth, fill },
    };
  }, [resetDrawState]);

  const setDrawColor = useCallback((c: string) => setColor(c), []);
  const setStrokeWidth = useCallback((w: number) => setStrokeWidthState(w), []);
  const setFill = useCallback((f: string) => setFillState(f), []);

  return {
    drawMode,
    enableDrawMode,
    disableDrawMode,
    isDrawing,
    previewPath,
    startDrawing,
    updateDrawing,
    endDrawing,
    setDrawColor,
    setStrokeWidth,
    setFill,
    resetDrawState,
  };
}
