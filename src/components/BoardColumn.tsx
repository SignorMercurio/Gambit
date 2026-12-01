// The board column: the board, the subtitle strip and the transport. It is the
// one subtree that follows the playback clock frame by frame; `App` and the
// editor panel re-render only when state or the reached event changes.

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AskCard } from './AskCard';
import { Board } from './Board';
import { useLatest } from './useLatest';
import { useRovingTabIndex } from './useRovingTabIndex';
import type { BoardOrientation } from '../lib/boardOrientation';
import type { GameState } from '../lib/chess';
import { useClockTime, type Clock } from '../lib/clock';
import { moveSoundKey, useMoveSound } from '../lib/moveSound';
import {
  TIMELINE_ZOOMS,
  type TimelineZoom,
  nearestPin,
  playheadScroll,
  timelineTicks,
} from '../lib/playback';
import { formatSubtitleText, getActiveSubtitle, type SubtitleCue } from '../lib/subtitles';
import { activeAskAt, fmtTime, parseTime, type TimelineEvent } from '../lib/timeline';
import { markerColors, markerForms, markerKindFor, markerLanes } from '../lib/tokens';
import { worldFrameAtTime, type WorldBuild } from '../lib/world';

type PlayState = 'play' | 'pause' | 'replay';

// Transport glyphs live at module scope: this column re-renders every playback
// frame, and a stable element identity lets React bail out of the subtree.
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
      <path d="M7 5 L19 12 L7 19 Z" fill="currentColor" />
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

const SPEEDS = [0.5, 1, 2, 4];

// The zoomed ruler's edge fades say which way it continues.
function syncEdges(view: HTMLElement) {
  view.toggleAttribute('data-more-start', view.scrollLeft > 1);
  view.toggleAttribute('data-more-end', view.scrollLeft + view.clientWidth < view.scrollWidth - 1);
}

// A pointer press lands on whichever pin's hit box is DOM-last, so it is
// re-aimed at the pin nearest in x within the hit pin's lane. The hit box
// bounds the snap distance: a press outside every box reaches the scrubber.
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

// What the transport keymap reads from a key event; the window's native event
// and the scrub range's React event both satisfy it.
export type TransportKey = {
  code: string;
  repeat: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
};

const PLAY_LABELS: Record<PlayState, string> = {
  play: 'Play',
  pause: 'Pause',
  replay: 'Restart playback',
};

// The time readout. Its current time is click-to-edit, like a Moves time chip:
// Enter or blur seeks the typed time (anything `parseTime` reads) clamped to
// 0…duration, Escape cancels, and an unparseable value never seeks but flashes
// vermillion. The clock runs on underneath; the input holds its own text and
// keeps the text's box, `ch`-sized to it.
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
  // A rejected seek flashes the time; the class clears on animationend.
  const [rejected, setRejected] = useState(false);
  const cancelled = useRef(false);
  const restoreFocus = useRef(false);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Opening focuses and selects the prefill; Enter or Escape hands focus back
  // to the time (a click elsewhere keeps its own focus).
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
              // Focus returns to the time button before this key's keypress,
              // which would otherwise click it and reopen the editor.
              e.preventDefault();
              restoreFocus.current = true;
              e.currentTarget.blur();
            } else if (e.key === 'Escape') {
              // Escape cancels the edit only; on the window it leaves Present.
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
          title="Edit to seek"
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
  // Time-sorted asks only: `activeAskAt` searches these every frame.
  asks: TimelineEvent[];
  worldBuild: WorldBuild;
  errorLines: ReadonlySet<number>;
  subtitleCues: SubtitleCue[];
  duration: number;
  orientation: BoardOrientation;
  // The Script tab outside present mode; a running replay still disables gestures.
  editable: boolean;
  playing: boolean;
  onPauseToggle: () => void;
  onSeek: (t: number) => void;
  onTransportKey: (e: TransportKey) => boolean;
  speed: number;
  onSpeed: (speed: number) => void;
  moveSoundOn: boolean;
  onToggleMoveSound: () => void;
  // Gestures pass the frame they were drawn on: Board captures these at
  // pointer-down, so a commit uses the time and position the author saw.
  onGestureLine: (body: string, time: number) => void;
  onMoveGesture: (from: string, to: string, time: number, chessState: GameState) => void;
  onMoveRejected: (from: string, time: number, chessState: GameState) => void;
  // Present-only buttons, riding the floating transport.
  presentControls: ReactNode;
};

