export function titleCutText(event: Event): void {
  const el = event.target instanceof Element ? event.target.closest<HTMLElement>('.truncate') : null;
  if (!el) return;
  if (el.scrollWidth > el.clientWidth) el.title = el.textContent ?? '';
  else el.removeAttribute('title');
}
