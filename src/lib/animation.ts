export function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}

export function easeOutQuart(n: number): number {
  const p = clamp01(n);
  return 1 - Math.pow(1 - p, 4);
}

export function timedProgress(age: number, duration: number): number {
  return easeOutQuart(age / duration);
}
