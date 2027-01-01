import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { DURATION, EASE, FADE_MS, FADE_OUT_MS } from '../lib/easing';
import {
  arrive,
  boxOf,
  fadeIn,
  ghostOut,
  hasBox,
  motionLevel,
  moveFrom,
  opacityOf,
  slideMark,
  type Box,
} from '../lib/motion';
import { ScrollArea } from './ScrollArea';
import { KEYS, formatKeys, matchCommands, shortcutOf, type Command } from '../lib/palette';

const listId = 'palette-list';
const rowId = (i: number) => `palette-row-${i}`;

const GROW_MS = DURATION.md;
const GROW_KEYS_MS = 180;
const SHRINK_MS = 200;
const SHRINK_KEYS_MS = DURATION.sm;
const ROW_MS = DURATION.sm;
const CURSOR_MS = 120;

type Leaving = { shell: HTMLElement; veil: HTMLElement };
let leaving: Leaving | null = null;

function triggerBox(trigger: Element | null): Box | null {
  const box = trigger && boxOf(trigger);
  return box && hasBox(box) ? box : null;
}

const growMs = (moving: Box | null, quick: boolean) =>
  moving ? (quick ? GROW_KEYS_MS : GROW_MS) : FADE_MS;
const shrinkMs = (moving: Box | null, quick: boolean) =>
  moving ? (quick ? SHRINK_KEYS_MS : SHRINK_MS) : FADE_OUT_MS;

function takeLeaving() {
  if (!leaving) return null;
  const { shell, veil } = leaving;
  leaving = null;
  const state = {
    box: boxOf(shell),
    shell: opacityOf(shell),
    content: shell.firstElementChild ? opacityOf(shell.firstElementChild) : 0,
    veil: opacityOf(veil),
  };
  shell.remove();
  veil.remove();
  return state;
}

function enter(dialog: HTMLDialogElement, quick: boolean, trigger: Element | null): void {
  const level = motionLevel();
  const ghost = takeLeaving();
  if (level === 'none') return;
  const from = level === 'full' ? (ghost?.box ?? triggerBox(trigger)) : null;
  const ms = growMs(from, quick);
  const shell = ghost?.shell ?? 0;
  if (from) {
    moveFrom(dialog, from, ms, { easing: EASE.out });
    fadeIn(dialog, ms * 0.2, shell);
    for (const child of dialog.children) arrive(child, ms, ghost?.content);
  } else {
    fadeIn(dialog, ms, shell);
  }
  dialog.animate({ opacity: [ghost?.veil ?? 0, 1] }, { duration: ms, easing: EASE.out, pseudoElement: '::backdrop' });
}

function leave(dialog: HTMLDialogElement, quick: boolean, trigger: Element | null): void {
  const level = motionLevel();
  if (level === 'none' || !dialog.open) {
    dialog.close();
    return;
  }
  takeLeaving();
  const box = boxOf(dialog);
  const width = dialog.offsetWidth;
  const height = dialog.offsetHeight;
  const to = level === 'full' ? triggerBox(trigger) : null;
  const ms = shrinkMs(to, quick);
  const shellOpacity = opacityOf(dialog);
  const contents = [...dialog.children].map((child) => opacityOf(child));
  const veilOpacity = opacityOf(dialog, '::backdrop');
  const scrollTop = dialog.querySelector('.palette-list')?.scrollTop ?? 0;

  const shell = dialog.cloneNode(true) as HTMLDialogElement;
  const typed = shell.querySelector('input');
  if (typed) typed.value = dialog.querySelector('input')?.value ?? '';
  for (const marked of shell.querySelectorAll('[id]')) marked.removeAttribute('id');
  Object.assign(shell.style, {
    position: 'fixed',
    left: `${box.left}px`,
    top: `${box.top}px`,
    right: 'auto',
    bottom: 'auto',
    width: `${width}px`,
    height: `${height}px`,
    maxHeight: 'none',
    margin: '0',
    zIndex: 'var(--z-palette)',
    pointerEvents: 'none',
    transformOrigin: '0 0',
    scale: `${box.width / width} ${box.height / height}`,
  });
  shell.inert = true;
  shell.setAttribute('aria-hidden', 'true');
  const veil = document.createElement('div');
  veil.className = 'palette-veil';
  document.body.append(veil, shell);
  const list = shell.querySelector('.palette-list');
  if (list) list.scrollTop = scrollTop;

  dialog.close();

  const hold = { duration: ms, fill: 'forwards' } as const;
  const exit = { ...hold, easing: EASE.in };
  if (to) {
    shell.animate(
      {
        translate: ['0px 0px', `${to.left - box.left}px ${to.top - box.top}px`],
        scale: [`${box.width / width} ${box.height / height}`, `${to.width / width} ${to.height / height}`],
      },
      exit,
    );
    [...shell.children].forEach((child, i) =>
      child.animate(
        [{ opacity: contents[i] ?? 0, easing: EASE.in }, { opacity: 0, offset: 0.25 }, { opacity: 0 }],
        hold,
      ),
    );
  }
  const done = shell.animate(
    to
      ? [{ opacity: shellOpacity }, { opacity: shellOpacity, offset: 0.7, easing: EASE.in }, { opacity: 0 }]
      : [{ opacity: shellOpacity, easing: EASE.in }, { opacity: 0 }],
    hold,
  );
  veil.animate({ opacity: [veilOpacity, 0] }, exit);
  const mine = (leaving = { shell, veil });
  const clear = () => {
    shell.remove();
    veil.remove();
    if (leaving === mine) leaving = null;
  };
  done.finished.then(clear, clear);
}

