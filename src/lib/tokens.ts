import type { MoveAnnotation, ParsedEvent } from './timeline';
export type MarkerKind = ParsedEvent['kind'] | 'err';
const MARKUP_AMBER = '#f0b429';
const ink = (light: string, dark: string) => `light-dark(${light}, ${dark})`;
const PIN_MOVE = ink('#3a64a0', '#5d8fc9');
const PIN_AMBER = ink('#c28100', MARKUP_AMBER);
const PIN_QUIET = ink('#6b7596', '#9b9b9b');
const PIN_FLOW = ink('#7b869c', '#c8d0e6');
const PIN_RESET = '#cf5d5d';
export const markerColors: Record<MarkerKind, string> = {
  move: PIN_MOVE,
  highlight: PIN_AMBER,
  arrow: ink('#d2601a', '#f08c2e'),
  clear: PIN_QUIET,
  reset: PIN_RESET,
  start: PIN_RESET,
  fen: PIN_RESET,
  err: PIN_RESET,
  branch: PIN_FLOW,
  mainline: PIN_FLOW,
  replay: PIN_MOVE,
  mind: PIN_QUIET,
  reveal: PIN_QUIET,
  ask: PIN_AMBER,
};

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
  boardHighlightRing: MARKUP_AMBER,
  boardArrow: 'rgba(255, 170, 60, 0.85)',
  boardCheckCenter: 'rgba(207, 93, 93, 0.95)',
  boardCheckMid: 'rgba(207, 93, 93, 0.55)',
  boardCheckEdge: 'rgba(207, 93, 93, 0)',

  boardSheenLight: '#e8ecf5',
  boardSheenShade: '#0f1525',

  captureFlash:
    'radial-gradient(circle, rgba(255,180,90,0.7), rgba(255,180,90,0))',
} as const;

export const annotationColors: Record<MoveAnnotation, string> = {
  brilliant: '#1baca6',
  great: '#5c8bb0',
  mistake: '#ffa459',
  blunder: '#fa412d',
};

export const brilliantHaloRings = [
  [16, 128, 160],
  [40, 198, 190],
  [150, 238, 210],
  [235, 255, 248],
] as const;

export const annotationInk = '#ffffff';

export const annotationSquareAlpha = { onLight: 0.42, onDark: 0.58 } as const;

export const fontUi =
  "'Schibsted Grotesk', ui-sans-serif, system-ui, -apple-system, sans-serif";
