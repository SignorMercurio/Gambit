import { memo } from 'react';
import type { PieceType, Side } from '../lib/chess';

type PieceProps = { type: PieceType; side: Side; active: boolean };

export const Piece = memo(function Piece({ type, side, active }: PieceProps) {
  const code = type + (side === 'w' ? 'l' : 'd');
  return (
    <img
      src={`/pieces/${code}.svg`}
      alt=""
      role="presentation"
      draggable={false}
      className={active ? 'piece is-moving' : 'piece'}
    />
  );
});
