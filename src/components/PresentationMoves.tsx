import { memo, useEffect, useMemo, useRef } from 'react';
import type { StructureSnapshot } from '../lib/world';
import {
  splitSanAnnotation,
  type TimelineEvent,
} from '../lib/timeline';
import { glideTo } from '../lib/motion';
import { ScrollArea } from './ScrollArea';
import { useSlidingMark } from './useSlidingMark';

const SCROLL_MS = 200;

type PresMove = { i: number; text: string };
type PresRow = { num: number; white: PresMove | null; black: PresMove | null };

function scrollEviIntoView(container: HTMLElement, evi: number): void {
  const el = container.querySelector<HTMLElement>(`[data-evi="${evi}"]`);
  if (!el) return;
  const cRect = container.getBoundingClientRect();
  const eRect = el.getBoundingClientRect();
  if (eRect.top < cRect.top) {
    glideTo(container, { top: container.scrollTop + eRect.top - cRect.top }, SCROLL_MS);
  } else if (eRect.bottom > cRect.bottom) {
    glideTo(container, { top: container.scrollTop + eRect.bottom - cRect.bottom }, SCROLL_MS);
  }
}

export function buildMainline(
  events: TimelineEvent[],
  snapshots: readonly StructureSnapshot[],
  rejectedEventIndexes: ReadonlySet<number>,
): { rows: PresRow[]; cursorByEvent: number[] } {
  const rows: PresRow[] = [];
  const cursorByEvent: number[] = [];
  let row: PresRow | null = null;
  let cursor = -1;
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    if (!('error' in event) && snapshots[i].branchDepth === 0 && !rejectedEventIndexes.has(i)) {
      if (event.kind === 'reset' || event.kind === 'start' || event.kind === 'fen') {
        row = null;
        cursor = -1;
      } else if (event.kind === 'move') {
        const st = snapshots[i].chessState;
        const { text } = splitSanAnnotation(event.san);
        const mv: PresMove = { i, text };
        if (st.turn === 'w') {
          row = { num: st.fullmove, white: mv, black: null };
          rows.push(row);
        } else if (row) {
          row.black = mv;
          row = null;
        } else {
          rows.push({ num: st.fullmove, white: null, black: mv });
        }
        cursor = i;
      }
    }
    cursorByEvent.push(cursor);
  }
  return { rows, cursorByEvent };
}

type PresentationMovesProps = {
  events: TimelineEvent[];
  snapshots: readonly StructureSnapshot[];
  reachedEventIndex: number;
  rejectedEventIndexes: ReadonlySet<number>;
};

export const PresentationMoves = memo(function PresentationMoves({
  events,
  snapshots,
  reachedEventIndex,
  rejectedEventIndexes,
}: PresentationMovesProps) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const { rows, cursorByEvent } = useMemo(
    () => buildMainline(events, snapshots, rejectedEventIndexes),
    [events, snapshots, rejectedEventIndexes],
  );

  const cursor = cursorByEvent[reachedEventIndex] ?? -1;

  useEffect(() => scrollEviIntoView(listRef.current!, cursor), [cursor]);
  useSlidingMark(listRef, '.present-mv.current', 200);

  const moveClass = (m: PresMove | null) => {
    if (!m || m.i > reachedEventIndex) return 'present-mv';
    return m.i === cursor ? 'present-mv current' : 'present-mv past';
  };

  return (
    <aside className="present-moves" aria-label="Moves">
      <ScrollArea className="present-moves-body" view={listRef}>
        <div className="present-moves-scroll scroll-view" ref={listRef}>
          {rows.map((r, ri) => (
            <div key={ri} className="present-row">
              <span className="present-num">{r.num}.</span>
              <span className={moveClass(r.white)} data-evi={r.white?.i}>
                {r.white ? r.white.text : '…'}
              </span>
              <span className={moveClass(r.black)} data-evi={r.black?.i}>
                {r.black ? r.black.text : ''}
              </span>
            </div>
          ))}
        </div>
      </ScrollArea>
    </aside>
  );
});
