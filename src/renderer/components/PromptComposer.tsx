import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { AgentStatus } from '../../shared/types';
import './PromptComposer.styles.css';

export interface PromptComposerProps {
  agents: AgentStatus[];
  currentTerminal?: string;
  draftsByTerminal: Map<string, string>;
  onSend: (text: string) => void;
  onDraftChange: (terminalId: string, text: string) => void;
  onClose: () => void;
  visible: boolean;
}

export function PromptComposer({
  agents,
  currentTerminal = 'default',
  draftsByTerminal,
  onSend,
  onDraftChange,
  onClose,
  visible,
}: PromptComposerProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState('');
  const [mentionIndex, setMentionIndex] = useState(-1);
  const [filteredAgents, setFilteredAgents] = useState<AgentStatus[]>([]);
  const [suggestionPos, setSuggestionPos] = useState<{ top: number; left: number } | null>(null);

  // Sync draft from storage
  useEffect(() => {
    if (visible) {
      const draft = draftsByTerminal.get(currentTerminal) || '';
      setText(draft);
      inputRef.current?.focus();
    }
  }, [visible, currentTerminal, draftsByTerminal]);

  // Detect @mentions and show dropdown
  const updateMentions = useCallback((input: string) => {
    const lastAtIdx = input.lastIndexOf('@');
    if (lastAtIdx === -1 || lastAtIdx === input.length - 1) {
      setMentionIndex(-1);
      setFilteredAgents([]);
      setSuggestionPos(null);
      return;
    }

    const afterAt = input.slice(lastAtIdx + 1);
    // Check if we're in a word (no space after @)
    if (/\s/.test(afterAt)) {
      setMentionIndex(-1);
      setFilteredAgents([]);
      setSuggestionPos(null);
      return;
    }

    // Filter agents by name
    const query = afterAt.toLowerCase();
    const matches = agents
      .filter(a => a.name.toLowerCase().includes(query))
      .slice(0, 5);

    if (matches.length > 0) {
      setMentionIndex(lastAtIdx);
      setFilteredAgents(matches);

      // Calculate dropdown position (approximate)
      const textarea = inputRef.current;
      if (textarea) {
        const style = window.getComputedStyle(textarea);
        const lineHeight = parseInt(style.lineHeight) || 20;
        const lines = input.slice(0, lastAtIdx).split('\n').length;
        setSuggestionPos({
          top: lines * lineHeight + 8,
          left: 8,
        });
      }
    } else {
      setMentionIndex(-1);
      setFilteredAgents([]);
      setSuggestionPos(null);
    }
  }, [agents]);

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const newText = e.target.value;
    setText(newText);
    onDraftChange(currentTerminal, newText);
    updateMentions(newText);
  };

  const insertMention = useCallback((agentName: string) => {
    if (mentionIndex === -1) return;

    const before = text.slice(0, mentionIndex);
    const after = text.slice(mentionIndex);
    const afterAtWord = after.slice(1); // Skip the @
    const afterWord = afterAtWord.slice(afterAtWord.search(/\s|$/) || afterAtWord.length);

    const newText = `${before}@${agentName}${afterWord}`;
    setText(newText);
    onDraftChange(currentTerminal, newText);
    setMentionIndex(-1);
    setFilteredAgents([]);
    setSuggestionPos(null);

    // Refocus input
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [mentionIndex, text, currentTerminal, onDraftChange]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Ctrl+Enter or Cmd+Enter to send
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (text.trim()) {
        onSend(text);
        setText('');
        onDraftChange(currentTerminal, '');
        setMentionIndex(-1);
        setFilteredAgents([]);
      }
    }
    // Esc to close
    else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
    // Arrow keys to navigate suggestions
    else if (filteredAgents.length > 0 && e.key === 'ArrowDown') {
      e.preventDefault();
      // Placeholder for suggestion navigation
    } else if (filteredAgents.length > 0 && e.key === 'ArrowUp') {
      e.preventDefault();
      // Placeholder for suggestion navigation
    }
  };

  const handlePasteScreenshot = useCallback(async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const blob = item.getAsFile();
        if (blob) {
          const reader = new FileReader();
          reader.onload = () => {
            const base64 = (reader.result as string).split(',')[1];
            const imgTag = `[img:${base64}]`;
            const newText = text + (text.endsWith('\n') ? '' : '\n') + imgTag;
            setText(newText);
            onDraftChange(currentTerminal, newText);
          };
          reader.readAsDataURL(blob);
        }
      }
    }
  }, [text, currentTerminal, onDraftChange]);

  const handleChipClick = (action: string) => {
    const prefix = `/${action} `;
    const newText = text + (text.endsWith('\n') ? '' : '\n') + prefix;
    setText(newText);
    onDraftChange(currentTerminal, newText);
    inputRef.current?.focus();
  };

  if (!visible) return null;

  return (
    <div className="prompt-composer-overlay" onClick={onClose}>
      <div className="prompt-composer-modal" onClick={e => e.stopPropagation()}>
        <div className="composer-header">
          <span className="composer-title">Enviar mensagem</span>
          <button
            type="button"
            className="close-btn"
            onClick={onClose}
            aria-label="Fechar"
          >
            ×
          </button>
        </div>

        <div className="composer-body">
          <div className="input-wrapper">
            <textarea
              ref={inputRef}
              className="composer-input"
              placeholder="Digite sua mensagem... @mencione agentes ou use /comandos. Ctrl+Enter para enviar."
              value={text}
              onChange={handleInputChange}
              onKeyDown={handleKeyDown}
              onPaste={handlePasteScreenshot}
            />
            {suggestionPos && filteredAgents.length > 0 && (
              <div
                className="mention-dropdown"
                style={{
                  top: `${suggestionPos.top}px`,
                  left: `${suggestionPos.left}px`,
                }}
              >
                {filteredAgents.map((agent, idx) => (
                  <div
                    key={idx}
                    className="mention-item"
                    onClick={() => insertMention(agent.name)}
                  >
                    {agent.name}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="composer-chips">
            <button
              type="button"
              className="chip"
              onClick={() => handleChipClick('note')}
              title="Criar nova nota"
            >
              📝 New Note
            </button>
            <button
              type="button"
              className="chip"
              onClick={() => handleChipClick('terminal')}
              title="Criar novo terminal"
            >
              ⌨ New Terminal
            </button>
            <button
              type="button"
              className="chip"
              onClick={() => handleChipClick('portal')}
              title="Criar novo portal"
            >
              🌀 New Portal
            </button>
            <button
              type="button"
              className="chip paste-btn"
              onClick={() => {
                // Trigger paste from clipboard
                navigator.clipboard.read().then(items => {
                  for (const item of items) {
                    if (item.types.includes('image/png')) {
                      item.getType('image/png').then(blob => {
                        const reader = new FileReader();
                        reader.onload = () => {
                          const base64 = (reader.result as string).split(',')[1];
                          const imgTag = `[img:${base64}]`;
                          const newText = text + (text.endsWith('\n') ? '' : '\n') + imgTag;
                          setText(newText);
                          onDraftChange(currentTerminal, newText);
                        };
                        reader.readAsDataURL(blob);
                      });
                    }
                  }
                }).catch(() => {
                  // Fallback: user can paste with Ctrl+V directly
                });
              }}
              title="Colar screenshot"
            >
              📎 Paste
            </button>
          </div>
        </div>

        <div className="composer-footer">
          <div className="hint">Ctrl+Enter para enviar · Esc para fechar</div>
          <button
            type="button"
            className="send-btn"
            onClick={() => {
              if (text.trim()) {
                onSend(text);
                setText('');
                onDraftChange(currentTerminal, '');
              }
            }}
            disabled={!text.trim()}
          >
            Enviar
          </button>
        </div>
      </div>
    </div>
  );
}
