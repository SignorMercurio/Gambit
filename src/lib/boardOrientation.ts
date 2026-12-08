import { idxToSq, sqToIdx } from './chess';

export type BoardOrientation = 'white' | 'black';

export type BoardViewPosition = { x: number; y: number };

export function boardViewPosition(
  f: number,
  r: number,
  orientation: BoardOrientation,
): BoardViewPosition {
  return orientation === 'white' ? { x: f, y: 7 - r } : { x: 7 - f, y: r };
}

export function squareFromBoardView(
  x: number,
  y: number,
  orientation: BoardOrientation,
): string {
  return orientation === 'white' ? idxToSq(x, 7 - y) : idxToSq(7 - x, y);
}

export function squareViewPosition(
  sq: string,
  orientation: BoardOrientation,
): BoardViewPosition {
  const { f, r } = sqToIdx(sq);
  return boardViewPosition(f, r, orientation);
}
