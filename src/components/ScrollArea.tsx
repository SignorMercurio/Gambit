import { forwardRef, useLayoutEffect, useRef, type HTMLAttributes, type RefObject } from 'react';
import { attachScrollBar, type ScrollBar, type ScrollMark } from '../lib/scrollBars';

const NO_MARKS: readonly ScrollMark[] = [];

type ScrollAreaProps = HTMLAttributes<HTMLDivElement> & {
  view: RefObject<HTMLElement | null>;
  marks?: readonly ScrollMark[];
};

export const ScrollArea = forwardRef<HTMLDivElement, ScrollAreaProps>(function ScrollArea(
  { view, marks = NO_MARKS, className, children, ...rest },
  ref,
) {
  const barRef = useRef<HTMLDivElement>(null);
  const bar = useRef<ScrollBar | null>(null);
  useLayoutEffect(() => {
    if (!view.current || !barRef.current) return;
    const made = attachScrollBar(view.current, barRef.current);
    bar.current = made;
    return () => {
      made.detach();
      bar.current = null;
    };
  }, [view]);
  useLayoutEffect(() => bar.current?.update(marks));
  return (
    <div {...rest} ref={ref} className={className ? `scroll-area ${className}` : 'scroll-area'}>
      {children}
      <div className="scrollbar" ref={barRef} aria-hidden="true" />
    </div>
  );
});
