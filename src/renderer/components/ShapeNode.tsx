import React, { CSSProperties, memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { ShapeData } from '../../shared/types';

export const ShapeNode = memo(function ShapeNode({
  data,
  selected,
}: NodeProps<any>) {
  const handleStyle: CSSProperties = {
    background: '#8b5cf6',
    border: 'none',
  };

  if (!data) {
    return (
      <div className="shape-node">
        <svg>
          <circle cx="50" cy="50" r="30" fill="none" stroke="#8b5cf6" strokeWidth="2" />
        </svg>
      </div>
    );
  }

  return (
    <div className={`shape-node ${selected ? 'selected' : ''}`}>
      <svg>
        <path
          className="shape-path"
          d={data.path}
          stroke={data.color || '#8b5cf6'}
          strokeWidth={data.strokeWidth || 2}
          fill={data.fill || 'none'}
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
