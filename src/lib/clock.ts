import { useSyncExternalStore } from 'react';

export type Clock = {
  get(): number;
  set(next: number | ((time: number) => number)): void;
  subscribe(listener: () => void): () => void;
};

export function createClock(): Clock {
  let time = 0;
  const listeners = new Set<() => void>();
  return {
    get: () => time,
    set(next) {
      const value = typeof next === 'function' ? next(time) : next;
      if (Object.is(value, time)) return;
      time = value;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export function useClockTime(clock: Clock): number {
  return useSyncExternalStore(clock.subscribe, clock.get, clock.get);
}

export function useClockValue<T extends string | number | boolean | null>(
  clock: Clock,
  select: (time: number) => T,
): T {
  const read = () => select(clock.get());
  return useSyncExternalStore(clock.subscribe, read, read);
}
