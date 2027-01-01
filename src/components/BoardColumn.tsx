import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { CueText } from './CueText';
import { AskCard } from './AskCard';
import { Board } from './Board';
import { useLatest } from './useLatest';
import { useRovingTabIndex } from './useRovingTabIndex';
import { usePill } from './useSlidingMark';
import type { BoardOrientation } from '../lib/boardOrientation';
import type { GameState } from '../lib/chess';
import { useClockTime, type Clock } from '../lib/clock';
import { moveSoundKeyAt, useMoveSound } from '../lib/moveSound';
import {
  TIMELINE_ZOOMS,
  type TimelineZoom,
  type TransportKey,
  nearestPin,
  playheadScroll,
  timelineTicks,
} from '../lib/playback';
import { textLang } from '../lib/cjk';
import { formatSubtitleText, getActiveSubtitle, type SubtitleCue } from '../lib/subtitles';
import { keyHint } from '../lib/palette';
import { DURATION, EASE, FADE_OUT_MS } from '../lib/easing';
import { fadeIn, fadeInNew, glideTo, motionLevel } from '../lib/motion';
import { activeAskAt, fmtTime, parseTime, type TimelineEvent } from '../lib/timeline';
import { markerColors, markerForms, markerLanes, type MarkerKind } from '../lib/tokens';
import { pointTip } from '../lib/tooltip';
import {
  visibleArrow,
  visibleHighlight,
  worldFrameAtTime,
  type BoardArrow,
  type BoardHighlight,
  type WorldBuild,
} from '../lib/world';

type PlayState = 'play' | 'pause' | 'replay';

const PLAY_GLYPHS: Record<PlayState, React.ReactElement> = {
  pause: (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor" />
      <rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor" />
    </svg>
  ),
  replay: (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path
        d="M5 12 a 7 7 0 1 1 14 0 a 7 7 0 1 1 -14 0 M5 5 v6 h6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ),
  play: (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
      <path d="M8 5 L20 12 L8 19 Z" fill="currentColor" />
    </svg>
  ),
};

const REWIND_GLYPH = (
  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
    <path
      d="M5 5 v14 M19 5 L8 12 L19 19 Z"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    />
  </svg>
);

export const SPEEDS = [0.5, 1, 2, 4];

const zoomGlyph = (sign: React.ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    width="15"
    height="15"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <circle cx="10.8" cy="10.8" r="6.3" />
    <path d="m15.5 15.5 4.5 4.5" />
    {sign}
  </svg>
);
const ZOOM_OUT_GLYPH = zoomGlyph(<path d="M8.3 10.8h5" />);
const ZOOM_IN_GLYPH = zoomGlyph(<path d="M8.3 10.8h5M10.8 8.3v5" />);
const ZOOM_MAX_INDEX = TIMELINE_ZOOMS.length - 1;

function syncEdges(view: HTMLElement) {
  view.toggleAttribute('data-more-start', view.scrollLeft > 1);
  view.toggleAttribute('data-more-end', view.scrollLeft + view.clientWidth < view.scrollWidth - 1);
}

function aimedPin(pin: HTMLElement, clientX: number): HTMLElement {
  const lane = Array.from(
    pin.parentElement?.querySelectorAll<HTMLElement>(
      `.marker[data-lane='${pin.dataset.lane}']`,
    ) ?? [],
  );
  const centers = lane.map((el) => {
    const r = el.getBoundingClientRect();
    return r.left + r.width / 2;
  });
  return lane[nearestPin(centers, clientX)] ?? pin;
}

const PLAY_LABELS: Record<PlayState, string> = {
  play: 'Play',
  pause: 'Pause',
  replay: 'Restart playback',
};

const TimeReadout = memo(function TimeReadout({
  clock,
  nowText,
  totText,
  duration,
}: {
  clock: Clock;
  nowText: string;
  totText: string;
  duration: number;
}) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState('');
  const [rejected, setRejected] = useState(false);
  const cancelled = useRef(false);
  const restoreFocus = useRef(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else if (restoreFocus.current) {
      restoreFocus.current = false;
      buttonRef.current?.focus();
    }
  }, [editing]);

  return (
    <div className="time-readout">
      {editing ? (
        <input
          ref={inputRef}
          className="t-now"
          value={val}
          spellCheck={false}
          aria-label="Seek to time"
          style={{ width: `${nowText.length}ch` }}
          onChange={(e) => setVal(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              restoreFocus.current = true;
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              e.stopPropagation();
              cancelled.current = true;
              restoreFocus.current = true;
              e.currentTarget.blur();
            }
          }}
          onBlur={() => {
            setEditing(false);
            const trimmed = val.trim();
            if (cancelled.current || trimmed === '') return;
            const parsed = parseTime(trimmed);
            if (Number.isFinite(parsed)) clock.set(Math.min(duration, Math.max(0, parsed)));
            else setRejected(true);
          }}
        />
      ) : (
        <button
          ref={buttonRef}
          type="button"
          className={`t-now${rejected ? ' chip-rejected' : ''}`}
          data-tip="Edit to seek"
          aria-label={`Current time ${nowText} of ${totText}. Edit to seek.`}
          onAnimationEnd={() => setRejected(false)}
          onClick={() => {
            cancelled.current = false;
            setRejected(false);
            setVal(nowText);
            setEditing(true);
          }}
        >
          {nowText}
        </button>
      )}
      <span className="t-sep" aria-hidden="true">/</span>
      <span className="t-tot" aria-hidden="true">{totText}</span>
    </div>
  );
});

