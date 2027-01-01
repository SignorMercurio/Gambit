import * as Chess from './chess';
import type { MindWorld } from './mind';
import { lastEventIndexAt } from './timeline';
import type { ErrorEvent, MoveAnnotation, ParsedEvent, TimelineEvent } from './timeline';
import { isValidScriptTimestamp } from './playback';

export type PiecePos = {
  f: number;
  r: number;
  type: Chess.PieceType;
  side: Chess.Side;
  moveFromF?: number;
  moveFromR?: number;
  moveT?: number;
  restoredAt?: number;
} & (
  | { captured: true; capturedAt: number; capturedBy: MoveSquares }
  | { captured?: false; capturedAt?: undefined; capturedBy?: undefined }
);

export type Positions = Record<string, PiecePos>;
type BoardSetup = { positions: Positions; chessState: Chess.GameState };
export type MoveSquares = { fromF: number; fromR: number; toF: number; toR: number };
export type LastMove = MoveSquares & {
  t: number;
  annotation?: MoveAnnotation;
};
const lastMoveAt = (move: Chess.Move, t: number, annotation?: MoveAnnotation): LastMove => ({
  fromF: move.from[0],
  fromR: move.from[1],
  toF: move.to[0],
  toR: move.to[1],
  t,
  annotation,
});

export type BoardHighlight = { sq: string; t: number; line: number; pinned?: boolean };
export type BoardArrow = { from: string; to: string; t: number; line: number; pinned?: boolean };
export type CaptureFlash = { f: number; r: number; t: number; id: string; by: MoveSquares };
export type BoardCheck = { sq: string; t: number };

export const BOARD_OVERLAY_LIFETIME = {
  highlight: 2.5,
  arrow: 2.5,
  captureFlash: 0.5,
} as const;

const shownAt = (overlay: { t: number; pinned?: boolean }, time: number, lifetime: number) =>
  time >= overlay.t && (overlay.pinned || time - overlay.t < lifetime);

export const visibleHighlight = (highlights: BoardHighlight[], sq: string, time: number) =>
  highlights.find((h) => h.sq === sq && shownAt(h, time, BOARD_OVERLAY_LIFETIME.highlight));

export const visibleArrow = (arrows: BoardArrow[], from: string, to: string, time: number) =>
  arrows.find((a) => a.from === from && a.to === to && shownAt(a, time, BOARD_OVERLAY_LIFETIME.arrow));

export const MAX_LIVE_ARROWS = 128;
export const REPLAY_STEP_SECONDS = 0.5;

type WorldSnapshot = {
  positions: Positions;
  chessState: Chess.GameState;
  lastMove: LastMove | null;
  previousMove: LastMove | null;
  lastBrilliant: LastMove | null;
  highlights: BoardHighlight[];
  arrows: BoardArrow[];
  lastCapture: CaptureFlash | null;
  check: BoardCheck | null;
  mind: MindWorld | null;
  revealedAt: number;
  branchDepth: number;
};

export type StructureSnapshot = Pick<WorldSnapshot, 'chessState' | 'branchDepth'>;

export type WorldBuild = {
  snapshots: WorldSnapshot[];
  scriptErrors: ErrorEvent[];
  rejectedEventIndexes: ReadonlySet<number>;
  replayFrames: ReplayFrame[];
  replaySequences: ReadonlyMap<number, ReplaySequence>;
  visualEndTime: number;
};

type ReplayState = Pick<
  WorldSnapshot,
  'positions' | 'chessState' | 'lastMove' | 'lastBrilliant' | 'lastCapture' | 'check'
>;
type ReplayFrame = {
  sourceEventIndex: number;
  state: ReplayState;
};

type ReplaySequence = {
  start: number;
  end: number;
  step: number;
  moveCount: number;
  line: number;
  before: LastMove | null;
};

type WorldFrame = {
  snapshot: WorldSnapshot;
  replaySourceEventIndex: number | null;
};

function replayTime(sequence: Pick<ReplaySequence, 'start' | 'step'>, ordinal: number): number {
  return sequence.start + (ordinal * Math.round(sequence.step * 10)) / 10;
}

function beforeReplayTime(a: number, b: number): boolean {
  return b - a > 2 * Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b));
}

