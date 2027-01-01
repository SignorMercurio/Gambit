import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import { BOARD_GESTURE_CLASS } from '../lib/boardExport';
import { Piece } from './Piece';
import { idxToSq, legalTargets, sqToIdx, type GameState } from '../lib/chess';
import {
  boardViewPosition,
  squareViewPosition,
  squareFromBoardView,
  type BoardOrientation,
  type BoardViewPosition,
} from '../lib/boardOrientation';
import {
  beginAnnotationGesture,
  beginMoveGesture,
  buttonBit,
  finishBoardGesture,
  type BoardGesture,
} from '../lib/boardGesture';
import {
  HALO_PUSH,
  MOVE_BADGE,
  MOVE_IMPACT,
  MOVE_LANDING,
  haloAt,
  arriving,
  leaving,
  overshoot,
  moveDuration,
  moveSpan,
  springSettle,
  timedProgress,
  type Halo,
} from '../lib/animation';
import {
  mindPieceStrength,
  mindRevealStrength,
  mindSink,
  type MindWorld,
} from '../lib/mind';
import { ANNOTATION_MARKS, type MoveAnnotation } from '../lib/timeline';
import {
  annotationColors,
  annotationInk,
  annotationSquareAlpha,
  brilliantHaloRings,
  fontUi,
  tokens,
} from '../lib/tokens';
import {
  BOARD_OVERLAY_LIFETIME,
  type BoardArrow,
  type BoardCheck,
  type BoardHighlight,
  type CaptureFlash,
  type LastMove,
  type MoveSquares,
  type PiecePos,
  type Positions,
} from '../lib/world';

const SQ = 100;
export const BOARD_SIZE = SQ * 8;
const HIGHLIGHT_FADE_IN = 0.16;
const HIGHLIGHT_POP = 0.3;
const TINT_FADE_IN = 0.16;
const LIFT_SCALE = 0.08;
const CAPTURE_SHRINK = 0.28;
const OVERLAY_FADE_OUT = 0.14;
const CAPTURE_FADE_OUT = 0.16;
const ARROW_DRAW_DURATION = 0.34;
const BADGE_IN_DURATION = 0.34;
const RESTORE_FADE_IN = 0.25;

type BoardProps = {
  boardRef: RefObject<HTMLDivElement>;
  positions: Positions;
  lastMove: LastMove | null;
  brilliant: LastMove | null;
  highlights: BoardHighlight[];
  arrows: BoardArrow[];
  captureFlash: CaptureFlash | null;
  check: BoardCheck | null;
  mind: MindWorld | null;
  revealedAt: number;
  time: number;
  orientation: BoardOrientation;
  interactive: boolean;
  chessState: GameState;
  onMoveGesture: (from: string, to: string) => void;
  onArrowGesture: (from: string, to: string) => void;
  onHighlightGesture: (sq: string) => void;
  onMoveRejected: (from: string) => void;
};

const BOARD_ARROW = {
  startInset: 18,
  endInset: 8,
  shaftHalf: 11,
  headHalf: 26,
  headLen: 36,
} as const;

type Seg = { x1: number; y1: number; ux: number; uy: number; len: number };

function elbowJoin(a: Seg, b: Seg, side: number, shaftHalf: number): [number, number] {
  return [b.x1 + side * shaftHalf * (a.uy + b.uy), b.y1 - side * shaftHalf * (a.ux + b.ux)];
}

const polyline = (pts: ReadonlyArray<readonly [number, number]>) =>
  'M' + pts.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' L');

function buildArrowPath(pts: Array<readonly [number, number]>): string {
  const { shaftHalf, headHalf, headLen } = BOARD_ARROW;
  const segs: Seg[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[i + 1];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 0.5) return '';
    segs.push({ x1, y1, ux: dx / len, uy: dy / len, len });
  }
  const last = segs[segs.length - 1];

  const tipX = last.x1 + last.ux * last.len;
  const tipY = last.y1 + last.uy * last.len;
  const hbX = tipX - last.ux * headLen;
  const hbY = tipY - last.uy * headLen;
  const s0 = segs[0];
  const out: Array<[number, number]> = [];

  out.push([s0.x1 + s0.uy * shaftHalf, s0.y1 - s0.ux * shaftHalf]);
  for (let i = 0; i < segs.length - 1; i++) out.push(elbowJoin(segs[i], segs[i + 1], 1, shaftHalf));
  out.push([hbX + last.uy * shaftHalf, hbY - last.ux * shaftHalf]);
  out.push([hbX + last.uy * headHalf, hbY - last.ux * headHalf]);
  out.push([tipX, tipY]);
  out.push([hbX - last.uy * headHalf, hbY + last.ux * headHalf]);
  out.push([hbX - last.uy * shaftHalf, hbY + last.ux * shaftHalf]);
  for (let i = segs.length - 2; i >= 0; i--) out.push(elbowJoin(segs[i], segs[i + 1], -1, shaftHalf));
  out.push([s0.x1 - s0.uy * shaftHalf, s0.y1 + s0.ux * shaftHalf]);

  return polyline(out) + 'Z';
}

