import { useEffect, useRef } from 'react';
import type { LastMove } from './world';

const MOVE_SOUND_URL = '/sounds/move.mp3';
const PLAYER_COUNT = 4;
const VOLUME = 0.5;

let players: HTMLAudioElement[] | null = null;
let nextPlayer = 0;

function playMoveSound(): void {
  players ??= Array.from({ length: PLAYER_COUNT }, () => {
    const audio = new Audio(MOVE_SOUND_URL);
    audio.preload = 'auto';
    audio.volume = VOLUME;
    return audio;
  });
  const player = players[nextPlayer];
  nextPlayer = (nextPlayer + 1) % PLAYER_COUNT;
  player.currentTime = 0;
  void player.play().catch(() => undefined);
}

type MoveSoundKey = string | null;

export function moveSoundKey(lastMove: LastMove | null): MoveSoundKey {
  if (!lastMove) return null;
  return `${lastMove.fromF}${lastMove.fromR}${lastMove.toF}${lastMove.toR}@${lastMove.t}`;
}

export function shouldPlayMoveSound(
  previous: MoveSoundKey,
  current: MoveSoundKey,
  enabled: boolean,
): boolean {
  return enabled && current !== null && previous !== current;
}

export function moveSoundEnabled(draft: string): boolean {
  return draft !== '0';
}

export function useMoveSound(key: MoveSoundKey, enabled: boolean): void {
  const previous = useRef<MoveSoundKey>(key);

  useEffect(() => {
    const play = shouldPlayMoveSound(previous.current, key, enabled);
    previous.current = key;
    if (play) playMoveSound();
  }, [key, enabled]);
}
