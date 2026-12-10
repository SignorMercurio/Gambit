import { useLayoutEffect, type RefObject } from 'react';
import { slideMark } from '../lib/motion';

export const usePill = (host: RefObject<Element | null>) =>
  useSlidingMark(host, '[aria-pressed="true"]', 280, true, 0.15);

export function useSlidingMark(
  host: RefObject<Element | null>,
  selector: string | null,
  duration: number,
  stretch = false,
  squash = 0,
): void {
  useLayoutEffect(() => {
    const el = host.current;
    if (el) slideMark(el, selector ? el.querySelector(selector) : null, { duration, stretch, squash });
  });
}