function overlayOpacity(age: number, lifetime: number, pinned?: boolean): number {
  if (age < 0) return 0;
  if (age < HIGHLIGHT_FADE_IN) return arriving(age, HIGHLIGHT_FADE_IN);
  if (pinned) return 1;
  if (age >= lifetime) return 0;
  const remaining = lifetime - age;
  if (remaining < OVERLAY_FADE_OUT) return 1 - leaving(OVERLAY_FADE_OUT - remaining, OVERLAY_FADE_OUT);
  return 1;
}

function captureFade(t: number, by: MoveSquares, time: number) {
  const delay = moveSpan(by) * MOVE_IMPACT;
  return { age: time - t - delay, span: BOARD_OVERLAY_LIFETIME.captureFlash - delay };
}

export function pieceVisual(p: PiecePos, time: number) {
  let f = p.f;
  let r = p.r;
  let opacity = 1;
  let scale = 1;
  let lift = 0;
  let isMoving = false;

  if (p.moveT != null && p.moveFromF != null && p.moveFromR != null) {
    const age = time - p.moveT;
    const duration = moveDuration(p.f - p.moveFromF, p.r - p.moveFromR);
    if (age >= 0 && age < duration) {
      const settled = springSettle(age / duration);
      f = p.moveFromF + (p.f - p.moveFromF) * settled;
      r = p.moveFromR + (p.r - p.moveFromR) * settled;
      lift = Math.sin(settled * Math.PI);
      scale = 1 + lift * LIFT_SCALE;
      isMoving = true;
    }
  }

  if (!p.captured && p.restoredAt != null) {
    const age = time - p.restoredAt;
    if (age >= 0 && age < RESTORE_FADE_IN) {
      const eased = arriving(age, RESTORE_FADE_IN);
      opacity = eased;
      scale *= 0.82 + eased * 0.18;
    }
  }

  if (p.captured) {
    const fade = captureFade(p.capturedAt, p.capturedBy, time);
    const eased = leaving(fade.age, CAPTURE_FADE_OUT);
    opacity = 1 - eased;
    scale *= 1 - eased * CAPTURE_SHRINK;
  }

  return { f, r, opacity, scale, lift, isMoving };
}

function captureFlashVisual({ age, span }: ReturnType<typeof captureFade>) {
  const fadeIn = timedProgress(age, span * 0.28);
  const fadeOut = 1 - timedProgress(age - span * 0.28, span * 0.72);
  return {
    opacity: Math.min(fadeIn, fadeOut),
    scale: 0.45 + timedProgress(age, span) * 1.7,
  };
}

const viewCenter = (view: BoardViewPosition): [number, number] => [
  view.x * SQ + SQ / 2,
  view.y * SQ + SQ / 2,
];

function insetPoint(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  inset: number,
): [number, number] {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  return [x1 + ((x2 - x1) / len) * inset, y1 + ((y2 - y1) / len) * inset];
}

function arrowPoints(
  from: string,
  to: string,
  orientation: BoardOrientation,
): Array<readonly [number, number]> {
  const fromXY = sqToIdx(from);
  const toXY = sqToIdx(to);
  const [x1, y1] = viewCenter(squareViewPosition(from, orientation));
  const [x2, y2] = viewCenter(squareViewPosition(to, orientation));
  const df = toXY.f - fromXY.f;
  const dr = toXY.r - fromXY.r;
  const isKnight =
    (Math.abs(df) === 1 && Math.abs(dr) === 2) ||
    (Math.abs(df) === 2 && Math.abs(dr) === 1);

  if (isKnight) {
    const verticalFirst = Math.abs(dr) === 2;
    const elbowF = verticalFirst ? fromXY.f : toXY.f;
    const elbowR = verticalFirst ? toXY.r : fromXY.r;
    const [ex, ey] = viewCenter(boardViewPosition(elbowF, elbowR, orientation));
    const start = insetPoint(x1, y1, ex, ey, BOARD_ARROW.startInset);
    const end = insetPoint(x2, y2, ex, ey, BOARD_ARROW.endInset);
    return [start, [ex, ey], end];
  }

  return [
    insetPoint(x1, y1, x2, y2, BOARD_ARROW.startInset),
    insetPoint(x2, y2, x1, y1, BOARD_ARROW.endInset),
  ];
}

