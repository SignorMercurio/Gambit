const TRIGGER = '[data-tip], .truncate';
const AIMED = '[data-tip-aimed]';
const TIP_ID = 'tooltip';
const SHOW_MS = 500;
const WARM_MS = 300;
const TOUCH_MS = 4000;
const GAP = 4;

let bubble: HTMLDivElement | null = null;
let owner: HTMLElement | null = null;
let hovered: HTMLElement | null = null;
let focused: HTMLElement | null = null;
let touching = false;
let showTimer = 0;
let touchTimer = 0;
let warmUntil = 0;

let anchored = false;

export function tipText(el: HTMLElement): string {
  if (el.dataset.tip !== undefined) return el.dataset.tip;
  return el.scrollWidth > el.clientWidth ? (el.textContent ?? '') : '';
}

const triggerOf = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLElement>(TRIGGER) : null;

function build(): HTMLDivElement {
  const el = document.createElement('div');
  el.id = TIP_ID;
  el.className = 'tooltip';
  el.setAttribute('role', 'tooltip');
  el.setAttribute('popover', 'manual');
  return el;
}

function place(tip: HTMLElement, el: HTMLElement): void {
  const a = el.getBoundingClientRect();
  const b = tip.getBoundingClientRect();
  const left = Math.max(GAP, Math.min(a.left + a.width / 2 - b.width / 2, window.innerWidth - b.width - GAP));
  const below = a.bottom + GAP;
  const top = below + b.height + GAP <= window.innerHeight ? below : a.top - GAP - b.height;
  tip.style.left = `${left}px`;
  tip.style.top = `${top}px`;
}

function reveal(): void {
  if (!owner || !bubble) return;
  if (!owner.isConnected) return release();
  owner.setAttribute('data-tip-open', '');
  bubble.showPopover();
  if (!anchored) place(bubble, owner);
}

function release(): void {
  window.clearTimeout(showTimer);
  window.clearTimeout(touchTimer);
  if (!owner || !bubble) return;
  if (bubble.matches(':popover-open')) {
    bubble.hidePopover();
    warmUntil = performance.now() + WARM_MS;
  }
  bubble.remove();
  owner.removeAttribute('data-tip-open');
  if (owner.getAttribute('aria-describedby') === TIP_ID) owner.removeAttribute('aria-describedby');
  owner = null;
}

function sync(instant = false): void {
  const el = hovered ?? focused;
  if (el === owner) return;
  release();
  const text = el ? tipText(el) : '';
  if (!el || !text) return;
  owner = el;
  bubble ??= build();
  bubble.textContent = text;
  (el.closest('dialog') ?? document.body).append(bubble);
  if (!el.hasAttribute('aria-describedby')) el.setAttribute('aria-describedby', TIP_ID);
  if (instant || performance.now() < warmUntil) reveal();
  else showTimer = window.setTimeout(reveal, SHOW_MS);
}

function dismiss(): void {
  hovered = null;
  focused = null;
  sync();
}

export function pointTip(el: HTMLElement | null): void {
  if (touching) return;
  hovered = el;
  sync();
}

export function installTooltips(): void {
  anchored = CSS.supports('anchor-name: --tip');
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    touching = false;
    if (e.target instanceof Element && e.target.closest(AIMED)) return;
    hovered = triggerOf(e.target);
    sync();
  });
  document.documentElement.addEventListener('pointerleave', (e) => {
    if (e.pointerType === 'touch') return;
    hovered = null;
    sync();
  });
  document.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return dismiss();
    touching = true;
    focused = null;
    hovered = triggerOf(e.target);
    sync(true);
    if (owner) touchTimer = window.setTimeout(dismiss, TOUCH_MS);
  });
  document.addEventListener('pointercancel', dismiss);
  document.addEventListener('click', () => {
    requestAnimationFrame(() => {
      if (owner && !owner.isConnected) dismiss();
    });
  });
  document.addEventListener('focusin', (e) => {
    const el = triggerOf(e.target);
    focused = el?.matches(':focus-visible') ? el : null;
    sync();
  });
  document.addEventListener('focusout', () => {
    focused = null;
    sync();
  });
  document.addEventListener('keydown', dismiss);
  if (!anchored) document.addEventListener('scroll', dismiss, true);
}