function replaySnapshot(frames: ReplayFrame[], index: number, sequence: ReplaySequence): WorldSnapshot {
  const at = (ordinal: number) => replayTime(sequence, ordinal);
  const retimed = (move: LastMove | null) => move && { ...move, t: at(move.t) };
  const { state } = frames[index];
  const positions: Positions = {};
  for (const [id, piece] of Object.entries(state.positions)) {
    const timed: PiecePos = {
      ...piece,
      ...(piece.moveT == null ? {} : { moveT: at(piece.moveT) }),
    };
    if (timed.captured) timed.capturedAt = at(timed.capturedAt);
    positions[id] = timed;
  }
  return {
    positions,
    chessState: state.chessState,
    lastMove: retimed(state.lastMove),
    previousMove: index > 0 ? retimed(frames[index - 1].state.lastMove) : sequence.before,
    lastBrilliant: retimed(state.lastBrilliant),
    lastCapture: state.lastCapture && {
      ...state.lastCapture,
      t: at(state.lastCapture.t),
      id: `replay-${sequence.line}-${state.lastCapture.id}`,
    },
    check: state.check && { ...state.check, t: at(state.check.t) },
    highlights: [],
    arrows: [],
    mind: null,
    revealedAt: Number.NEGATIVE_INFINITY,
    branchDepth: 0,
  };
}

const REPLAY_FRAME_CACHE = new WeakMap<WorldBuild, {
  sequence: ReplaySequence;
  index: number;
  frame: WorldFrame;
}>();

export function worldFrameAtTime(
  build: WorldBuild,
  events: TimelineEvent[],
  time: number,
): WorldFrame {
  return worldFrameAt(build, lastEventIndexAt(events, time), time);
}

export function worldFrameAt(
  build: WorldBuild,
  reachedEventIndex: number,
  time: number,
): WorldFrame {
  const sequence = build.replaySequences.get(reachedEventIndex);
  if (!sequence || !beforeReplayTime(time, sequence.end)) {
    return {
      snapshot: build.snapshots[reachedEventIndex + 1],
      replaySourceEventIndex: null,
    };
  }
  let lo = 0;
  let hi = sequence.moveCount;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (beforeReplayTime(replayTime(sequence, mid), time)) lo = mid + 1;
    else hi = mid;
  }
  const index = Math.max(0, lo - 1);
  const cached = REPLAY_FRAME_CACHE.get(build);
  if (cached?.sequence === sequence && cached.index === index) return cached.frame;
  const frame: WorldFrame = {
    snapshot: replaySnapshot(build.replayFrames, index, sequence),
    replaySourceEventIndex: build.replayFrames[index].sourceEventIndex,
  };
  REPLAY_FRAME_CACHE.set(build, { sequence, index, frame });
  return frame;
}

function positionsFromBoard(board: Chess.Board): Positions {
  const positions: Positions = {};
  let id = 0;
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const piece = board[r][f];
      if (!piece) continue;
      positions[`${piece.side}-${piece.type}-${id++}`] = {
        f,
        r,
        type: piece.type,
        side: piece.side,
      };
    }
  }
  return positions;
}

function setupFromValidFen(fen: string): BoardSetup {
  const chessState = Chess.stateFromFEN(fen);
  return { chessState, positions: positionsFromBoard(Chess.board(chessState)) };
}

const STANDARD_SETUP = setupFromValidFen(Chess.STARTING_FEN);

export function setupFromFen(fenText: string): BoardSetup & { error: string | null } {
  try {
    return {
      ...setupFromValidFen(fenText.trim() ? fenText : Chess.STARTING_FEN),
      error: null,
    };
  } catch (error) {
    return {
      ...STANDARD_SETUP,
      error: error instanceof Error ? error.message : 'Invalid FEN',
    };
  }
}

function pruneExpired<T extends { t: number; pinned?: boolean }>(
  overlays: T[],
  time: number,
  lifetime: number,
): T[] {
  const firstExpired = overlays.findIndex(
    (overlay) => !overlay.pinned && time - overlay.t >= lifetime,
  );
  if (firstExpired < 0) return overlays;
  return overlays.filter((overlay) => overlay.pinned || time - overlay.t < lifetime);
}

