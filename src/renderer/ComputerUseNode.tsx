import React, { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { ComputerUseData } from '../shared/types';

export const ComputerUseNode = memo(({ data }: NodeProps) => {
  const cuData = (data || {}) as ComputerUseData;
  return (
    <div className="computer-use-node nodrag" style={{ background: '#1c1829', border: '1px solid #8b5cf6', borderRadius: '8px', padding: '12px', color: '#fff', minWidth: '280px' }}>
      <Handle type="target" position={Position.Top} style={{ background: '#8b5cf6' }} />
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontWeight: 'bold' }}>
        <span>🤖 Computer Use</span>
        <span style={{ fontSize: '12px', color: '#a78bfa' }}>{cuData.appId || 'Desktop OS'}</span>
      </div>
      <div style={{ background: '#0e0c14', padding: '10px', borderRadius: '4px', fontSize: '12px', fontFamily: 'monospace' }}>
        <div>Cursor: ({cuData.cursorX ?? 0}, {cuData.cursorY ?? 0})</div>
        <div style={{ color: '#9ca3af', marginTop: '4px' }}>Status: {cuData.lastAction || 'Awaiting capture/a11y tree'}</div>
      </div>
      <Handle type="source" position={Position.Bottom} style={{ background: '#8b5cf6' }} />
    </div>
  );
});
ComputerUseNode.displayName = 'ComputerUseNode';
