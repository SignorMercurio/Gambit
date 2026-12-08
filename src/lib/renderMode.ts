import type { Clock } from './clock';
import { moveSoundKey, shouldPlayMoveSound } from './moveSound';
import type { TimelineEvent } from './timeline';
import { worldFrameAtTime, type WorldBuild } from './world';

export const RENDER_MODE =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('render');

type RenderSource = { events: TimelineEvent[]; worldBuild: WorldBuild; duration: number };

type RenderHandle = {
  duration(): number;
  seek(time: number): Promise<boolean>;
};

declare global {
  interface Window {
    gambitRender?: RenderHandle;
  }
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

export function installRenderHandle(clock: Clock, source: () => RenderSource): () => void {
  const moveKeyAt = (time: number) => {
    const { events, worldBuild } = source();
    return moveSoundKey(worldFrameAtTime(worldBuild, events, time).snapshot.lastMove);
  };
  let previous = moveKeyAt(clock.get());
  window.gambitRender = {
    duration: () => source().duration,
    async seek(time) {
      clock.set(time);
      const key = moveKeyAt(time);
      const landed = shouldPlayMoveSound(previous, key, true);
      previous = key;
      await nextFrame();
      await nextFrame();
      return landed;
    },
  };
  return () => {
    delete window.gambitRender;
  };
}
