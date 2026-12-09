import { useCallback, useEffect, useRef, useState } from 'react';
import {
  clearNarration as clearStoredNarration,
  loadNarration,
  saveNarration,
} from '../lib/narrationStore';
import type { Clock } from '../lib/clock';
import { MAX_SAFE_PLAYBACK_SECONDS } from '../lib/playback';

export type NarrationTrack = { url: string; name: string; duration: number; blob: Blob };

export function useNarration({
  clock,
  playing,
  speed,
}: {
  clock: Clock;
  playing: boolean;
  speed: number;
}) {
  const [narration, setNarration] = useState<NarrationTrack | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingName, setPendingName] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const requestRef = useRef(0);

  const adopt = useCallback(
    (blob: Blob, name: string, source: 'import' | 'restore', request: number) =>
      new Promise<boolean>((done) => {
        const url = URL.createObjectURL(blob);
        const probe = new Audio();
        probe.preload = 'metadata';
        probe.src = url;
        probe.onloadedmetadata = () => {
          probe.onloadedmetadata = probe.onerror = null;
          if (requestRef.current !== request) {
            URL.revokeObjectURL(url);
            done(false);
            return;
          }
          const audioDuration = Number.isFinite(probe.duration)
            ? Math.min(probe.duration, MAX_SAFE_PLAYBACK_SECONDS)
            : 0;
          setError(null);
          setPendingName(null);
          setNarration({ url, name, duration: audioDuration, blob });
          if (source === 'import') void saveNarration({ blob, name });
          done(true);
        };
        probe.onerror = () => {
          probe.onloadedmetadata = probe.onerror = null;
          URL.revokeObjectURL(url);
          done(false);
          if (requestRef.current !== request) return;
          setPendingName(null);
          if (source === 'import') {
            setError(`Could not decode audio file: "${name}"`);
            return;
          }
          void clearStoredNarration();
        };
      }),
    [],
  );

  const importFile = useCallback(
    (file: File) => {
      setPendingName(file.name);
      return adopt(file, file.name, 'import', ++requestRef.current);
    },
    [adopt],
  );

  useEffect(() => {
    const request = requestRef.current;
    void loadNarration().then((stored) => {
      if (!stored || requestRef.current !== request) return;
      void adopt(stored.blob, stored.name, 'restore', request);
    });
    return () => {
      requestRef.current++;
    };
  }, [adopt]);

  const clear = useCallback(() => {
    requestRef.current++;
    setError(null);
    setPendingName(null);
    setNarration(null);
    void clearStoredNarration();
  }, []);

  useEffect(() => () => {
    if (narration) URL.revokeObjectURL(narration.url);
  }, [narration]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el || !narration) return;
    let driftTick: number | null = null;
    const follow = () => {
      const time = clock.get();
      const tick = Math.round(time * 4);
      if (tick === driftTick) return;
      driftTick = tick;
      el.playbackRate = speed;
      const target = Math.min(time, narration.duration);
      if (Math.abs(el.currentTime - target) > 0.25) el.currentTime = target;
      if (playing && time < narration.duration) {
        if (el.paused && !el.ended) {
          el.play().catch(() => {
          });
        }
      } else {
        el.pause();
      }
    };
    follow();
    return clock.subscribe(follow);
  }, [clock, narration, playing, speed]);

  return { narration, pendingName, error, audioRef, importFile, clear };
}
