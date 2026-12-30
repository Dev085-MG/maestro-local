import React, { memo, useRef, useState, useEffect } from 'react';
import { Handle, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
import type { NoteData } from '../shared/types';

export interface StickyNoteNodeData extends Record<string, unknown> {
  text: string;
  color?: 'yellow' | 'purple' | 'blue';
  onTextChange?: (nodeId: string, text: string, color?: string) => void;
}

export type StickyNoteFlowNode = Node<StickyNoteNodeData, 'note'>;

const COLOR_MAP = {
  yellow: { bg: '#fef3c7', text: '#1f2937' },
  purple: { bg: '#e9d5ff', text: '#3f0f5c' },
  blue: { bg: '#dbeafe', text: '#0c3b66' },
};

const DEFAULT_COLOR = 'yellow';

export const StickyNoteNode = memo(function StickyNoteNode({
  id,
  data,
  selected,
}: NodeProps<StickyNoteFlowNode>) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [text, setText] = useState(data.text || '');
  const [color, setColor] = useState<'yellow' | 'purple' | 'blue'>(data.color || DEFAULT_COLOR);
  const [isEditing, setIsEditing] = useState(false);
  const draftRef = useRef(text);

  useEffect(() => {
    setText(data.text || '');
    draftRef.current = data.text || '';
  }, [data.text]);

  useEffect(() => {
    setColor(data.color || DEFAULT_COLOR);
  }, [data.color]);

  const colorScheme = COLOR_MAP[color];

  function handleTextChange(e: React.FormEvent<HTMLDivElement>) {
    const newText = e.currentTarget.textContent || '';
    setText(newText);
    draftRef.current = newText;
    if (data.onTextChange) {
      data.onTextChange(id, newText, color);
    }
  }

  function handleColorChange(newColor: 'yellow' | 'purple' | 'blue') {
    setColor(newColor);
    if (data.onTextChange) {
      data.onTextChange(id, text, newColor);
    }
  }

  function handleDoubleClick() {
    setIsEditing(true);
    if (contentRef.current) {
      contentRef.current.focus();
      // Move cursor to end
      const range = document.createRange();
      const sel = window.getSelection();
      range.selectNodeContents(contentRef.current);
      range.collapse(false);
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  }

  function handleBlur() {
    setIsEditing(false);
  }

  return (
    <div className={`sticky-note-node${selected ? ' selected' : ''}`}>
      <NodeResizer
        minWidth={150}
        minHeight={100}
        isVisible={selected}
        lineStyle={{ borderColor: '#3b82f6' }}
        handleStyle={{ width: 9, height: 9, background: '#3b82f6', borderRadius: 2 }}
      />

      <Handle type="source" position={Position.Top} id="top" />
      <Handle type="source" position={Position.Right} id="right" />
      <Handle type="source" position={Position.Bottom} id="bottom" />
      <Handle type="source" position={Position.Left} id="left" />

      <div
        className="sticky-note-container nodrag"
        style={{
          backgroundColor: colorScheme.bg,
          color: colorScheme.text,
        }}
      >
        <div className="sticky-note-header">
          <div className="color-picker">
            {(['yellow', 'purple', 'blue'] as const).map(c => (
              <button
                key={c}
                type="button"
                className={`color-btn ${color === c ? 'active' : ''}`}
                style={{ backgroundColor: COLOR_MAP[c].bg }}
                onClick={() => handleColorChange(c)}
                title={`Cor ${c}`}
                aria-label={`Cor ${c}`}
              />
            ))}
          </div>
        </div>

        <div
          ref={contentRef}
          className={`sticky-note-text${isEditing ? ' editing' : ''}`}
          contentEditable={isEditing}
          suppressContentEditableWarning
          onInput={handleTextChange}
          onBlur={handleBlur}
          onDoubleClick={handleDoubleClick}
          onClick={() => !isEditing && handleDoubleClick()}
          style={{
            outline: isEditing ? `2px solid rgba(0, 0, 0, 0.1)` : 'none',
            padding: isEditing ? '4px' : '0',
            borderRadius: '2px',
          }}
        >
          {text || 'Clique para escrever...'}
        </div>
      </div>
    </div>
  );
});

StickyNoteNode.displayName = 'StickyNoteNode';