const isLightSquare = (f: number, r: number) => (f + r) % 2 === 1;
const lastMoveFill = (f: number, r: number) =>
  isLightSquare(f, r) ? tokens.boardLastMoveOnLight : tokens.boardLastMoveOnDark;
const coordInk = (isLight: boolean) => (isLight ? tokens.coordOnLight : tokens.coordOnDark);

type PaintedSquare = { f: number; r: number; fill: string; alpha: number };

export function lastMoveSquares(move: LastMove): [PaintedSquare, PaintedSquare] {
  const { fromF, fromR, toF, toR, annotation } = move;
  return [
    { f: fromF, r: fromR, fill: lastMoveFill(fromF, fromR), alpha: 1 },
    {
      f: toF,
      r: toR,
      ...(annotation
        ? {
            fill: annotationColors[annotation],
            alpha: annotationSquareAlpha[isLightSquare(toF, toR) ? 'onLight' : 'onDark'],
          }
        : { fill: lastMoveFill(toF, toR), alpha: 1 }),
    },
  ];
}

export function LastMoveRect({
  view,
  fill,
  opacity,
}: {
  view: BoardViewPosition;
  fill: string;
  opacity: number;
}) {
  return squareRect(view, fill, opacity);
}

const squareRect = (view: BoardViewPosition, fill: string, opacity: number) => (
  <rect x={view.x * SQ} y={view.y * SQ} width={SQ} height={SQ} fill={fill} opacity={opacity} />
);

export const BADGE_R = 23;
export const BADGE_EDGE_MARGIN = 4;

const GLYPH_WEIGHT = 700;
const BADGE_GLYPHS: Record<MoveAnnotation, { size: number; tracking: number }> = {
  brilliant: { size: 40, tracking: 2.5 },
  great: { size: 42, tracking: 0 },
  mistake: { size: 42, tracking: 0 },
  blunder: { size: 33, tracking: 0.5 },
};
const GLYPH_CAP_HEIGHT = 0.716;

export function badgeCenter(view: BoardViewPosition): [number, number] {
  const limit = BOARD_SIZE - BADGE_R - BADGE_EDGE_MARGIN;
  const floor = BADGE_R + BADGE_EDGE_MARGIN;
  return [Math.min((view.x + 1) * SQ, limit), Math.max(view.y * SQ, floor)];
}

export function BadgeDisc({
  annotation,
  cx,
  cy,
}: {
  annotation: MoveAnnotation;
  cx: number;
  cy: number;
}) {
  return <circle cx={cx} cy={cy} r={BADGE_R} fill={annotationColors[annotation]} />;
}

const HL_RING = 6;
const HL_RADIUS = 43;

export function HlRing({
  view,
  opacity = 1,
  scale = 1,
}: {
  view: BoardViewPosition;
  opacity?: number;
  scale?: number;
}) {
  const [cx, cy] = viewCenter(view);
  return (
    <circle
      cx={cx}
      cy={cy}
      r={HL_RADIUS}
      fill="none"
      stroke={tokens.boardHighlightRing}
      strokeWidth={HL_RING}
      opacity={opacity}
      transform={
        scale === 1
          ? undefined
          : `translate(${cx} ${cy}) scale(${scale}) translate(${-cx} ${-cy})`
      }
    />
  );
}

const SQUARES: { f: number; r: number; isLight: boolean }[] = [];
for (let r = 7; r >= 0; r--) {
  for (let f = 0; f < 8; f++) SQUARES.push({ f, r, isLight: isLightSquare(f, r) });
}

function coordLabels(orientation: BoardOrientation) {
  const bottomRank = orientation === 'white' ? 0 : 7;
  const leftFile = orientation === 'white' ? 0 : 7;
  return [
    ...Array.from({ length: 8 }, (_, x) => {
      const f = orientation === 'white' ? x : 7 - x;
      return {
        x: x * SQ + SQ - 7,
        y: 8 * SQ - 8,
        isLight: isLightSquare(f, bottomRank),
        text: String.fromCharCode(97 + f),
        anchor: 'end' as const,
      };
    }),
    ...Array.from({ length: 8 }, (_, y) => {
      const r = orientation === 'white' ? 7 - y : y;
      return {
        x: 6,
        y: y * SQ + 19,
        isLight: isLightSquare(leftFile, r),
        text: String(r + 1),
        anchor: 'start' as const,
      };
    }),
  ];
}