type BoardColumnProps = {
  clock: Clock;
  boardRef: { current: HTMLDivElement | null };
  events: TimelineEvent[];
  asks: TimelineEvent[];
  worldBuild: WorldBuild;
  lineKinds: ReadonlyMap<number, MarkerKind>;
  subtitleCues: SubtitleCue[];
  duration: number;
  orientation: BoardOrientation;
  editable: boolean;
  playing: boolean;
  onPauseToggle: () => void;
  onSeek: (t: number) => void;
  onTransportKey: (e: TransportKey) => boolean;
  speed: number;
  onSpeed: (speed: number) => void;
  moveSoundOn: boolean;
  onToggleMoveSound: () => void;
  onGestureLine: (body: string, time: number, shown?: BoardHighlight | BoardArrow) => void;
  onMoveGesture: (from: string, to: string, time: number, chessState: GameState) => void;
  onMoveRejected: (from: string, time: number, chessState: GameState) => void;
  presentControls: ReactNode;
};

export function BoardColumn(p: BoardColumnProps) {
  const { clock, events, duration, speed, moveSoundOn, onSpeed, onToggleMoveSound, onSeek } = p;
  const { lineKinds, subtitleCues, asks } = p;
  const time = useClockTime(clock);

  const worldFrame = worldFrameAtTime(p.worldBuild, events, time);
  const world = worldFrame.snapshot;

  useMoveSound(moveSoundKeyAt(p.worldBuild, events, time), moveSoundOn);

  const activeSubtitle = getActiveSubtitle(subtitleCues, time);
  const activeSubtitleText = activeSubtitle ? formatSubtitleText(activeSubtitle.text) : '';
  const activeAsk = activeAskAt(asks, time);

  const sizerCues = useMemo(
    () => subtitleCues.map((cue, i) => <CueText key={i} text={formatSubtitleText(cue.text)} />),
    [subtitleCues],
  );
  const subtitleSizer = useMemo(
    () => (
      <div className="subtitle-sizer" aria-hidden="true">
        {sizerCues}
        {asks.map((ask, i) =>
          ask.kind === 'ask' ? <AskCard key={i} ask={ask} time={ask.t} /> : null,
        )}
      </div>
    ),
    [sizerCues, asks],
  );

  const [zoom, setZoom] = useState<TimelineZoom>(1);
  const viewRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const zoomAnchorRef = useRef<{ frac: number; x: number; width: number } | null>(null);
  const zoomFlight = useRef<Animation[]>([]);
  const ticksSeen = useRef(new WeakSet<Element>());
  const zoomRef = useLatest(zoom);
  const zoomTo = useCallback(
    (next: TimelineZoom, clientX?: number) => {
      const view = viewRef.current;
      const track = trackRef.current;
      if (!view || !track || next === zoomRef.current) return;
      const viewBox = view.getBoundingClientRect();
      const trackBox = track.getBoundingClientRect();
      const playX = trackBox.left + (clock.get() / duration) * trackBox.width;
      const x =
        clientX ??
        (playX >= viewBox.left && playX <= viewBox.right ? playX : viewBox.left + viewBox.width / 2);
      zoomAnchorRef.current = { frac: (x - trackBox.left) / trackBox.width, x, width: trackBox.width };
      if (next === 1) view.scrollLeft = 0;
      setZoom(next);
    },
    [clock, duration, zoomRef],
  );
  useLayoutEffect(() => {
    const view = viewRef.current;
    const track = trackRef.current;
    const anchor = zoomAnchorRef.current;
    zoomAnchorRef.current = null;
    for (const a of zoomFlight.current) a.cancel();
    zoomFlight.current = [];
    if (view && track && anchor && zoom > 1) {
      const trackBox = track.getBoundingClientRect();
      view.scrollLeft += trackBox.left + anchor.frac * trackBox.width - anchor.x;
    }
    if (view) syncEdges(view);
    const level = motionLevel();
    fadeInNew(track?.querySelectorAll('.timeline-tick') ?? [], ticksSeen.current, !!anchor && level !== 'none');
    if (!view || !track || !anchor || level !== 'full') return;
    const box = track.getBoundingClientRect();
    const origin = anchor.frac * box.width;
    const timing = { duration: DURATION.sm, easing: EASE.inOut };
    zoomFlight.current = [
      track.animate(
        {
          translate: [`${anchor.x - box.left - origin}px 0px`, '0px 0px'],
          scale: [`${anchor.width / box.width} 1`, '1 1'],
          transformOrigin: [`${origin}px 0px`, `${origin}px 0px`],
        },
        timing,
      ),
      view.animate({ clipPath: ['inset(-24px 0px)', 'inset(-24px 0px)'] }, timing),
    ];
  }, [zoom]);
  const lastFrameRef = useRef({ time, playing: p.playing });
  useLayoutEffect(() => {
    const view = viewRef.current;
    const track = trackRef.current;
    const last = lastFrameRef.current;
    lastFrameRef.current = { time, playing: p.playing };
    const started = p.playing && !last.playing;
    if (zoom === 1 || !view || !track || (time === last.time && !started)) return;
    const xOf = (t: number) => track.offsetLeft + (t / duration) * track.offsetWidth;
    const next = playheadScroll(
      xOf(time),
      view.scrollLeft,
      view.clientWidth,
      p.playing,
      started ? undefined : xOf(last.time),
    );
    if (next !== null) glideTo(view, { left: next }, DURATION.md);
  });
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    let travel = 0;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      travel += e.deltaY;
      if (Math.abs(travel) < 40) return;
      const at = TIMELINE_ZOOMS.indexOf(zoomRef.current);
      const next = TIMELINE_ZOOMS[at + (travel < 0 ? 1 : -1)];
      travel = 0;
      if (next) zoomTo(next, e.clientX);
    };
    view.addEventListener('wheel', onWheel, { passive: false });
    return () => view.removeEventListener('wheel', onWheel);
  }, [zoomTo, zoomRef]);

  const tickRow = useMemo(
    () => (
      <div className="timeline-ticks" aria-hidden="true">
        {timelineTicks(duration, zoom).map((t) => (
          <span key={t} className="timeline-tick" style={{ left: `${(t / duration) * 100}%` }}>
            {fmtTime(t)}
          </span>
        ))}
      </div>
    ),
    [duration, zoom],
  );
  const cueLane = useMemo(
    () => (
      <div className="timeline-cues" aria-hidden="true">
        {subtitleCues.map((cue, i) => (
          <div
            key={i}
            className="timeline-cue"
            data-active={cue === activeSubtitle || undefined}
            style={{
              left: `${(cue.start / duration) * 100}%`,
              width: `${((cue.end - cue.start) / duration) * 100}%`,
            }}
          >
            <span lang={textLang(cue.text)}>{cue.text.split('\n')[0]}</span>
          </div>
        ))}
      </div>
    ),
    [subtitleCues, duration, activeSubtitle],
  );
  const zoomIndex = TIMELINE_ZOOMS.indexOf(zoom);
  const speedRef = useRef<HTMLDivElement>(null);
  usePill(speedRef);
  const transportPrefs = useMemo(
    () => (
      <div className="transport-prefs">
        <div
          className="speed-group"
          ref={speedRef}
          role="group"
          aria-label="Playback speed"
          data-tip={`Slower${keyHint('slower')} · Faster${keyHint('faster')}`}
        >
          {SPEEDS.map((s) => (
            <button
              type="button"
              key={s}
              className="speed-btn"
              aria-pressed={speed === s}
              aria-label={`${s} times speed`}
              onClick={() => onSpeed(s)}
            >
              {s}×
            </button>
          ))}
        </div>
        <button
          type="button"
          className="mute-btn"
          aria-pressed={moveSoundOn}
          aria-label="Move sound"
          data-tip={`Move sound${keyHint('sound')}`}
          onClick={onToggleMoveSound}
        >
          SFX
        </button>
        <div className="zoom-control" role="group" aria-label="Timeline zoom">
          <button
            type="button"
            className="zoom-btn"
            aria-label="Zoom timeline out"
            data-tip="Zoom out"
            disabled={zoomIndex === 0}
            onClick={() => zoomTo(TIMELINE_ZOOMS[zoomIndex - 1])}
          >
            {ZOOM_OUT_GLYPH}
          </button>
          <input
            type="range"
            className="zoom-slider"
            min={0}
            max={ZOOM_MAX_INDEX}
            step={1}
            value={zoomIndex}
            aria-label="Timeline zoom"
            aria-valuetext={`${zoom}×`}
            data-tip={`Timeline zoom ${zoom}× (Ctrl/⌘+scroll on the ruler)`}
            style={{ '--zoom-at': zoomIndex / ZOOM_MAX_INDEX } as CSSProperties}
            onChange={(e) => zoomTo(TIMELINE_ZOOMS[Number(e.target.value)])}
          />
          <button
            type="button"
            className="zoom-btn"
            aria-label="Zoom timeline in"
            data-tip="Zoom in"
            disabled={zoomIndex === ZOOM_MAX_INDEX}
            onClick={() => zoomTo(TIMELINE_ZOOMS[zoomIndex + 1])}
          >
            {ZOOM_IN_GLYPH}
          </button>
        </div>
      </div>
    ),
    [speed, moveSoundOn, onSpeed, onToggleMoveSound, zoom, zoomIndex, zoomTo],
  );

  const playState: PlayState = p.playing ? 'pause' : time >= duration ? 'replay' : 'play';
  const playLabel = PLAY_LABELS[playState];
  const playRef = useRef<HTMLButtonElement>(null);
  const shownPlay = useRef(playState);
  useLayoutEffect(() => {
    if (shownPlay.current === playState) return;
    shownPlay.current = playState;
    const glyph = playRef.current?.firstElementChild;
    const level = motionLevel();
    if (!glyph || level === 'none') return;
    fadeIn(glyph, FADE_OUT_MS);
    if (level === 'full') glyph.animate({ scale: [0.8, 1] }, { duration: FADE_OUT_MS, easing: EASE.out });
  }, [playState]);
  const currentTimeText = fmtTime(time, 'always');
  const durationText = fmtTime(duration, 'always');
  const timeRangeText = `${currentTimeText} of ${durationText}`;

  const pinsRoving = useRovingTabIndex<HTMLDivElement>('.marker');

  const aimRef = useRef<HTMLElement | null>(null);

  const timelinePins = useMemo(() => {
    const setAim = (pin: HTMLElement | null) => {
      if (aimRef.current === pin) return;
      aimRef.current?.removeAttribute('data-aim');
      pin?.setAttribute('data-aim', '');
      aimRef.current = pin;
      pointTip(pin);
    };
    const pinAt = (ev: React.PointerEvent | React.MouseEvent) => {
      const pin = (ev.target as Element).closest<HTMLElement>('.marker');
      return pin && aimedPin(pin, ev.clientX);
    };
    return (
      <div
        className="timeline-pins"
        data-tip-aimed=""
        role="toolbar"
        aria-orientation="horizontal"
        aria-label="Event markers"
        ref={pinsRoving.ref}
        onKeyDown={pinsRoving.onKeyDown}
        onFocus={pinsRoving.onFocus}
        onPointerMove={(ev) => setAim(pinAt(ev))}
        onPointerLeave={() => setAim(null)}
        onClick={(ev) => {
          const pin =
            ev.detail === 0
              ? (ev.target as Element).closest<HTMLElement>('.marker')
              : pinAt(ev);
          if (pin) onSeek(Number(pin.dataset.t));
        }}
      >
        {events.map((e, i) => {
          const kind = lineKinds.get(e.line) ?? 'err';
          const isErr = kind === 'err';
          return (
            <button
              type="button"
              key={i}
              className="marker"
              data-form={markerForms[kind]}
              data-lane={markerLanes[kind]}
              data-t={e.t}
              data-tip={isErr ? `L${e.line} ${e.raw} — script error` : e.raw}
              aria-label={
                isErr
                  ? `Seek to ${fmtTime(e.t, 'auto')}: script error, line ${e.line}: ${e.raw}`
                  : `Seek to ${fmtTime(e.t, 'auto')}: ${e.raw}`
              }
              style={{
                left: `${(e.t / duration) * 100}%`,
                color: markerColors[kind],
              }}
            />
          );
        })}
      </div>
    );
  }, [events, lineKinds, duration, onSeek, pinsRoving]);

  return (
    <div className="board-col">
      <div className="stage">
        <div className="stage-frame">
          <Board
            boardRef={p.boardRef}
            positions={world.positions}
            lastMove={world.lastMove}
            brilliant={world.lastBrilliant}
            highlights={world.highlights}
            arrows={world.arrows}
            captureFlash={world.lastCapture}
            check={world.check}
            mind={world.mind}
            revealedAt={world.revealedAt}
            time={time}
            orientation={p.orientation}
            interactive={p.editable && worldFrame.replaySourceEventIndex === null}
            chessState={world.chessState}
            onMoveRejected={(from) => p.onMoveRejected(from, time, world.chessState)}
            onMoveGesture={(from, to) => p.onMoveGesture(from, to, time, world.chessState)}
            onArrowGesture={(from, to) =>
              p.onGestureLine(`${from}->${to}`, time, visibleArrow(world.arrows, from, to, time))
            }
            onHighlightGesture={(sq) =>
              p.onGestureLine(`hl ${sq}`, time, visibleHighlight(world.highlights, sq, time))
            }
          />

          <div
            className={`subtitle-strip ${activeAsk ? 'is-ask' : ''} ${
              subtitleCues.length === 0 && asks.length === 0 ? 'no-track' : ''
            }`}
            aria-live="polite"
            aria-atomic="true"
          >
            {activeAsk ? <AskCard ask={activeAsk} time={time} /> : <CueText text={activeSubtitleText} />}
            {subtitleSizer}
          </div>
        </div>
      </div>

      <div className="controls" role="group" aria-label="Playback controls">
        <button
          type="button"
          className="play-btn"
          ref={playRef}
          onClick={p.onPauseToggle}
          aria-label={`${playLabel} (space)`}
          data-tip={`${playLabel}${keyHint('play')}`}
        >
          {PLAY_GLYPHS[playState]}
        </button>
        <button
          type="button"
          className="ctrl-btn"
          onClick={() => clock.set(0)}
          aria-label="Rewind to start"
          data-tip={`Rewind to start${keyHint('rewind')}`}
        >
          {REWIND_GLYPH}
        </button>

        <TimeReadout clock={clock} nowText={currentTimeText} totText={durationText} duration={duration} />

        <div className="timeline-labels" aria-hidden="true">
          <span />
          <span>Marks</span>
          <span>Moves</span>
          <span>Subtitles</span>
        </div>

        <div
          className="timeline"
          ref={viewRef}
          data-zoomed={zoom > 1 || undefined}
          onScroll={(e) => syncEdges(e.currentTarget)}
        >
          <div
            className="timeline-track"
            ref={trackRef}
            style={{ '--tl-zoom': zoom } as CSSProperties}
          >
          {tickRow}
          {timelinePins}
          {cueLane}
          <div
            className="playhead"
            style={{ left: `${(time / duration) * 100}%` }}
            aria-hidden="true"
          >
            <div className="playhead-thumb" />
          </div>
          <input
            type="range"
            min={0}
            max={duration}
            step={0.01}
            value={time}
            onChange={(e) => clock.set(parseFloat(e.target.value))}
            onKeyDown={(e) => {
              if (p.onTransportKey(e)) e.preventDefault();
            }}
            className="scrub-input"
            aria-label="Timeline position"
            aria-valuetext={timeRangeText}
          />
          </div>
        </div>

        {transportPrefs}

        {p.presentControls}
      </div>
    </div>
  );
}