export function CommandPalette({
  commands,
  intent,
  quick,
  trigger,
  onClose,
}: {
  commands: readonly Command[];
  intent: (query: string) => Command | null;
  quick: boolean;
  trigger: RefObject<Element | null>;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const seen = useRef<Map<string, { el: Element; box: Box }> | null>(null);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || dialog.open) return;
    dialog.showModal();
    enter(dialog, quick, trigger.current);
  }, [quick, trigger]);

  const typed = intent(query);
  const matched = matchCommands(commands, query);
  const rows = typed ? [typed, ...matched] : matched;
  const at = Math.min(cursor, rows.length - 1);

  useLayoutEffect(() => {
    document.getElementById(rowId(at))?.scrollIntoView({ block: 'nearest' });
  }, [at]);

  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = null;
    const list = listRef.current;
    const dialog = dialogRef.current;
    if (!list || !dialog) return;
    slideMark(list, list.querySelector('[aria-selected="true"]'), { duration: before ? 0 : CURSOR_MS });
    if (!before || motionLevel() !== 'full') return;
    const items = list.querySelectorAll('.palette-row');
    rows.forEach((row, i) => {
      const was = before.get(row.title);
      before.delete(row.title);
      if (was) moveFrom(items[i], was.box, ROW_MS);
      else fadeIn(items[i], ROW_MS);
    });
    const frame = boxOf(list);
    const shell = boxOf(dialog);
    for (const { el, box } of before.values()) {
      if (el.isConnected || box.top < frame.top || box.top + box.height > frame.top + frame.height) continue;
      el.removeAttribute('aria-selected');
      el.removeAttribute('role');
      ghostOut(
        el as HTMLElement,
        { ...box, left: box.left - shell.left - dialog.clientLeft, top: box.top - shell.top - dialog.clientTop },
        1,
        dialog,
        'absolute',
      );
    }
  });

  const snapshotRows = () => {
    const items = listRef.current?.querySelectorAll('.palette-row');
    if (!items) return;
    seen.current = new Map(rows.map((row, i) => [row.title, { el: items[i], box: boxOf(items[i]) }]));
  };

  const dismiss = (viaKeys: boolean) => {
    if (dialogRef.current) leave(dialogRef.current, viaKeys, trigger.current);
  };
  const run = (command: Command, viaKeys: boolean) => {
    dismiss(viaKeys);
    command.run();
  };

  return (
    <dialog
      ref={dialogRef}
      className="palette"
      aria-label="Command palette"
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        dismiss(true);
      }}
      onKeyDown={(e) => {
        if (shortcutOf(e) !== KEYS.palette) return;
        e.preventDefault();
        dismiss(true);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) dismiss(false);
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
          snapshotRows();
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
            if (rows[at]) run(rows[at], true);
          }
        }}
      />
      <ScrollArea className="palette-body" view={listRef}>
        <ul className="palette-list scroll-view" id={listId} ref={listRef} role="listbox" aria-label="Commands">
          {rows.map((command, i) => (
            <li
              key={command.title}
              id={rowId(i)}
              role="option"
              aria-selected={i === at}
              className="palette-row"
              onPointerMove={() => setCursor(i)}
              onClick={() => run(command, false)}
            >
              <span className="truncate">{command.title}</span>
              {command.keys && <kbd>{formatKeys(command.keys)}</kbd>}
            </li>
          ))}
          {rows.length === 0 && <li className="palette-empty">No command matches “{query.trim()}”</li>}
        </ul>
      </ScrollArea>
    </dialog>
  );
}
