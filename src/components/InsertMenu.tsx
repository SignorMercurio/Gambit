import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useClockValue, type Clock } from '../lib/clock';
import {
  AUTHORED_ELSEWHERE_COMMANDS,
  INSERTABLE_COMMANDS,
  type CommandEntry,
} from '../lib/commands';
import { fmtTime } from '../lib/timeline';
import { markerColors } from '../lib/tokens';
import { useLatest } from './useLatest';
import { useRovingTabIndex } from './useRovingTabIndex';

export const TEXT_ENTRY_SELECTOR = 'input, textarea, [contenteditable="true"]';

function CommandFace({ command }: { command: CommandEntry }) {
  return (
    <>
      <span
        className="insert-dot"
        style={{ background: markerColors[command.kind] }}
        aria-hidden="true"
      />
      <span className="insert-token">{command.syntax ?? command.token}</span>
      <span className="insert-hint">{command.hint}</span>
    </>
  );
}

type InsertMenuProps = {
  onInsert: (body: string) => void;
  clock: Clock;
};

const ELSEWHERE_ROWS = AUTHORED_ELSEWHERE_COMMANDS.map((c) => (
  <li key={c.token} className="insert-row insert-row--ref">
    <div
      role="menuitem"
      aria-disabled="true"
      tabIndex={-1}
      aria-label={`${c.syntax ?? c.token}. ${c.hint} ${c.via}`}
      className="insert-item insert-item--static"
    >
      <CommandFace command={c} />
    </div>
    <span className="insert-via" aria-hidden="true">{c.via}</span>
  </li>
));

export function InsertMenu({ onInsert, clock }: InsertMenuProps) {
  const timeLabel = useClockValue(clock, (t) => fmtTime(t, 'always'));
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/') return;
      if (
        e.target instanceof HTMLElement &&
        e.target.closest(TEXT_ENTRY_SELECTOR)
      ) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const roving = useRovingTabIndex('.insert-item', {
    mirrorTo: panelRef,
    verticalArrows: true,
  });

  const close = useCallback(() => {
    setOpen(false);
    triggerRef.current?.focus();
  }, []);

  const insertRef = useLatest(onInsert);
  const handleInsert = useCallback(
    (body: string) => {
      insertRef.current(body);
      close();
    },
    [close],
  );

  const insertable = useMemo(
    () =>
      INSERTABLE_COMMANDS.map((c) => (
        <li key={c.token} className="insert-row">
          <button
            type="button"
            role="menuitem"
            className="insert-item"
            aria-label={`Insert ${c.syntax ?? c.token}. ${c.hint}`}
            onClick={() => handleInsert(c.token)}
          >
            <CommandFace command={c} />
          </button>
        </li>
      )),
    [handleInsert],
  );

  useEffect(() => {
    if (!open) return;
    panelRef.current?.querySelector<HTMLElement>('button.insert-item')?.focus();
  }, [open]);

  const [more, setMore] = useState(false);
  const measureMore = useCallback(() => {
    const el = panelRef.current;
    if (el) setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  }, []);
  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!open || !el) return;
    measureMore();
    const observer = new ResizeObserver(measureMore);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, measureMore]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  return (
    <div className="insert-dock">
      {open && (
        <div className="insert-panel">
          <div
            ref={roving.ref}
            className="insert-scroll"
            role="menu"
            aria-label="Insert a script command at the playhead"
            data-more={more || undefined}
            onScroll={measureMore}
            onFocus={roving.onFocus}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                close();
                return;
              }
              roving.onKeyDown(e);
            }}
          >
            <ul className="insert-list">{insertable}</ul>
            <p className="insert-group-label">Authored on the board, not from a menu</p>
            <ul className="insert-list">{ELSEWHERE_ROWS}</ul>
          </div>
        </div>
      )}
      <button
        ref={triggerRef}
        type="button"
        className="insert-trigger"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="insert-plus" aria-hidden="true">
          +
        </span>
        <span>Insert at {timeLabel}</span>
        <kbd className="insert-kbd" aria-hidden="true">
          /
        </kbd>
      </button>
    </div>
  );
}
