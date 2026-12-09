import { flushSync } from 'react-dom';
import type { Clock } from './clock';
import { moveSoundKey, shouldPlayMoveSound } from './moveSound';
import type { TimelineEvent } from './timeline';
import { worldFrameAtTime, type WorldBuild } from './world';

export const RENDER_MODE =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('render');

type RenderSource = { events: TimelineEvent[]; worldBuild: WorldBuild; duration: number };

type RenderHandle = {
  duration(): number;
  seek(time: number): boolean;
};

declare global {
  interface Window {
    gambitRender?: RenderHandle;
  }
}

export function installRenderHandle(clock: Clock, source: () => RenderSource): () => void {
  const moveKeyAt = (time: number) => {
    const { events, worldBuild } = source();
    return moveSoundKey(worldFrameAtTime(worldBuild, events, time).snapshot.lastMove);
  };
  let previous = moveKeyAt(clock.get());
  window.gambitRender = {
    duration: () => source().duration,
    seek(time) {
      flushSync(() => clock.set(time));
      const key = moveKeyAt(time);
      const landed = shouldPlayMoveSound(previous, key, true);
      previous = key;
      return landed;
    },
  };
  return () => {
    delete window.gambitRender;
  };
}
