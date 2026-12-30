import React, { memo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { PortalData } from '../shared/types';

export const PortalNode = memo(({ data }: NodeProps) => {
  const portalData = (data || {}) as PortalData;
  return (
    <div className="portal-node nodrag" style={{ background: '#181b25', border: '2px dashed #3b82f6', borderRadius: '8px', padding: '12px', color: '#fff', minWidth: '300px' }}>
      <Handle type="target" position={Position.Top} style={{ background: '#3b82f6' }} />
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px', fontWeight: 'bold' }}>
        <span>🌐 Portal [{portalData.platform || 'web'}]</span>
        <span style={{ fontSize: '12px', color: '#9ca3af' }}>{portalData.url || portalData.appId || 'Active'}</span>
      </div>
      <div style={{ background: '#0f1116', height: '180px', borderRadius: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', border: '1px solid #2a2f3d' }}>
        {portalData.previewImage ? (
          <img src={portalData.previewImage} alt="Portal Preview" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
        ) : (
          <span style={{ color: '#6b7280', fontSize: '14px' }}>Aguardando captura ({portalData.url || 'localhost'})</span>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} style={{ background: '#3b82f6' }} />
    </div>
  );
});
PortalNode.displayName = 'PortalNode';