function mergeLatestByKey<T extends { pinned?: boolean }>(
  current: T[],
  incoming: T[],
  keyOf: (item: T) => string,
): T[] {
  if (incoming.length === 0) return current;
  let next = current;
  const indexes = new Map(current.map((item, index) => [keyOf(item), index]));
  for (const item of incoming) {
    const key = keyOf(item);
    const index = indexes.get(key);
    if (index == null) {
      if (next === current) next = [...current];
      indexes.set(key, next.length);
      next.push(item);
    } else if (!next[index].pinned || item.pinned) {
      if (next === current) next = [...current];
      next[index] = item;
    }
  }
  return next;
}

function movePosition(
  positions: Positions,
  move: Chess.Move,
  t: number,
): {
  positions: Positions;
  captureFlash: Omit<CaptureFlash, 'id'> | null;
  touched: string[];
} {
  const next = { ...positions };
  const [fromF, fromR] = move.from;
  const [toF, toR] = move.to;
  const touched = [Chess.idxToSq(fromF, fromR), Chess.idxToSq(toF, toR)];

  let moverId: string | null = null;
  for (const [id, piece] of Object.entries(next)) {
    if (!piece.captured && piece.f === fromF && piece.r === fromR) {
      moverId = id;
      break;
    }
  }

  let captureFlash: Omit<CaptureFlash, 'id'> | null = null;
  if (move.capture) {
    const capturedF = toF;
    const capturedR = move.enPassant ? fromR : toR;
    const by = { fromF, fromR, toF, toR };
    captureFlash = { f: capturedF, r: capturedR, t, by };
    touched.push(Chess.idxToSq(capturedF, capturedR));
    for (const [id, piece] of Object.entries(next)) {
      if (id === moverId) continue;
      if (!piece.captured && piece.f === capturedF && piece.r === capturedR) {
        next[id] = { ...piece, captured: true, capturedAt: t, capturedBy: by };
        break;
      }
    }
  }

  if (moverId) {
    next[moverId] = {
      ...next[moverId],
      f: toF,
      r: toR,
      type: move.promotion || next[moverId].type,
      moveFromF: fromF,
      moveFromR: fromR,
      moveT: t,
    };
  }

  if (move.castle) {
    const rookFromF = move.castle === 'K' ? 7 : 0;
    const rookToF = move.castle === 'K' ? 5 : 3;
    touched.push(Chess.idxToSq(rookFromF, toR), Chess.idxToSq(rookToF, toR));
    for (const [id, piece] of Object.entries(next)) {
      if (!piece.captured && piece.f === rookFromF && piece.r === toR && piece.type === 'r') {
        next[id] = {
          ...piece,
          f: rookToF,
          moveFromF: rookFromF,
          moveFromR: toR,
          moveT: t,
        };
        break;
      }
    }
  }

  return { positions: next, captureFlash, touched };
}

function glideRestoredPositions(departed: Positions, restored: Positions, t: number): Positions {
  const next: Positions = {};
  for (const [id, piece] of Object.entries(restored)) {
    const final = departed[id];
    if (!final || piece.captured) {
      next[id] = piece;
    } else if (final.captured) {
      next[id] = { ...piece, restoredAt: t };
    } else if (final.f !== piece.f || final.r !== piece.r) {
      next[id] = { ...piece, moveFromF: final.f, moveFromR: final.r, moveT: t };
    } else {
      next[id] = piece;
    }
  }
  return next;
}

