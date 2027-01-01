export function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const at = (a: number, b: number, t: number) =>
    3 * a * (1 - t) ** 2 * t + 3 * b * (1 - t) * t ** 2 + t ** 3;
  return (x: number): number => {
    if (!(x > 0)) return 0;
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

type Points = readonly [number, number, number, number];
export const CURVES = {
  out: [0, 0, 0.58, 1],
  outStrong: [0.22, 1, 0.36, 1],
  in: [0.42, 0, 1, 1],
  inOut: [0.42, 0, 0.58, 1],
  overshoot: [0.34, 1.56, 0.64, 1],
} as const satisfies Record<string, Points>;

type Role = keyof typeof CURVES;
const each = <T>(make: (points: Points) => T) =>
  Object.fromEntries(Object.entries(CURVES).map(([role, points]) => [role, make(points)])) as Record<Role, T>;

export const EASE = each((points) => `cubic-bezier(${points.join(', ')})`);
export const ease = each((points) => cubicBezier(...points));

export const DURATION = { sm: 150, md: 250, lg: 350, xl: 560 } as const;
export const FADE_MS = DURATION.sm;
export const FADE_OUT_MS = 120;