export function BoardColumn(p: BoardColumnProps) {
  const { clock, events, duration, speed, moveSoundOn, onSpeed, onToggleMoveSound, onSeek } = p;
  const { errorLines, subtitleCues, asks } = p;
  const time = useClockTime(clock);

  // A successful `rp` selects one of its mainline frames by the clock.
  const worldFrame = worldFrameAtTime(p.worldBuild, events, time);
  const world = worldFrame.snapshot;

  // Keyed by the drawn frame, not the event behind it, so every landing sounds
  // through one rule.
  useMoveSound(moveSoundKey(world.lastMove), moveSoundOn);

  const activeSubtitle = getActiveSubtitle(subtitleCues, time);
  const activeSubtitleText = activeSubtitle ? formatSubtitleText(activeSubtitle.text) : '';
  // A live question card takes the subtitle strip; an overlapping cue yields.
  const activeAsk = activeAskAt(asks, time);

  // The strip is as tall as the tallest cue or question it will ever show:
  // every one is laid out, hidden, in the live cue's own grid cell, so the
  // track's height is a property of the files, never of the playhead.
  // Two memos: `asks` is rebuilt on every script edit, the cues only when the
  // SRT changes, and a long SRT is the expensive half.
  const sizerCues = useMemo(
    () => subtitleCues.map((cue, i) => <p key={i}>{formatSubtitleText(cue.text)}</p>),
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

  // Ruler zoom is view state: it widens the track inside the ruler's viewport
  // and never touches the clock.
  const [zoom, setZoom] = useState<TimelineZoom>(1);
  const viewRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  // What a zoom change holds still: a point of the track (as a fraction) and
  // the screen x it sat at.
  const zoomAnchorRef = useRef<{ frac: number; x: number } | null>(null);
  const zoomRef = useLatest(zoom);
  // `clientX` anchors the pointer (wheel zoom); otherwise the playhead when it
  // is in view, else the viewport's centre.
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
      zoomAnchorRef.current = { frac: (x - trackBox.left) / trackBox.width, x };
      // Fit is not a scroll container, so its offset is cleared while it still is one.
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
    if (view && track && anchor && zoom > 1) {
      const trackBox = track.getBoundingClientRect();
      view.scrollLeft += trackBox.left + anchor.frac * trackBox.width - anchor.x;
    }
    if (view) syncEdges(view);
  }, [zoom]);
  // Follow the playhead on a zoomed ruler, by `playheadScroll`'s rule.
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
    if (next !== null) view.scrollLeft = next;
  });
  // Ctrl/Cmd+wheel (a trackpad pinch arrives as one) steps the zoom about the
  // pointer. A native listener: React's wheel listener is passive, and this
  // must cancel the browser's own page zoom.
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

  // Clock-independent rows are memoized so a tick skips them.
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
  // Rate, SFX and ruler zoom share one wrapper: the transport grid names one cell per
  // child, so a second bare child would auto-place into a free cell.
  const transportPrefs = useMemo(
    () => (
      <div className="transport-prefs">
        <div className="speed-group" role="group" aria-label="Playback speed">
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
          aria-label="Move SFX"
          onClick={onToggleMoveSound}
        >
          SFX
        </button>
        {/* One button cycles the levels; the ruler itself shows the result. */}
        <button
          type="button"
          className="mute-btn"
          aria-pressed={zoom > 1}
          aria-label={`Timeline zoom, ${zoom}×`}
          title={`Timeline zoom ${zoom}× (Ctrl/⌘+scroll on the ruler)`}
          onClick={() =>
            zoomTo(TIMELINE_ZOOMS[(TIMELINE_ZOOMS.indexOf(zoom) + 1) % TIMELINE_ZOOMS.length])
          }
        >
          Zoom
        </button>
      </div>
    ),
    [speed, moveSoundOn, onSpeed, onToggleMoveSound, zoom, zoomTo],
  );

  const playState: PlayState = p.playing ? 'pause' : time >= duration ? 'replay' : 'play';
  const playLabel = PLAY_LABELS[playState];
  const currentTimeText = fmtTime(time, 'always');
  const durationText = fmtTime(duration, 'always');
  const timeRangeText = `${currentTimeText} of ${durationText}`;

  // One roving tab stop for the whole pin row (toolbar pattern): arrows walk
  // pins, Tab leaves the row.
  const pinsRoving = useRovingTabIndex<HTMLDivElement>('.marker');

  // The pin under the pointer's aim, marked `data-aim` for the hover growth.
  // Imperative, like the roving stop, so pointer motion never re-renders.
  const aimRef = useRef<HTMLElement | null>(null);

  // Error lines pin too, so a broken line can be seen and sought. Pins stay in
  // time order in one toolbar; `data-lane` only places them.
  const timelinePins = useMemo(() => {
    const setAim = (pin: HTMLElement | null) => {
      if (aimRef.current === pin) return;
      aimRef.current?.removeAttribute('data-aim');
      pin?.setAttribute('data-aim', '');
      aimRef.current = pin;
    };
    const pinAt = (ev: React.PointerEvent | React.MouseEvent) => {
      const pin = (ev.target as Element).closest<HTMLElement>('.marker');
      return pin && aimedPin(pin, ev.clientX);
    };
    return (
      <div
        className="timeline-pins"
        role="toolbar"
        aria-orientation="horizontal"
        aria-label="Event markers"
        ref={pinsRoving.ref}
        onKeyDown={pinsRoving.onKeyDown}
        onFocus={pinsRoving.onFocus}
        onPointerMove={(ev) => setAim(pinAt(ev))}
        onPointerLeave={() => setAim(null)}
        onClick={(ev) => {
          // detail 0 is a keyboard activation: the focused pin, not an aim.
          const pin =
            ev.detail === 0
              ? (ev.target as Element).closest<HTMLElement>('.marker')
              : pinAt(ev);
          if (pin) onSeek(Number(pin.dataset.t));
        }}
      >
        {events.map((e, i) => {
          // Parse errors are error events; runtime errors (illegal SAN, bad
          // FEN) are move/fen events whose line the world walk rejected.
          const kind = 'error' in e ? 'err' : markerKindFor(e.kind, e.line, errorLines);
          const isErr = kind === 'err';
          return (
            <button
              type="button"
              key={i}
              className="marker"
              data-form={markerForms[kind]}
              data-lane={markerLanes[kind]}
              data-t={e.t}
              title={isErr ? `L${e.line} ${e.raw} — script error` : e.raw}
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
  }, [events, errorLines, duration, onSeek, pinsRoving]);

  return (
    <div className="board-col">
      <Board
        boardRef={p.boardRef}
        positions={world.positions}
        lastMove={world.lastMove}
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
        onArrowGesture={(from, to) => p.onGestureLine(`${from}->${to}`, time)}
        onHighlightGesture={(sq) => p.onGestureLine(`hl ${sq}`, time)}
      />

      <div
        className={`subtitle-strip ${activeAsk ? 'is-ask' : activeSubtitle ? '' : 'is-empty'} ${
          // A script with questions needs the subtitle track even without an SRT.
          subtitleCues.length === 0 && asks.length === 0 ? 'no-track' : ''
        }`}
        style={activeAsk ? ({ '--ask-ink': markerColors.ask } as CSSProperties) : undefined}
        aria-live="polite"
        aria-atomic="true"
      >
        {activeAsk ? <AskCard ask={activeAsk} time={time} /> : <p>{activeSubtitleText}</p>}
        {subtitleSizer}
      </div>

      <div className="controls" role="group" aria-label="Playback controls">
        <button
          type="button"
          className="play-btn"
          onClick={p.onPauseToggle}
          aria-label={`${playLabel} (space)`}
        >
          {PLAY_GLYPHS[playState]}
        </button>
        {/* Rewind keeps the play state; the play button owns replay from
           the end. */}
        <button
          type="button"
          className="ctrl-btn"
          onClick={() => clock.set(0)}
          aria-label="Rewind to start"
        >
          {REWIND_GLYPH}
        </button>

        <TimeReadout clock={clock} nowText={currentTimeText} totText={durationText} duration={duration} />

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
          {timelinePins}
          <div className="timeline-rail">
            <div className="scrub-fill" style={{ width: `${(time / duration) * 100}%` }} />
          </div>
          {tickRow}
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
              // Scrubbing parks focus here and the window shortcuts skip
              // inputs, so the keymap is mirrored over the native arrows.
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