export function buildWorld(events: TimelineEvent[], initialSetup: BoardSetup): WorldBuild {
  type BranchSnapshot = { entry: WorldSnapshot; setupEpoch: number; event: ParsedEvent };

  const checkAt = (state: Chess.GameState, t: number): BoardCheck | null =>
    state.check ? { sq: state.check, t } : null;

  let w: WorldSnapshot = {
    positions: initialSetup.positions,
    chessState: initialSetup.chessState,
    lastMove: null,
    previousMove: null,
    lastBrilliant: null,
    highlights: [],
    arrows: [],
    lastCapture: null,
    check: checkAt(initialSetup.chessState, 0),
    mind: null,
    revealedAt: Number.NEGATIVE_INFINITY,
    branchDepth: 0,
  };
  let setupEpoch = -1;

  const snapshots: WorldSnapshot[] = [];
  const scriptErrors: ErrorEvent[] = [];
  const rejectedEventIndexes = new Set<number>();
  const branchStack: BranchSnapshot[] = [];
  const hasReplay = events.some((event) => event.kind === 'replay');
  const replaySequences = new Map<number, ReplaySequence>();
  const replayFrames: ReplayFrame[] = [];
  const replayOrigin = (): ReplayState => ({
    positions: w.positions,
    chessState: w.chessState,
    lastMove: null,
    lastBrilliant: null,
    lastCapture: null,
    check: checkAt(w.chessState, replayFrames.length),
  });
  let replayState = replayOrigin();
  let visualEndTime = events[events.length - 1]?.t ?? 0;

  const noteError = (event: ParsedEvent, error: string) => {
    scriptErrors.push({ t: event.t, error, line: event.line, raw: event.raw });
  };

  const reject = (eventIndex: number, event: ParsedEvent, error: string) => {
    rejectedEventIndexes.add(eventIndex);
    noteError(event, error);
  };

  const touch = (t: number, ...squares: (string | null | undefined)[]) => {
    if (!w.mind) return;
    const touches = new Map(w.mind.touches);
    for (const square of squares) if (square) touches.set(square, t);
    w.mind = { since: w.mind.since, touches, held: w.mind.held };
  };

  const nameMove = (t: number, ...squares: (string | null | undefined)[]) => {
    if (!w.mind) return;
    touch(t, ...w.mind.held, ...squares);
    const held = new Set<string>();
    for (const square of squares) if (square) held.add(square);
    w.mind = { since: w.mind.since, touches: w.mind.touches, held };
  };

  const applySetup = (setup: BoardSetup, event: ParsedEvent, eventIndex: number) => {
    w.positions = setup.positions;
    w.chessState = setup.chessState;
    w.lastMove = null;
    w.previousMove = null;
    w.lastBrilliant = null;
    w.highlights = [];
    w.arrows = [];
    w.lastCapture = null;
    w.check = checkAt(w.chessState, event.t);
    setupEpoch = eventIndex;
    if (w.mind) w.mind = { since: w.mind.since, touches: new Map(), held: new Set() };
    if (hasReplay && branchStack.length === 0) replayState = replayOrigin();
  };

  const pruneOverlays = (t: number) => {
    w.highlights = pruneExpired(w.highlights, t, BOARD_OVERLAY_LIFETIME.highlight);
    w.arrows = pruneExpired(w.arrows, t, BOARD_OVERLAY_LIFETIME.arrow);
  };

  const applyReplay = (eventIndex: number, event: Extract<ParsedEvent, { kind: 'replay' }>) => {
    if (branchStack.length > 0) {
      reject(eventIndex, event, 'Replay is only available on the main line');
      return;
    }
    if (w.mind) {
      reject(eventIndex, event, 'Replay requires reveal before replaying the board');
      return;
    }
    const moveCount = replayFrames.length;
    if (moveCount === 0) {
      reject(eventIndex, event, 'Replay requires at least one applied mainline move');
      return;
    }
    const step = event.step ?? REPLAY_STEP_SECONDS;
    const replayDuration = replayTime({ start: 0, step }, moveCount);
    const end = event.t + replayDuration;
    if (!isValidScriptTimestamp(end)) {
      reject(eventIndex, event, 'Replay exceeds the maximum playback time');
      return;
    }
    let nextIndex = eventIndex + 1;
    while (events[nextIndex] && 'untimed' in events[nextIndex]) nextIndex++;
    const nextEvent = events[nextIndex];
    if (nextEvent && beforeReplayTime(nextEvent.t, end)) {
      reject(
        eventIndex,
        event,
        `Replay needs ${replayDuration.toFixed(1)}s before the next event`,
      );
      return;
    }

    replayState = replayFrames[moveCount - 1].state;
    const sequence: ReplaySequence = {
      start: event.t, end, step, moveCount, line: event.line, before: w.lastMove,
    };
    w = replaySnapshot(replayFrames, moveCount - 1, sequence);
    replaySequences.set(eventIndex, sequence);
    visualEndTime = Math.max(visualEndTime, end);
  };

  snapshots.push({ ...w });

  for (let eventIndex = 0; eventIndex < events.length; eventIndex++) {
    const event = events[eventIndex];
    pruneOverlays(event.t);
    if ('error' in event) {
      scriptErrors.push(event);
      const replay = event.untimed && replaySequences.get(eventIndex - 1);
      if (replay) replaySequences.set(eventIndex, replay);
    } else {
      switch (event.kind) {
        case 'highlight':
          w.highlights = mergeLatestByKey(
            w.highlights,
            event.squares.map((sq) => ({ sq, t: event.t, line: event.line, pinned: event.pinned })),
            (highlight) => highlight.sq,
          );
          touch(event.t, ...event.squares);
          break;
        case 'arrow':
          if (
            w.arrows.length >= MAX_LIVE_ARROWS &&
            !w.arrows.some((arrow) => arrow.from === event.from && arrow.to === event.to)
          ) {
            reject(
              eventIndex,
              event,
              `Too many live arrows (maximum ${MAX_LIVE_ARROWS}); use cl before adding more`,
            );
            break;
          }
          w.arrows = mergeLatestByKey(
            w.arrows,
            [{ from: event.from, to: event.to, t: event.t, line: event.line, pinned: event.pinned }],
            (arrow) => `${arrow.from}-${arrow.to}`,
          );
          touch(event.t, event.from, event.to);
          break;
        case 'clear':
          touch(event.t, ...w.highlights.filter((highlight) => highlight.pinned).map((highlight) => highlight.sq));
          w.highlights = [];
          w.arrows = [];
          break;
        case 'reset':
          applySetup(initialSetup, event, eventIndex);
          break;
        case 'start':
          applySetup(STANDARD_SETUP, event, eventIndex);
          break;
        case 'fen': {
          const setup = setupFromFen(event.fen);
          if (setup.error) {
            reject(eventIndex, event, setup.error);
          } else {
            applySetup(setup, event, eventIndex);
          }
          break;
        }
        case 'branch':
          branchStack.push({ entry: { ...w }, setupEpoch, event });
          w.branchDepth = branchStack.length;
          break;
        case 'mainline': {
          const branch = branchStack.pop();
          if (!branch) {
            noteError(event, 'ml without matching br');
          } else {
            const departed = w.positions;
            const sameSetup = setupEpoch === branch.setupEpoch;
            w = { ...branch.entry };
            setupEpoch = branch.setupEpoch;
            if (sameSetup) w.positions = glideRestoredPositions(departed, w.positions, event.t);
            pruneOverlays(event.t);
          }
          break;
        }
        case 'mind':
          w.mind = {
            since: w.mind ? w.mind.since : event.t,
            touches: new Map(),
            held: new Set(),
          };
          break;
        case 'reveal':
          if (w.mind) {
            w.mind = null;
            w.revealedAt = event.t;
          }
          break;
        case 'replay':
          applyReplay(eventIndex, event);
          break;
        case 'ask':
          visualEndTime = Math.max(visualEndTime, event.t + event.seconds);
          break;
        case 'move': {
          const played = Chess.playSAN(event.san, w.chessState);
          if (!played) {
            reject(eventIndex, event, `Invalid move: ${event.san}`);
            break;
          }
          const { move } = played;

          const moved = movePosition(w.positions, move, event.t);
          w.positions = moved.positions;
          w.chessState = played.next;
          if (w.check) touch(event.t, w.check.sq);
          w.check = checkAt(w.chessState, event.t);
          w.previousMove = w.lastMove;
          w.lastMove = lastMoveAt(move, event.t, event.annotation);
          if (event.annotation === 'brilliant') w.lastBrilliant = w.lastMove;
          if (moved.captureFlash) {
            w.lastCapture = { ...moved.captureFlash, id: String(event.line) };
          }
          nameMove(event.t, ...moved.touched, w.check?.sq);
          if (hasReplay && branchStack.length === 0) {
            const ordinal = replayFrames.length;
            const replayMove = movePosition(replayState.positions, move, ordinal);
            const lastMove = lastMoveAt(move, ordinal, event.annotation);
            replayState = {
              positions: replayMove.positions,
              chessState: w.chessState,
              check: checkAt(w.chessState, ordinal),
              lastMove,
              lastBrilliant: event.annotation === 'brilliant' ? lastMove : replayState.lastBrilliant,
              lastCapture: replayMove.captureFlash
                ? { ...replayMove.captureFlash, id: String(event.line) }
                : replayState.lastCapture,
            };
            replayFrames.push({ sourceEventIndex: eventIndex, state: replayState });
          }
          break;
        }
      }
    }

    snapshots.push({ ...w });
  }

  for (const branch of branchStack) {
    noteError(branch.event, 'br without matching ml');
  }

  return {
    snapshots,
    scriptErrors: scriptErrors.slice().sort((a, b) => a.line - b.line),
    rejectedEventIndexes,
    replayFrames,
    replaySequences,
    visualEndTime,
  };
}
