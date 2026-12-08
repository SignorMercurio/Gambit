export function scrollEviIntoView(container: HTMLElement, evi: number): void {
  const el = container.querySelector<HTMLElement>(`[data-evi="${evi}"]`);
  if (!el) return;
  const cRect = container.getBoundingClientRect();
  const eRect = el.getBoundingClientRect();
  if (eRect.top < cRect.top) {
    container.scrollTop += eRect.top - cRect.top;
  } else if (eRect.bottom > cRect.bottom) {
    container.scrollTop += eRect.bottom - cRect.bottom;
  }
}