const BOARD_DEFS = (
  <defs>
    <radialGradient id="board-check-glow">
      <stop offset="0%" stopColor={tokens.boardCheckCenter} />
      <stop offset="55%" stopColor={tokens.boardCheckMid} />
      <stop offset="92%" stopColor={tokens.boardCheckEdge} />
    </radialGradient>
    <linearGradient id="board-sheen" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor={tokens.boardSheenLight} stopOpacity="0.14" />
      <stop offset="42%" stopColor={tokens.boardSheenLight} stopOpacity="0" />
      <stop offset="58%" stopColor={tokens.boardSheenShade} stopOpacity="0" />
      <stop offset="100%" stopColor={tokens.boardSheenShade} stopOpacity="0.05" />
    </linearGradient>
    <filter id="arrow-shadow" x="-10%" y="-10%" width="120%" height="120%">
      <feDropShadow dx="0" dy="1.5" stdDeviation="2" floodColor="#0f1525" floodOpacity="0.32" />
    </filter>
    <filter id="annotation-badge-shadow" x="-45%" y="-45%" width="190%" height="190%">
      <feDropShadow dx="0" dy="3" stdDeviation="3.5" floodColor="#0f1525" floodOpacity="0.7" />
    </filter>
  </defs>
);

const squareRects = (light: string, dark: string) => (
  <>
    {SQUARES.map(({ f, r, isLight }) => (
      <rect
        key={`${f}-${r}`}
        x={f * SQ}
        y={(7 - r) * SQ}
        width={SQ}
        height={SQ}
        fill={isLight ? light : dark}
      />
    ))}
  </>
);
const SQUARE_RECTS = squareRects(tokens.squareLight, tokens.squareDark);
const VOID_RECTS = squareRects(tokens.mindVoidLight, tokens.mindVoidDark);
const VOID_G = <g>{VOID_RECTS}</g>;

const coordTexts = (ink: string | null, orientation: BoardOrientation) => (
  <>
    {coordLabels(orientation).map((c, i) => (
      <text
        key={`coord-${i}`}
        x={c.x}
        y={c.y}
        fontFamily={fontUi}
        fontSize="15"
        fontWeight="650"
        textAnchor={c.anchor}
        fill={ink ?? coordInk(c.isLight)}
        opacity="0.9"
      >
        {c.text}
      </text>
    ))}
  </>
);
const coordSet = (orientation: BoardOrientation) => {
  const mind = coordTexts(tokens.mindCoordInk, orientation);
  return { lit: coordTexts(null, orientation), mind, mindG: <g>{mind}</g> };
};
const COORDS = { white: coordSet('white'), black: coordSet('black') };

const BOARD_LAYER_Z = {
  pieces: 1,
  overlay: 3,
  halo: 3,
  captureFlash: 4,
  badge: 5,
} as const;

const BOARD_LAYER_BASE_STYLE: CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  pointerEvents: 'none',
};
const BOARD_LAYER_STYLE: Record<number, CSSProperties> = Object.fromEntries(
  Object.values(BOARD_LAYER_Z).map((z) => [z, { ...BOARD_LAYER_BASE_STYLE, zIndex: z }]),
);

function BoardLayer({
  z,
  className,
  children,
}: {
  z?: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <svg
      className={className}
      viewBox={`0 0 ${BOARD_SIZE} ${BOARD_SIZE}`}
      aria-hidden="true"
      style={z === undefined ? BOARD_LAYER_BASE_STYLE : BOARD_LAYER_STYLE[z]}
    >
      {children}
    </svg>
  );
}

const HALO_LENS_ID = 'halo-lens';
const HALO_LENS_SPAN = BOARD_SIZE * Math.SQRT2;
const HALO_LENS_REST = '0.5 0.5';
const HALO_BLUE_TO_GRAY = '0 0 1 0 0  0 0 1 0 0  0 0 1 0 0  0 0 0 0 1';
const HALO_FIELD_PX = 256;
const HALO_EDGE_PX = 16;

function paintedUrl(size: number, paint: (x: number, y: number, pixel: Uint8ClampedArray, at: number) => void): string {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  if (!context) return '';
  const image = context.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) paint(x, y, image.data, (y * size + x) * 4);
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

let haloImages: { field: string; edge: string } | null = null;
function haloLensImages() {
  if (typeof document === 'undefined') return { field: '', edge: '' };
  return (haloImages ??= {
    field: paintedUrl(HALO_FIELD_PX, (x, y, pixel, at) => {
      const dx = ((x + 0.5) / HALO_FIELD_PX) * 2 - 1;
      const dy = ((y + 0.5) / HALO_FIELD_PX) * 2 - 1;
      const length = Math.hypot(dx, dy);
      pixel[at] = 127.5 + (127.5 * dx) / length;
      pixel[at + 1] = 127.5 + (127.5 * dy) / length;
      pixel[at + 2] = (255 * length) / Math.SQRT2;
      pixel[at + 3] = 255;
    }),
    edge: paintedUrl(HALO_EDGE_PX, (x, y, pixel, at) => {
      const inside = x > 0 && y > 0 && x < HALO_EDGE_PX - 1 && y < HALO_EDGE_PX - 1;
      pixel.fill(255, at, at + 3);
      pixel[at + 3] = inside ? 255 : 0;
    }),
  });
}

