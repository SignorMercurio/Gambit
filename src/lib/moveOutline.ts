import type { TimelineEvent } from './timeline';
import type { StructureSnapshot } from './world';

export function markLabel(e: TimelineEvent): string {
  if ('error' in e) return `L${e.line}`;
  const pin = 'pinned' in e && e.pinned ? ' pin' : '';
  switch (e.kind) {
    case 'highlight':
      return e.squares.join(' ') + pin;
    case 'arrow':
      return `${e.from}→${e.to}${pin}`;
    case 'replay':
      return e.step != null ? `replay ${e.step}s` : 'replay';
    case 'ask':
      return e.text;
    case 'mainline':
      return 'ml';
    default:
      return e.kind;
  }
}

export type OutlineCell = { move: number; marks: number[] };
type OutlineRow = { num: number; white: OutlineCell | null; black: OutlineCell | null };

export type FlowItem =
  | { type: 'mark'; i: number }
  | { type: 'move'; i: number; number: string | null }
  | { type: 'open'; i: number }
  | { type: 'close'; i: number }
  | { type: 'return'; i: number };

export type OutlineBlock =
  | { type: 'rows'; rows: OutlineRow[] }
  | { type: 'marks'; marks: number[] }
  | { type: 'variation'; head: number; lines: number[]; items: FlowItem[] }
  | { type: 'error'; i: number }
  | { type: 'divider'; i: number };

export function buildMoveOutline(
  events: readonly TimelineEvent[],
  snapshots: readonly StructureSnapshot[],
): OutlineBlock[] {
  const blocks: OutlineBlock[] = [];
  let rows: OutlineRow[] = [];
  let row: OutlineRow | null = null;
  let marks: number[] = [];
  let flow: Extract<OutlineBlock, { type: 'variation' }> | null = null;
  let flowInterrupted = true;

  const closeRow = () => {
    if (row) rows.push(row);
    row = null;
  };
  const flushRows = () => {
    closeRow();
    if (rows.length) blocks.push({ type: 'rows', rows });
    rows = [];
  };
  const flushMarks = () => {
    if (marks.length) blocks.push({ type: 'marks', marks });
    marks = [];
  };
  const closeFlow = () => {
    if (flow) blocks.push(flow);
    flow = null;
  };

  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (flow) flow.lines.push(e.line);
    if ('error' in e) {
      if (flow) {
        flow.items.push({ type: 'mark', i });
      } else {
        flushRows();
        flushMarks();
        blocks.push({ type: 'error', i });
      }
      continue;
    }
    if (flow && e.kind !== 'move' && e.kind !== 'branch' && e.kind !== 'mainline') {
      flow.items.push({ type: 'mark', i });
      flowInterrupted = true;
      continue;
    }
    switch (e.kind) {
      case 'move': {
        const st = snapshots[i].chessState;
        if (flow) {
          const number =
            st.turn === 'w' || flowInterrupted
              ? `${st.fullmove}${st.turn === 'b' ? '…' : '.'}`
              : null;
          flow.items.push({ type: 'move', i, number });
          flowInterrupted = false;
        } else {
          flushMarks();
          const cell: OutlineCell = { move: i, marks: [] };
          if (st.turn === 'b' && row && !row.black) {
            row.black = cell;
          } else {
            closeRow();
            row =
              st.turn === 'w'
                ? { num: st.fullmove, white: cell, black: null }
                : { num: st.fullmove, white: null, black: cell };
          }
        }
        break;
      }
      case 'highlight':
      case 'arrow':
      case 'clear':
      case 'replay':
      case 'mind':
      case 'reveal':
      case 'ask': {
        const lastCell: OutlineCell | null = row && (row.black ?? row.white);
        (lastCell?.marks ?? marks).push(i);
        break;
      }
      case 'branch':
        if (flow) {
          flow.items.push({ type: 'open', i });
        } else {
          flushRows();
          flushMarks();
          flow = { type: 'variation', head: i, lines: [e.line], items: [] };
        }
        flowInterrupted = true;
        break;
      case 'mainline':
        if (!flow) {
          marks.push(i);
        } else if (snapshots[i].branchDepth === 1) {
          flow.items.push({ type: 'return', i });
          closeFlow();
        } else {
          flow.items.push({ type: 'close', i });
          flowInterrupted = true;
        }
        break;
      case 'reset':
      case 'start':
      case 'fen':
        flushRows();
        flushMarks();
        blocks.push({ type: 'divider', i });
        break;
    }
  }
  closeFlow();
  flushRows();
  flushMarks();
  return blocks;
}
