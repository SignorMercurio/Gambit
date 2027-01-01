import { useLayoutEffect, type RefObject } from 'react';
import { ghostOut, motionLevel } from '../lib/motion';

export function useGhostExit(ref: RefObject<HTMLElement | null>, key: unknown): void {
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const box = { left: node.offsetLeft, top: node.offsetTop, width: node.offsetWidth, height: node.offsetHeight };
    return () => {
      if (node.isConnected || motionLevel() === 'none') return;
      node.style.animation = 'none';
      ghostOut(node, box, 1);
    };
  }, [ref, key]);
}