function HaloLens({ cx, cy, halo }: { cx: number; cy: number; halo: Halo | null }) {
  const images = haloLensImages();
  const table = halo ? halo.lens.map((value) => value.toFixed(4)).join(' ') : HALO_LENS_REST;
  const scale = halo ? (-2 * HALO_PUSH * halo.strength) / BOARD_SIZE : 0;
  return (
    <defs>
      <filter
        id={HALO_LENS_ID}
        x="0"
        y="0"
        width="1"
        height="1"
        primitiveUnits="objectBoundingBox"
        colorInterpolationFilters="sRGB"
      >
        <feImage
          href={images.field}
          x={cx / BOARD_SIZE - 1}
          y={cy / BOARD_SIZE - 1}
          width="2"
          height="2"
          preserveAspectRatio="none"
          result="field"
        />
        <feImage href={images.edge} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="edge" />
        <feColorMatrix in="field" type="matrix" values={HALO_BLUE_TO_GRAY} result="distance" />
        <feComponentTransfer in="distance" result="profile">
          <feFuncR type="table" tableValues={table} />
          <feFuncG type="table" tableValues={table} />
        </feComponentTransfer>
        <feComposite in="field" in2="profile" operator="arithmetic" k1="2" k2="-1" k3="-1" k4="1" result="push" />
        <feComposite in="push" in2="edge" operator="in" result="held" />
        <feFlood floodColor="rgb(50% 50% 50%)" result="still" />
        <feComposite in="held" in2="still" operator="over" result="map" />
        <feDisplacementMap in="SourceGraphic" in2="map" scale={scale} xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </defs>
  );
}

const UNBENT_STYLE: CSSProperties = { position: 'absolute', inset: 0 };
const BENT_STYLE: CSSProperties = { ...UNBENT_STYLE, filter: `url(#${HALO_LENS_ID})` };

function capturePointer(e: React.PointerEvent) {
  try {
    e.currentTarget.setPointerCapture(e.pointerId);
  } catch {
  }
}

function squareInk(sq: string): string {
  const { f, r } = sqToIdx(sq);
  return coordInk(isLightSquare(f, r));
}

function insetSquareMarker(sq: string, key: string, orientation: BoardOrientation) {
  const view = squareViewPosition(sq, orientation);
  return (
    <rect
      key={key}
      x={view.x * SQ + 4}
      y={view.y * SQ + 4}
      width={SQ - 8}
      height={SQ - 8}
      rx={8}
      fill="none"
      stroke={squareInk(sq)}
      strokeWidth={5}
      opacity={0.85}
    />
  );
}

export function GestureOverlay({
  gesture,
  positions,
  orientation,
}: {
  gesture: BoardGesture;
  positions: Positions;
  orientation: BoardOrientation;
}) {
  const occupied = useMemo(
    () =>
      new Set(
        Object.values(positions)
          .filter((p) => !p.captured)
          .map((p) => idxToSq(p.f, p.r)),
      ),
    [positions],
  );

  const body =
    gesture.kind === 'annotate' ? (
      gesture.over == null ? null : gesture.over !== gesture.from ? (
        <path
          d={buildArrowPath(arrowPoints(gesture.from, gesture.over, orientation))}
          fill={tokens.boardArrow}
          opacity={0.55}
        />
      ) : (
        <HlRing view={squareViewPosition(gesture.from, orientation)} opacity={0.5} />
      )
    ) : (
      <>
        {insetSquareMarker(gesture.from, 'from', orientation)}
        {[...gesture.targets].map((sq) => {
          const [cx, cy] = viewCenter(squareViewPosition(sq, orientation));
          return occupied.has(sq) ? (
            <circle key={sq} cx={cx} cy={cy} r={40} fill="none" stroke={squareInk(sq)} strokeWidth={7} opacity={0.5} />
          ) : (
            <circle key={sq} cx={cx} cy={cy} r={13} fill={squareInk(sq)} opacity={0.45} />
          );
        })}
        {gesture.over &&
          gesture.over !== gesture.from &&
          gesture.targets.has(gesture.over) &&
          insetSquareMarker(gesture.over, 'over', orientation)}
      </>
    );

  return (
    <BoardLayer z={BOARD_LAYER_Z.overlay} className={BOARD_GESTURE_CLASS}>
      {body}
    </BoardLayer>
  );
}

