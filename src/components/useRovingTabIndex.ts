import { useCallback, useMemo, useRef } from 'react';

export function syncRovingTabStops<T extends { tabIndex: number }>(
  controls: T[],
  cursor: number,
): number {
  if (controls.length === 0) return 0;
  const current = Math.min(Math.max(0, cursor), controls.length - 1);
  controls.forEach((control, i) => {
    const tabIndex = i === current ? 0 : -1;
    if (control.tabIndex !== tabIndex) control.tabIndex = tabIndex;
  });
  return current;
}

export function useRovingTabIndex<T extends HTMLElement>(selector: string) {
  const cursorRef = useRef(0);
  const containerRef = useRef<T | null>(null);

  const controls = useCallback(
    (): HTMLElement[] =>
      containerRef.current
        ? Array.from(containerRef.current.querySelectorAll<HTMLElement>(selector))
        : [],
    [containerRef, selector],
  );

  const observerRef = useRef<MutationObserver | null>(null);
  const attach = useCallback(
    (node: T | null) => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      containerRef.current = node;
      if (!node) return;
      const sweep = () => {
        cursorRef.current = syncRovingTabStops(controls(), cursorRef.current);
      };
      sweep();
      const observer = new MutationObserver(sweep);
      observer.observe(node, { childList: true, subtree: true });
      observerRef.current = observer;
    },
    [containerRef, controls],
  );

  const onFocus = useCallback(
    (e: React.FocusEvent) => {
      if (!(e.target instanceof HTMLElement) || !e.target.matches(selector)) return;
      const els = controls();
      const nextCursor = els.indexOf(e.target);
      cursorRef.current = syncRovingTabStops(els, nextCursor);
    },
    [controls, selector],
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!(e.target instanceof HTMLElement) || !e.target.matches(selector)) return;
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const els = controls();
      const cur = els.indexOf(e.target);
      let next: number;
      if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = els.length - 1;
      else if (e.key === 'ArrowLeft') next = Math.max(0, cur - 1);
      else next = Math.min(els.length - 1, cur + 1);
      els[next].focus();
    },
    [controls, selector],
  );

  return useMemo(
    () => ({ ref: attach, onFocus, onKeyDown }),
    [attach, onFocus, onKeyDown],
  );
}
