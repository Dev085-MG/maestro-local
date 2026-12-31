import React, { CSSProperties, memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { ShapeData } from '../../shared/types';

export const ShapeNode = memo(function ShapeNode({
  data,
  selected,
  width,
  height,
}: NodeProps<any>) {
  const handleStyle: CSSProperties = {
    background: '#8b5cf6',
    border: 'none',
    pointerEvents: 'all',
  };

  if (!data) {
    return (
      <div className="shape-node" style={{ pointerEvents: 'none' }}>
        <svg>
          <circle cx="50" cy="50" r="30" fill="none" stroke="#8b5cf6" strokeWidth="2" />
        </svg>
      </div>
    );
  }

  const shape = data as ShapeData & { width?: number; height?: number };
  const w = (width && width > 0 ? width : shape.width) || 8;
  const h = (height && height > 0 ? height : shape.height) || 8;

  return (
    <div className={`shape-node ${selected ? 'selected' : ''}`} style={{ pointerEvents: 'none' }}>
      <svg
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        preserveAspectRatio="none"
        style={{ pointerEvents: 'none', overflow: 'visible', display: 'block' }}
      >
        <path
          className="shape-path"
          d={shape.path}
          stroke={shape.color || '#8b5cf6'}
          strokeWidth={shape.strokeWidth || 2}
          fill={shape.fill || 'none'}
          style={{ pointerEvents: 'stroke' }}
        />
      </svg>

      {/* Connection handles */}
      <Handle
        type="target"
        position={Position.Top}
        style={handleStyle}
        isConnectable={true}
      />
      <Handle
        type="source"
        position={Position.Bottom}
        style={handleStyle}
        isConnectable={true}
      />
    </div>
  );
});

ShapeNode.displayName = 'ShapeNode';
