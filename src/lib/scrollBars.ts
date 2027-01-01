import { DURATION } from './easing';
import { glideTo, motionLevel } from './motion';

export type ScrollMark = {
  tone: 'error' | 'now';
  tag: string;
  text: string;
  at: () => number | null;
  pick: () => void;
};

export type ScrollBar = {
  update: (marks: readonly ScrollMark[]) => void;
  detach: () => void;
};

const EDGE = 3;
const MIN_THUMB = 32;
const MAX_SHARE = 0.4;
const PAGE_SHARE = 0.9;
const LINGER_MS = 800;
const SETTLE_RATE = 14;
const TICK = 4;

export function thumbLength(view: number, content: number, track: number): number {
  return Math.min(track, Math.max(MIN_THUMB, Math.min(MAX_SHARE * track, (view / content) * track)));
}

export function thumbOffset(top: number, view: number, content: number, track: number, length: number): number {
  return EDGE + (top / (content - view)) * (track - length);
}

type Frame = { view: number; content: number; top: number; rail: number; marks: (number | null)[] | null };

type Bar = {
  view: HTMLElement;
  root: HTMLElement;
  thumb: HTMLElement;
  card: HTMLElement;
  marks: readonly ScrollMark[];
  ticks: HTMLElement[];
  tops: (number | null)[];
  stale: boolean;
  length: number;
  offset: number;
  top: number;
  seen: number;
  hover: boolean;
  grip: { y: number; top: number } | null;
  pointed: number;
  frame: Frame | null;
};

const bars = new Set<Bar>();
const awake = new Set<Bar>();
let raf = 0;
let last = 0;

const isClassic = () => document.documentElement.dataset.scrollbars === 'classic';

function readSystem(): void {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;top:-200px;width:100px;height:100px;overflow:scroll';
  document.body.append(probe);
  const next = probe.offsetWidth - probe.clientWidth > 0 ? 'classic' : 'overlay';
  probe.remove();
  if (document.documentElement.dataset.scrollbars === next) return;
  document.documentElement.dataset.scrollbars = next;
  for (const bar of bars) wake(bar);
}

function wake(bar: Bar): void {
  awake.add(bar);
  if (raf) return;
  last = 0;
  raf = requestAnimationFrame(tick);
}

function tick(now: number): void {
  const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
  last = now;
  raf = 0;
  const due = [...awake];
  for (const bar of due) bar.frame = measure(bar);
  for (const bar of due) if (!draw(bar, now, dt)) awake.delete(bar);
  if (awake.size) raf = requestAnimationFrame(tick);
}

function measure(bar: Bar): Frame {
  const { view, root } = bar;
  return {
    view: view.clientHeight,
    content: view.scrollHeight,
    top: view.scrollTop,
    rail: root.clientHeight,
    marks: bar.stale ? bar.marks.map((mark) => mark.at()) : null,
  };
}

function draw(bar: Bar, now: number, dt: number): boolean {
  const frame = bar.frame!;
  const { root, thumb } = bar;
  const over = frame.rail > 0 && frame.content - frame.view > 1;
  root.toggleAttribute('data-idle', !over);
  if (!over) {
    bar.length = 0;
    bar.top = frame.top;
    point(bar, -1);
    return false;
  }
  const track = frame.rail - 2 * EDGE;
  const target = thumbLength(frame.view, frame.content, track);
  const classic = isClassic();
  const wasOn = root.hasAttribute('data-on');
  const moved = frame.top !== bar.top;
  bar.top = frame.top;
  if (moved || bar.hover || bar.grip) bar.seen = now;
  const on = classic || now - bar.seen < LINGER_MS;
  const gap = target - bar.length;
  if (!wasOn || !bar.length || Math.abs(gap) < 0.5 || motionLevel() !== 'full') bar.length = target;
  else bar.length += gap * (1 - Math.exp(-SETTLE_RATE * dt));
  bar.offset = thumbOffset(frame.top, frame.view, frame.content, track, bar.length);
  thumb.style.height = `${bar.length}px`;
  thumb.style.transform = `translateY(${bar.offset}px)`;
  root.toggleAttribute('data-on', on);
  if (frame.marks) place(bar, frame);
  return bar.length !== target || moved || (!classic && on);
}

function place(bar: Bar, frame: Frame): void {
  const tops = frame.marks!;
  bar.stale = false;
  while (bar.ticks.length > tops.length) bar.ticks.pop()!.remove();
  while (bar.ticks.length < tops.length) {
    const el = document.createElement('div');
    el.className = 'scrollbar-mark';
    bar.root.append(el);
    bar.ticks.push(el);
  }
  bar.tops = tops.map((top, i) => {
    const el = bar.ticks[i];
    el.dataset.tone = bar.marks[i].tone;
    el.hidden = top === null;
    if (top === null) return null;
    const offset = markOffset(top, frame);
    el.style.transform = `translateY(${offset}px)`;
    return offset;
  });
  point(bar, bar.pointed < tops.length ? bar.pointed : -1);
}

