import { memo, type CSSProperties } from 'react';
import type { PieceType, Side } from '../lib/chess';

type PieceProps = {
  type: PieceType;
  side: Side;
  x: number;
  y: number;
  scale: number;
  opacity: number;
  lift: number;
  z: number;
};

const REST: CSSProperties = {
  position: 'absolute',
  left: 0,
  top: 0,
  width: '12.5%',
  height: '12.5%',
  padding: '0.75%',
  boxSizing: 'border-box',
};
const LIFT_RISE = 4;

export const Piece = memo(function Piece({ type, side, x, y, scale, opacity, lift, z }: PieceProps) {
  const code = type + (side === 'w' ? 'l' : 'd');
  const live = lift > 0 || z > 1;
  return (
    <div
      style={
        {
          ...REST,
          transform: `translate3d(${x.toFixed(3)}%, ${(y - lift * LIFT_RISE).toFixed(3)}%, 0) scale(${scale.toFixed(4)})`,
          opacity,
          zIndex: z,
          willChange: live ? 'transform, opacity' : 'auto',
          '--lift': lift > 0 ? lift.toFixed(3) : undefined,
        } as CSSProperties
      }
    >
      <img src={`/pieces/${code}.svg`} alt="" role="presentation" draggable={false} className="piece" />
    </div>
  );
});