export function Board({
  boardRef,
  positions,
  lastMove,
  brilliant,
  highlights,
  arrows,
  captureFlash,
  check,
  mind,
  revealedAt,
  time,
  orientation,
  interactive,
  chessState,
  onMoveGesture,
  onArrowGesture,
  onHighlightGesture,
  onMoveRejected,
}: BoardProps) {
  const [gesture, setGesture] = useState<BoardGesture | null>(null);
  const [hoverGrab, setHoverGrab] = useState(false);
  const hoverSqRef = useRef<string | null>(null);
  const positionEntries = useMemo(() => Object.entries(positions), [positions]);
  const arrowShapes = useMemo(
    () =>
      arrows.map((arrow, index) => {
        const points = arrowPoints(arrow.from, arrow.to, orientation);
        return {
          arrow,
          d: buildArrowPath(points),
          guideD: polyline(points),
          maskId: `arrow-mask-${index}-${arrow.from}-${arrow.to}`,
        };
      }),
    [arrows, orientation],
  );

  useEffect(() => {
    if (interactive || !gesture) return;
    const board = boardRef.current;
    if (board?.hasPointerCapture(gesture.pointerId)) {
      board.releasePointerCapture(gesture.pointerId);
    }
    setGesture(null);
  }, [interactive, gesture]);

  useEffect(() => {
    hoverSqRef.current = null;
    setHoverGrab(false);
  }, [chessState, interactive]);

  const squareAtPointer = (e: React.PointerEvent): string | null => {
    const rect = boardRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return null;
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    if (x < 0 || x >= 1 || y < 0 || y >= 1) return null;
    return squareFromBoardView(Math.floor(x * 8), Math.floor(y * 8), orientation);
  };

  const onGesturePointerDown = (e: React.PointerEvent) => {
    if (!interactive || e.pointerType !== 'mouse') return;
    const downBit = buttonBit(e.button);
    if (gesture) {
      if (downBit !== gesture.buttonBit && (e.buttons & gesture.buttonBit) !== 0) return;
      setGesture(null);
    }
    const sq = squareAtPointer(e);
    if (!sq) return;
    const annotate = e.button === 2 || (e.button === 0 && e.ctrlKey);
    if (!annotate && e.button !== 0) return;
    const owner = { pointerId: e.pointerId, buttonBit: downBit };
    if (annotate) {
      e.preventDefault();
      capturePointer(e);
      setGesture(beginAnnotationGesture(owner, sq, onArrowGesture, onHighlightGesture));
      return;
    }
    const targets = legalTargets(chessState, sq);
    if (targets.size === 0) {
      onMoveRejected(sq);
      return;
    }
    e.preventDefault();
    capturePointer(e);
    setGesture(beginMoveGesture(owner, sq, targets, onMoveGesture));
  };

  const updateHoverCursor = (e: React.PointerEvent) => {
    if (gesture || !interactive || e.pointerType !== 'mouse') return;
    const sq = squareAtPointer(e);
    if (sq === hoverSqRef.current) return;
    hoverSqRef.current = sq;
    setHoverGrab(sq != null && legalTargets(chessState, sq).size > 0);
  };

  const onGesturePointerMove = (e: React.PointerEvent) => {
    updateHoverCursor(e);
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    if (!interactive) {
      setGesture(null);
      return;
    }
    if ((e.buttons & gesture.buttonBit) === 0) {
      setGesture(null);
      return;
    }
    const sq = squareAtPointer(e);
    if (sq !== gesture.over) setGesture({ ...gesture, over: sq });
  };

  const onGesturePointerUp = (e: React.PointerEvent) => {
    if (!gesture || e.pointerId !== gesture.pointerId) return;
    if (!interactive) {
      setGesture(null);
      return;
    }
    if (buttonBit(e.button) !== gesture.buttonBit) return;
    setGesture(null);
    const over = squareAtPointer(e);
    finishBoardGesture(gesture, over);
  };

  const onGesturePointerCancel = (e: React.PointerEvent) => {
    if (gesture && e.pointerId === gesture.pointerId) setGesture(null);
  };

  const lastMoveSpan = lastMove ? moveSpan(lastMove) : 0;
  const lastMoveAge = lastMove ? time - lastMove.t : 0;
  const lastMoveOpacity = [
    arriving(lastMoveAge, TINT_FADE_IN),
    lastMove ? springSettle(lastMoveAge / lastMoveSpan) : 0,
  ];
  const checkOpacity = check ? arriving(time - check.t, 0.2) : 0;
  const checkView = check ? squareViewPosition(check.sq, orientation) : null;

  const litHighlights: { h: BoardHighlight; age: number; opacity: number }[] = [];
  for (const h of highlights) {
    const age = time - h.t;
    const opacity = overlayOpacity(age, BOARD_OVERLAY_LIFETIME.highlight, h.pinned);
    if (opacity > 0) litHighlights.push({ h, age, opacity });
  }

  const mindFrame = mind
    ? {
        touches: mind.touches,
        rehearsed: new Set([
          ...mind.held,
          ...litHighlights.map(({ h }) => h.sq),
          ...(check ? [check.sq] : []),
        ]),
      }
    : null;

  const sink = mindSink(mind, revealedAt, time);
  const coords = COORDS[orientation];
  const revealStrength = mindRevealStrength(revealedAt, time);
  const [haloX, haloY] = brilliant
    ? viewCenter(boardViewPosition(brilliant.toF, brilliant.toR, orientation))
    : [BOARD_SIZE / 2, BOARD_SIZE / 2];
  const halo = brilliant
    ? haloAt(
        time - brilliant.t - moveSpan(brilliant) * MOVE_LANDING,
        Math.hypot(Math.max(haloX, BOARD_SIZE - haloX), Math.max(haloY, BOARD_SIZE - haloY)),
        HALO_LENS_SPAN,
        brilliantHaloRings,
      )
    : null;
  const flash =
    captureFlash && time - captureFlash.t < BOARD_OVERLAY_LIFETIME.captureFlash
      ? {
          id: captureFlash.id,
          view: boardViewPosition(captureFlash.f, captureFlash.r, orientation),
          ...captureFlashVisual(captureFade(captureFlash.t, captureFlash.by, time)),
        }
      : null;

  return (
    <div className="board-wrap">
      <div
        ref={boardRef}
        className="board"
        role="img"
        aria-label={`Chess board, ${orientation} perspective`}
        onPointerDown={onGesturePointerDown}
        onPointerMove={onGesturePointerMove}
        onPointerUp={onGesturePointerUp}
        onPointerCancel={onGesturePointerCancel}
        onPointerLeave={() => {
          hoverSqRef.current = null;
          if (hoverGrab) setHoverGrab(false);
        }}
        onContextMenu={(e) => {
          if (interactive) e.preventDefault();
        }}
        style={{
          width: '100%',
          aspectRatio: '1 / 1',
          position: 'relative',
          borderRadius: 'var(--board-radius)',
          overflow: 'hidden',
          cursor: gesture
            ? gesture.kind === 'move'
              ? 'grabbing'
              : 'crosshair'
            : hoverGrab
              ? 'grab'
              : undefined,
        }}
      >
        <div style={halo ? BENT_STYLE : UNBENT_STYLE}>
          <BoardLayer>
            {BOARD_DEFS}
            <HaloLens cx={haloX} cy={haloY} halo={halo} />
            {sink < 1 && SQUARE_RECTS}

            {sink >= 1 ? VOID_G : sink > 0 && <g opacity={sink}>{VOID_RECTS}</g>}

            {sink < 1 && (
              <rect
                width={BOARD_SIZE}
                height={BOARD_SIZE}
                fill="url(#board-sheen)"
                opacity={1 - sink}
              />
            )}

            {lastMove &&
              lastMoveSquares(lastMove).map(({ f, r, fill, alpha }, i) => (
                <LastMoveRect
                  key={`lm-${i}`}
                  view={boardViewPosition(f, r, orientation)}
                  fill={fill}
                  opacity={lastMoveOpacity[i] * alpha}
                />
              ))}

            {litHighlights.map(({ h, age, opacity }, i) => {
              return (
                <HlRing
                  key={`hl-${h.sq}-${h.t}-${i}`}
                  view={squareViewPosition(h.sq, orientation)}
                  opacity={opacity}
                  scale={0.86 + overshoot(age / HIGHLIGHT_POP) * 0.14}
                />
              );
            })}

            {checkView &&
              checkOpacity > 0 &&
              squareRect(checkView, 'url(#board-check-glow)', checkOpacity)}
          </BoardLayer>

          <div aria-hidden="true" style={BOARD_LAYER_STYLE[BOARD_LAYER_Z.pieces]}>
            {positionEntries.map(([id, p]) => {
              const strength = mindFrame
                ? mindPieceStrength(mindFrame, idxToSq(p.f, p.r), time)
                : revealStrength;
              if (strength <= 0) return null;
              const visual = pieceVisual(p, time);
              const opacity = visual.opacity * strength;
              if (opacity <= 0) return null;
              const view = boardViewPosition(visual.f, visual.r, orientation);
              return (
                <Piece
                  key={id}
                  type={p.type}
                  side={p.side}
                  x={view.x * 100}
                  y={view.y * 100}
                  scale={visual.scale}
                  opacity={opacity}
                  lift={visual.lift}
                  z={visual.isMoving ? 5 : p.captured ? 4 : 1}
                />
              );
            })}
          </div>

          <BoardLayer z={BOARD_LAYER_Z.overlay}>
            {sink < 1 && coords.lit}
            {sink >= 1 ? coords.mindG : sink > 0 && <g opacity={sink}>{coords.mind}</g>}
            <g filter="url(#arrow-shadow)">
              {arrowShapes.map(({ arrow: a, d, guideD, maskId }, i) => {
                if (!d) return null;
                const age = time - a.t;
                const opacity = overlayOpacity(age, BOARD_OVERLAY_LIFETIME.arrow, a.pinned);
                if (opacity <= 0) return null;
                const draw = arriving(age, ARROW_DRAW_DURATION);
                return (
                  <g key={`arr-${a.from}-${a.to}-${a.t}-${i}`} opacity={opacity}>
                    <mask id={maskId} maskUnits="userSpaceOnUse">
                      <rect x="0" y="0" width={BOARD_SIZE} height={BOARD_SIZE} fill="black" />
                      <path
                        d={guideD}
                        fill="none"
                        stroke="white"
                        strokeWidth="86"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        pathLength={1}
                        strokeDasharray={1}
                        strokeDashoffset={1 - draw}
                      />
                    </mask>
                    <path
                      d={d}
                      fill={tokens.boardArrow}
                      mask={`url(#${maskId})`}
                    />
                  </g>
                );
              })}
            </g>
          </BoardLayer>
        </div>

        {halo && (
          <BoardLayer z={BOARD_LAYER_Z.halo}>
            <defs>
              <radialGradient id="halo-rings" gradientUnits="userSpaceOnUse" cx={haloX} cy={haloY} r={halo.extent}>
                {halo.stops.map((stop, i) => (
                  <stop
                    key={i}
                    offset={stop.offset.toFixed(4)}
                    stopColor={stop.color}
                    stopOpacity={stop.opacity.toFixed(3)}
                  />
                ))}
              </radialGradient>
            </defs>
            <rect width={BOARD_SIZE} height={BOARD_SIZE} fill="url(#halo-rings)" />
          </BoardLayer>
        )}

        {gesture && (
          <GestureOverlay gesture={gesture} positions={positions} orientation={orientation} />
        )}

        {flash && flash.opacity > 0 && (
          <div
            key={flash.id}
            className="capture-flash"
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: `${(flash.view.x / 8) * 100}%`,
              top: `${(flash.view.y / 8) * 100}%`,
              width: '12.5%',
              height: '12.5%',
              borderRadius: '50%',
              background: tokens.captureFlash,
              pointerEvents: 'none',
              zIndex: BOARD_LAYER_Z.captureFlash,
              '--capture-opacity': flash.opacity.toFixed(3),
              '--capture-scale': flash.scale.toFixed(3),
            } as CSSProperties}
          />
        )}

        {lastMove?.annotation && (
          <BoardLayer z={BOARD_LAYER_Z.badge}>
            {(() => {
              const annotation = lastMove.annotation;
              const mark = ANNOTATION_MARKS[annotation];
              const [cx, cy] = badgeCenter(
                boardViewPosition(lastMove.toF, lastMove.toR, orientation),
              );
              const glyph = BADGE_GLYPHS[annotation];
              const badgeAge = (time - lastMove.t - lastMoveSpan * MOVE_BADGE) / BADGE_IN_DURATION;
              if (badgeAge <= 0) return null;
              const badgeProgress = arriving(badgeAge, 0.5);
              const badgeScale = 0.6 + overshoot(badgeAge) * 0.4;
              return (
                <g
                  filter="url(#annotation-badge-shadow)"
                  opacity={badgeProgress}
                  transform={`translate(${cx} ${cy}) scale(${badgeScale}) translate(${-cx} ${-cy})`}
                >
                  <BadgeDisc annotation={annotation} cx={cx} cy={cy} />
                  <text
                    x={cx + glyph.tracking / 2}
                    y={cy + (glyph.size * GLYPH_CAP_HEIGHT) / 2}
                    fontFamily={fontUi}
                    fontSize={glyph.size}
                    fontWeight={GLYPH_WEIGHT}
                    letterSpacing={glyph.tracking}
                    fill={annotationInk}
                    textAnchor="middle"
                  >
                    {mark}
                  </text>
                </g>
              );
            })()}
          </BoardLayer>
        )}
      </div>
    </div>
  );
}
