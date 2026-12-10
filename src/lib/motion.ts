import { RENDER_MODE } from './renderMode';

export type Box = { left: number; top: number; width: number; height: number };
export type Parts = Record<string, Element | null>;

const GROW_CURVE = [0.32, 0.72, 0, 1] as const;
const GLIDE_CURVE = [0.42, 0, 0.58, 1] as const;
export const GROW = `cubic-bezier(${GROW_CURVE.join(', ')})`;
export const GLIDE = `cubic-bezier(${GLIDE_CURVE.join(', ')})`;
export const FADE_MS = 150;

const MOVE_ID = 'gambit-move';
const MARK_STEPS = 20;
const MARK = '::after';

export function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (a: number, b: number, t: number) =>
    3 * a * (1 - t) ** 2 * t + 3 * b * (1 - t) * t ** 2 + t ** 3;
  return (x: number): number => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (at(x1, x2, mid) < x) lo = mid;
      else hi = mid;
    }
    return at(y1, y2, (lo + hi) / 2);
  };
}

const lead = cubicBezier(...GROW_CURVE);
const trail = cubicBezier(...GLIDE_CURVE);

const HALFWAY = (() => {
  let t = 0;
  while (lead(t) < 0.5) t += 0.01;
  return t;
})();
const ARRIVE_SPAN = 0.6;

export function motionLevel(): 'full' | 'reduced' | 'none' {
  if (RENDER_MODE) return 'none';
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'reduced' : 'full';
}

const numbers = (value: string): number[] =>
  value === 'none' ? [] : value.split(' ').map(Number.parseFloat);

export const hasBox = (box: Box) => box.width > 0 && box.height > 0;

export const opacityOf = (el: Element, pseudo?: string) => Number(getComputedStyle(el, pseudo).opacity);

export function boxOf(el: Element, pseudo?: string): Box {
  const { left, top, width, height } = el.getBoundingClientRect();
  if (!pseudo) return { left, top, width, height };
  const style = getComputedStyle(el, pseudo);
  const [tx = 0, ty = 0] = numbers(style.translate);
  const [sx = 1, sy = sx] = numbers(style.scale);
  return { left: left + tx, top: top + ty, width: width * sx, height: height * sy };
}

const pseudoOf = (a: Animation) => (a.effect as KeyframeEffect | null)?.pseudoElement ?? undefined;

function stopMove(el: Element, pseudo?: string): void {
  for (const a of el.getAnimations({ subtree: !!pseudo })) {
    const effect = a.effect as KeyframeEffect | null;
    if (a.id === MOVE_ID && effect?.target === el && pseudoOf(a) === pseudo) a.cancel();
  }
}

export function moveFrom(
  el: Element,
  from: Box,
  duration: number,
  { easing = GROW, pseudo }: { easing?: string; pseudo?: string } = {},
): void {
  stopMove(el, pseudo);
  const to = el.getBoundingClientRect();
  if (!to.width || !to.height || !from.width || !from.height) return;
  const dx = from.left - to.left;
  const dy = from.top - to.top;
  const sx = from.width / to.width;
  const sy = from.height / to.height;
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.002 && Math.abs(sy - 1) < 0.002) return;
  el.animate(
    {
      translate: [`${dx}px ${dy}px`, '0px 0px'],
      scale: [`${sx} ${sy}`, '1 1'],
      transformOrigin: ['0 0', '0 0'],
    },
    { duration, easing, pseudoElement: pseudo },
  ).id = MOVE_ID;
}

export function fadeIn(el: Element, duration: number, from = 0, hold = 0): Animation {
  return el.animate(
    [{ opacity: from }, { opacity: from, offset: hold }, { opacity: 1 }],
    { duration, easing: 'linear' },
  );
}

export function arrive(el: Element, duration: number, from = 0): Animation {
  return from > 0
    ? fadeIn(el, duration * (ARRIVE_SPAN - HALFWAY), from)
    : fadeIn(el, duration * ARRIVE_SPAN, 0, HALFWAY / ARRIVE_SPAN);
}

const ghosts = new Map<string, HTMLElement>();

function dropGhosts(): Map<string, number> {
  const opacities = new Map<string, number>();
  for (const [name, node] of ghosts) {
    opacities.set(name, opacityOf(node));
    node.remove();
  }
  ghosts.clear();
  return opacities;
}

export function ghostOut(
  node: HTMLElement,
  box: Box,
  opacity: number,
  duration: number,
  host: Element = document.body,
  position = 'fixed',
): Animation {
  Object.assign(node.style, {
    position,
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
    margin: '0',
    pointerEvents: 'none',
    zIndex: 'var(--z-leaving)',
  });
  node.inert = true;
  node.setAttribute('aria-hidden', 'true');
  for (const marked of [node, ...node.querySelectorAll('[id]')]) marked.removeAttribute('id');
  host.append(node);
  const fade = node.animate({ opacity: [opacity, 0] }, { duration, easing: 'linear', fill: 'forwards' });
  fade.finished.then(() => node.remove(), () => node.remove());
  return fade;
}

type Seen = { el: Element; box: Box; opacity: number; scrolls: [Element, number][] };

