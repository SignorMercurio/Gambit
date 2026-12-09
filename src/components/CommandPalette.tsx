import { useEffect, useRef, useState } from 'react';
import { KEYS, formatKeys, matchCommands, shortcutOf, type Command } from '../lib/palette';

const listId = 'palette-list';
const rowId = (i: number) => `palette-row-${i}`;

export function CommandPalette({
  commands,
  intent,
  onClose,
}: {
  commands: readonly Command[];
  intent: (query: string) => Command | null;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const typed = intent(query);
  const matched = matchCommands(commands, query);
  const rows = typed ? [typed, ...matched] : matched;
  const at = Math.min(cursor, rows.length - 1);

  useEffect(() => {
    document.getElementById(rowId(at))?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  const run = (command: Command) => {
    dialogRef.current?.close();
    command.run();
  };

  return (
    <dialog
      ref={dialogRef}
      className="palette"
      aria-label="Command palette"
      onClose={onClose}
      onKeyDown={(e) => {
        if (shortcutOf(e) !== KEYS.palette) return;
        e.preventDefault();
        e.currentTarget.close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) e.currentTarget.close();
      }}
    >
      <input
        className="palette-input"
        role="combobox"
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={rows.length > 0 ? rowId(at) : undefined}
        aria-label="Command, time, or line"
        placeholder="Run a command, or go to 1:23 or L12"
        spellCheck={false}
        autoComplete="off"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setCursor(0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (rows.length > 0) {
              setCursor((at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
            }
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (rows[at]) run(rows[at]);
          }
        }}
      />
      <ul className="palette-list" id={listId} role="listbox" aria-label="Commands">
        {rows.map((command, i) => (
          <li
            key={command.title}
            id={rowId(i)}
            role="option"
            aria-selected={i === at}
            className="palette-row"
            onPointerMove={() => setCursor(i)}
            onClick={() => run(command)}
          >
            <span>{command.title}</span>
            {command.keys && <kbd>{formatKeys(command.keys)}</kbd>}
          </li>
        ))}
        {rows.length === 0 && <li className="palette-empty">No command matches “{query.trim()}”</li>}
      </ul>
    </dialog>
  );
}
