import type { MoveAnnotation, ParsedEvent } from './timeline';
export type MarkerKind = ParsedEvent['kind'] | 'err';
const MARKUP_AMBER = '#f0b429';
export const markerColors: Record<MarkerKind, string> = {
  move: '#5d8fc9',
  highlight: MARKUP_AMBER,
  arrow: '#f08c2e',
  clear: '#9b9b9b',
  reset: '#cf5d5d',
  start: '#cf5d5d',
  fen: '#cf5d5d',
  err: '#cf5d5d',
  branch: '#c8d0e6',
  mainline: '#c8d0e6',
  replay: '#5d8fc9',
  mind: '#9b9b9b',
  reveal: '#9b9b9b',
  ask: MARKUP_AMBER,
};

export const markerKindFor = (
  kind: MarkerKind,
  line: number,
  errorLines: ReadonlySet<number>,
): MarkerKind => (errorLines.has(line) ? 'err' : kind);

type PinForm = 'bar' | 'capsule' | 'hollow' | 'pennant' | 'stack';

export const markerForms: Record<MarkerKind, PinForm> = {
  move: 'bar',
  branch: 'bar',
  mainline: 'bar',
  highlight: 'capsule',
  arrow: 'capsule',
  clear: 'hollow',
  mind: 'capsule',
  reveal: 'capsule',
  reset: 'pennant',
  start: 'pennant',
  fen: 'pennant',
  err: 'pennant',
  replay: 'stack',
  ask: 'hollow',
};

type PinLane = 'upper' | 'lower';

export const markerLanes: Record<MarkerKind, PinLane> = {
  move: 'lower',
  branch: 'lower',
  mainline: 'lower',
  reset: 'lower',
  start: 'lower',
  fen: 'lower',
  replay: 'lower',
  err: 'lower',
  highlight: 'upper',
  arrow: 'upper',
  clear: 'upper',
  ask: 'upper',
  mind: 'upper',
  reveal: 'upper',
};

export const tokens = {
  squareLight: '#f1ecde',
  squareDark: '#5d8fc9',
  coordOnLight: '#5d8fc9',
  coordOnDark: '#f1ecde',

  mindVoidLight: '#101628',
  mindVoidDark: '#0f1526',
  mindCoordInk: '#c8d0e6',

  boardLastMoveOnLight: 'rgba(255, 213, 79, 0.42)',
  boardLastMoveOnDark: 'rgba(255, 213, 79, 0.72)',
  boardHighlightRing: markerColors.highlight,
  boardArrow: 'rgba(255, 170, 60, 0.85)',
  boardCheckCenter: 'rgba(207, 93, 93, 0.95)',
  boardCheckMid: 'rgba(207, 93, 93, 0.55)',
  boardCheckEdge: 'rgba(207, 93, 93, 0)',

  captureFlash:
    'radial-gradient(circle, rgba(255,180,90,0.7), rgba(255,180,90,0))',
} as const;

export const annotationColors: Record<MoveAnnotation, string> = {
  brilliant: '#1baca6',
  great: '#5c8bb0',
  mistake: '#ffa459',
  blunder: '#fa412d',
};

export const annotationMarkColors: Record<MoveAnnotation, string> = {
  ...annotationColors,
  brilliant: '#2cb9b3',
  great: '#8fb6d8',
  blunder: '#ff7f6d',
};

export const annotationInk = '#ffffff';

export const annotationSquareAlpha = { onLight: 0.42, onDark: 0.58 } as const;

export const fontUi =
  "'Schibsted Grotesk', ui-sans-serif, system-ui, -apple-system, sans-serif";