export function reflow(
  collect: () => Parts,
  mutate: () => void,
  duration: number,
  { plates = {}, slideIn = {} }: { plates?: Record<string, string>; slideIn?: Record<string, number> } = {},
): void {
  const level = motionLevel();
  if (level === 'none') {
    mutate();
    return;
  }
  const faded = dropGhosts();
  const before = new Map<string, Seen>();
  for (const [name, el] of Object.entries(collect())) {
    if (!el) continue;
    const box = boxOf(el, plates[name]);
    if (!hasBox(box)) continue;
    const scrolls: [Element, number][] = [];
    for (const node of el.querySelectorAll('*')) if (node.scrollTop > 0) scrolls.push([node, node.scrollTop]);
    before.set(name, { el, box, opacity: opacityOf(el), scrolls });
  }

  mutate();

  for (const [name, el] of Object.entries(collect())) {
    const was = before.get(name);
    if (el && hasBox(el.getBoundingClientRect())) {
      if (was) {
        if (level === 'full') moveFrom(el, was.box, duration, { pseudo: plates[name] });
      } else if (level === 'full') {
        arrive(el, duration, faded.get(name));
        if (slideIn[name]) {
          el.animate({ translate: [`${slideIn[name]}px 0px`, '0px 0px'] }, { duration, easing: GROW });
        }
      } else {
        fadeIn(el, FADE_MS);
      }
      continue;
    }
    if (!was || level !== 'full' || was.opacity === 0) continue;
    const kept = !was.el.isConnected;
    const node = (kept ? was.el : was.el.cloneNode(true)) as HTMLElement;
    const fade = ghostOut(node, was.box, was.opacity, duration * 0.3);
    for (const a of node.getAnimations()) if (a !== fade) a.cancel();
    if (kept) for (const [scrolled, top] of was.scrolls) scrolled.scrollTop = top;
    ghosts.set(name, node);
    fade.finished.then(() => {
      if (ghosts.get(name) === node) ghosts.delete(name);
    }, () => {});
  }
}

type Flight = { el: Element; anim?: Animation; at?: (p: number) => Box };

const flights = new WeakMap<object, Flight>();

function edges(f0: number, f1: number, t0: number, t1: number, p: number, stretch: boolean): [number, number] {
  const dir = stretch ? t0 + t1 - f0 - f1 : 0;
  const a = lead(p);
  const b = trail(p);
  const [lo, hi] = dir > 0 ? [b, a] : dir < 0 ? [a, b] : stretch ? [a, a] : [b, b];
  return [f0 + (t0 - f0) * lo, f1 + (t1 - f1) * hi];
}

export function markPath(from: Box, to: Box, stretch = false, squash = 0): (p: number) => Box {
  const across = Math.abs(to.left + to.width / 2 - from.left - from.width / 2);
  const down = Math.abs(to.top + to.height / 2 - from.top - from.height / 2);
  const wide = across >= down;
  const raw = (p: number): Box => {
    const [l, r] = edges(from.left, from.left + from.width, to.left, to.left + to.width, p, stretch);
    const [t, b] = edges(from.top, from.top + from.height, to.top, to.top + to.height, p, stretch);
    return { left: l, top: t, width: r - l, height: b - t };
  };
  const rest = wide ? Math.max(from.width, to.width) : Math.max(from.height, to.height);
  const excess = (box: Box) => Math.max(0, (wide ? box.width : box.height) - rest);
  let peak = 0;
  if (squash) for (let i = 0; i <= MARK_STEPS; i++) peak = Math.max(peak, excess(raw(i / MARK_STEPS)));
  return (p) => {
    const box = raw(p);
    if (peak <= 0) return box;
    const keep = 1 - squash * Math.min(1, excess(box) / peak);
    if (wide) {
      const height = box.height * keep;
      return { ...box, top: box.top + (box.height - height) / 2, height };
    }
    const width = box.width * keep;
    return { ...box, left: box.left + (box.width - width) / 2, width };
  };
}

export function slideMark(
  key: object,
  to: Element | null,
  {
    duration,
    stretch = false,
    squash = 0,
  }: { duration: number; stretch?: boolean; squash?: number },
): void {
  const was = flights.get(key);
  if (was?.el === to) return;
  let from: Box | null = null;
  if (was?.el.isConnected) {
    const base = was.el.getBoundingClientRect();
    const p = was.anim?.effect?.getComputedTiming().progress;
    const rel = p == null || !was.at ? { left: 0, top: 0, width: base.width, height: base.height } : was.at(p);
    if (hasBox(base)) {
      from = { left: base.left + rel.left, top: base.top + rel.top, width: rel.width, height: rel.height };
    }
  }
  was?.anim?.cancel();
  if (!to) {
    flights.delete(key);
    return;
  }
  const rest = to.getBoundingClientRect();
  const level = motionLevel();
  if (!from || !hasBox(rest) || level !== 'full' || !duration) {
    if (from && duration && level === 'reduced') {
      to.animate({ opacity: [0, 1] }, { duration: FADE_MS, pseudoElement: MARK });
    }
    flights.set(key, { el: to });
    return;
  }
  const path = markPath(from, rest, stretch, squash);
  const at = (p: number): Box => {
    const box = path(p);
    return { left: box.left - rest.left, top: box.top - rest.top, width: box.width, height: box.height };
  };
  const frames: Keyframe[] = [];
  for (let i = 0; i <= MARK_STEPS; i++) {
    const box = at(i / MARK_STEPS);
    frames.push({
      offset: i / MARK_STEPS,
      translate: `${box.left}px ${box.top}px`,
      scale: `${box.width / rest.width} ${box.height / rest.height}`,
      transformOrigin: '0 0',
    });
  }
  const anim = to.animate(frames, { duration, easing: 'linear', pseudoElement: MARK });
  flights.set(key, { el: to, anim, at });
}