const markOffset = (top: number, frame: Frame) =>
  Math.max(0, Math.min(frame.rail - TICK, (top / frame.content) * frame.rail - TICK / 2));

function point(bar: Bar, index: number): void {
  bar.pointed = index;
  const mark = bar.marks[index];
  const offset = bar.tops[index];
  const { card } = bar;
  if (!mark || offset == null) {
    card.removeAttribute('data-on');
    return;
  }
  const [tag, text] = card.children;
  tag.textContent = mark.tag;
  text.textContent = mark.text;
  card.setAttribute('data-on', '');
  const rail = bar.root.clientHeight;
  const height = card.offsetHeight;
  const centre = offset + TICK / 2;
  card.style.transform = `translateY(${Math.max(0, Math.min(rail - height, centre - height / 2))}px)`;
}

export function attachScrollBar(view: HTMLElement, root: HTMLElement): ScrollBar {
  const thumb = document.createElement('div');
  thumb.className = 'scrollbar-thumb';
  const card = document.createElement('div');
  card.className = 'scrollbar-card';
  const tag = document.createElement('span');
  tag.className = 'scrollbar-card-tag';
  const text = document.createElement('span');
  text.className = 'scrollbar-card-text';
  card.append(tag, text);
  root.replaceChildren(thumb, card);

  const bar: Bar = {
    view,
    root,
    thumb,
    card,
    marks: [],
    ticks: [],
    tops: [],
    stale: false,
    length: 0,
    offset: 0,
    top: view.scrollTop,
    seen: -Infinity,
    hover: false,
    grip: null,
    pointed: -1,
    frame: null,
  };

  const off = new AbortController();
  const { signal } = off;
  const poke = () => {
    bar.stale = true;
    wake(bar);
  };
  const sizes = new ResizeObserver(poke);
  sizes.observe(view);
  sizes.observe(root);

  view.addEventListener('scroll', () => wake(bar), { passive: true, signal });
  root.addEventListener(
    'pointerenter',
    () => {
      bar.hover = true;
      wake(bar);
    },
    { signal },
  );
  root.addEventListener(
    'pointerleave',
    () => {
      bar.hover = false;
      point(bar, -1);
    },
    { signal },
  );
  root.addEventListener('pointerover', (e) => point(bar, bar.ticks.indexOf(e.target as HTMLElement)), { signal });
  root.addEventListener('mousedown', (e) => e.preventDefault(), { signal });
  root.addEventListener(
    'pointerdown',
    (e) => {
      const frame = bar.frame;
      if (e.button !== 0 || !frame) return;
      e.preventDefault();
      const picked = bar.marks[bar.ticks.indexOf(e.target as HTMLElement)];
      if (picked) {
        picked.pick();
        return;
      }
      const y = e.clientY - root.getBoundingClientRect().top;
      const side = y < bar.offset ? -1 : y > bar.offset + bar.length ? 1 : 0;
      if (side) {
        glideTo(view, { top: view.scrollTop + side * PAGE_SHARE * view.clientHeight }, DURATION.md);
        return;
      }
      bar.grip = { y: e.clientY, top: view.scrollTop };
      root.setPointerCapture(e.pointerId);
      root.setAttribute('data-drag', '');
      wake(bar);
    },
    { signal },
  );
  root.addEventListener(
    'pointermove',
    (e) => {
      const { grip, frame } = bar;
      if (!grip || !frame) return;
      const travel = frame.rail - 2 * EDGE - bar.length;
      if (travel > 0) view.scrollTop = grip.top + ((e.clientY - grip.y) / travel) * (frame.content - frame.view);
    },
    { signal },
  );
  const release = () => {
    bar.grip = null;
    root.removeAttribute('data-drag');
  };
  root.addEventListener('pointerup', release, { signal });
  root.addEventListener('pointercancel', release, { signal });
  root.addEventListener(
    'wheel',
    (e) => {
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? view.clientHeight : 1;
      const from = view.scrollTop;
      view.scrollTop = from + e.deltaY * unit;
      if (view.scrollTop !== from) e.preventDefault();
    },
    { passive: false, signal },
  );

  if (!bars.size) {
    window.addEventListener('resize', readSystem);
    window.addEventListener('focus', readSystem);
    readSystem();
  }
  bars.add(bar);
  poke();

  return {
    update(marks) {
      bar.marks = marks;
      poke();
    },
    detach() {
      off.abort();
      sizes.disconnect();
      bars.delete(bar);
      awake.delete(bar);
      root.replaceChildren();
      if (bars.size) return;
      window.removeEventListener('resize', readSystem);
      window.removeEventListener('focus', readSystem);
    },
  };
}
