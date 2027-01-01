import { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { BoardColumn, SPEEDS } from './components/BoardColumn';
import { CommandPalette } from './components/CommandPalette';
import { BOARD_EXPORT_SIZE, downloadBlob } from './lib/boardExport';
import type { BoardOrientation } from './lib/boardOrientation';
import type { MarkerKind } from './lib/tokens';
import * as Chess from './lib/chess';
import { DEFAULT_SCRIPT, DEFAULT_SUBTITLES } from './lib/defaults';
import { DEFAULT_SCRIPT_FILE_NAME, DRAFT_KEYS, DRAFTS_REFUSED, PANEL_NARROW_QUERY, drafts } from './lib/drafts';
import { createClock, useClockValue } from './lib/clock';
import { moveSoundEnabled } from './lib/moveSound';
import { getActiveSubtitle, getSubtitleEnd, parseSrt } from './lib/subtitles';
import { PresentationMoves } from './components/PresentationMoves';
import { PANEL_REGION_ID, SidePanel, type LineJump, type PanelTab } from './components/SidePanel';
import { useBoardExport, type BoardExportState } from './components/useBoardExport';
import { useNarration } from './components/useNarration';
import {
  EMPTY_HISTORY,
  nextHistory,
  eraseAnnotation,
  planLineInsert,
  planMoveGesture,
  type HistoryStep,
  type ScriptEditPlan,
} from './lib/scriptEdit';
import {
  KEYS,
  classifyImport,
  formatKeys,
  keyHint,
  parseIntent,
  shortcutOf,
  type Command,
} from './lib/palette';
import { fmtTime, lastAtLine, lastEventIndexAt, parseScript } from './lib/timeline';
import { useLatest } from './components/useLatest';
import { usePill } from './components/useSlidingMark';
import { buildWorld, setupFromFen, worldFrameAt, type BoardArrow, type BoardHighlight } from './lib/world';
import {
  landBetween,
  playbackDuration,
  stepEventIndex,
  stepTenth,
  transportAction,
  type TransportKey,
} from './lib/playback';
import { RENDER_MODE, installRenderHandle } from './lib/renderMode';
import { DURATION, EASE } from './lib/easing';
import { reflow, type Parts } from './lib/motion';
import { useGhostExit } from './components/useGhostExit';
import { THEME_KEY, THEMES, parseTheme, themeAttribute, type Theme } from './lib/theme';

const EXPORT_LABELS: Record<BoardExportState['status'], string> = {
  idle: 'Export PNG',
  exporting: 'Exporting…',
  success: 'Saved',
  error: 'Retry PNG',
};
const EXPORT_GLYPHS: Record<BoardExportState['status'], string> = {
  idle: 'PNG',
  exporting: '…',
  success: '✓',
  error: '!',
};

const THEME_LABELS: Record<Theme, string> = { system: 'System', light: 'Light', dark: 'Dark' };
const themeIcon = (shape: React.ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    width="14"
    height="14"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {shape}
  </svg>
);
const PANEL_ICON = themeIcon(
  <>
    <rect x="3" y="4.5" width="18" height="15" rx="2" />
    <path d="M14.5 4.5v15" />
  </>,
);
const DRAWER_INERT = '.title-block, .header-actions, .stage, .controls';
const subscribeNarrow = (notify: () => void) => {
  const query = window.matchMedia(PANEL_NARROW_QUERY);
  query.addEventListener('change', notify);
  return () => query.removeEventListener('change', notify);
};
const readNarrow = () => window.matchMedia(PANEL_NARROW_QUERY).matches;
const THEME_ICONS: Record<Theme, React.ReactElement> = {
  system: themeIcon(
    <>
      <rect x="3" y="4.5" width="18" height="12" rx="2" />
      <path d="M8.5 20h7M12 16.5V20" />
    </>,
  ),
  light: themeIcon(
    <>
      <circle cx="12" cy="12" r="3.6" />
      <path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M5.6 18.4l1.6-1.6M16.8 7.2l1.6-1.6" />
    </>,
  ),
  dark: themeIcon(<path d="M20 14.2A8 8 0 0 1 9.8 4a8 8 0 1 0 10.2 10.2z" />),
};

const PRESENT_IDLE_MS = 2000;
const NOTICE_MS = 8000;
const IMPORT_ACCEPT = '.gambit,.txt,.srt,text/plain,audio/*';

type Notice = { id: number; text: string; undo?: () => void; scope?: 'script' | 'subtitles' };
const STORAGE_NOTICE: Notice = { id: 0, text: DRAFTS_REFUSED };

const SCRIPT_CHANGED_DURING_GESTURE_ERROR =
  'Cannot record this gesture because the script changed while the pointer was held. Try again from the updated position.';
const MAX_TEXT_IMPORT_BYTES = 1_000_000;

const TYPING_SELECTOR = 'input:not([type="range"]), textarea, [contenteditable="true"]';
const SPACE_EXEMPT = `${TYPING_SELECTOR}, input, select`;

const STAGE_MOTION = { plates: { dock: '::before' }, slideIn: { panel: 16, moves: 16 } };
const stageParts = (): Parts => {
  const q = (selector: string) => document.querySelector(selector);
  return {
    header: q('.header'),
    board: q('.board-wrap'),
    strip: q('.subtitle-strip'),
    dock: q('.controls'),
    play: q('.play-btn'),
    rewind: q('.ctrl-btn'),
    time: q('.time-readout'),
    labels: q('.timeline-labels'),
    timeline: q('.timeline'),
    prefs: q('.transport-prefs'),
    exits: q('.present-controls'),
    panel: q('.side-col'),
    veil: q('.panel-veil'),
    moves: q('.present-moves'),
  };
};
const reflowStage = (apply: () => void, duration: number, easing?: string) =>
  reflow(stageParts, () => flushSync(apply), duration, { ...STAGE_MOTION, easing });

const lostWork = (lost: string, next: string) => lost.trim() !== '' && lost !== next;
const ARROW_EXEMPT = `${SPACE_EXEMPT}, [role="toolbar"], [role="tablist"]`;

function useDraftText(key: string, fallback: string) {
  const [value, setValue] = useState(() => drafts.read(key, fallback));
  useEffect(() => {
    const id = window.setTimeout(() => drafts.save(key, value), 300);
    const flush = () => drafts.save(key, value);
    window.addEventListener('pagehide', flush);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('pagehide', flush);
    };
  }, [key, value]);
  return [value, setValue] as const;
}

function importTextFile(
  file: File,
  latestRead: { current: number },
  onRead: (text: string, fileName: string) => void,
  setError: (message: string | null) => void,
): void {
  setError(null);
  const request = ++latestRead.current;
  if (file.size > MAX_TEXT_IMPORT_BYTES) {
    setError(`Could not import "${file.name}": text files are limited to 1\u00a0MB.`);
    return;
  }
  file.text().then(
    (text) => {
      if (latestRead.current === request) onRead(text, file.name);
    },
    () => {
      if (latestRead.current === request) setError(`Could not read "${file.name}".`);
    },
  );
}

export default function App() {
  const [scriptText, setScriptText] = useDraftText(DRAFT_KEYS.script, DEFAULT_SCRIPT);
  const [scriptFileName, setScriptFileName] = useState<string | null>(null);
  const [subtitleText, setSubtitleText] = useDraftText(DRAFT_KEYS.subtitles, DEFAULT_SUBTITLES);
  const [subtitleFileName, setSubtitleFileName] = useState<string | null>(null);
  const [fenText, setFenText] = useDraftText(DRAFT_KEYS.fen, Chess.STARTING_FEN);
  const [orientationRaw, setOrientation] = useDraftText(DRAFT_KEYS.orientation, 'white');
  const orientation: BoardOrientation = orientationRaw === 'black' ? 'black' : 'white';
  const events = useMemo(() => parseScript(scriptText), [scriptText]);
  const asks = useMemo(() => events.filter((e) => e.kind === 'ask'), [events]);
  const subtitleResult = useMemo(() => parseSrt(subtitleText), [subtitleText]);
  const subtitleCues = subtitleResult.cues;
  const initialSetup = useMemo(() => setupFromFen(fenText), [fenText]);
  const worldBuild = useMemo(
    () => buildWorld(events, initialSetup),
    [events, initialSetup],
  );

  const [clock] = useState(createClock);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [tab, setTab] = useState<PanelTab>('script');
  const [present, setPresent] = useState(RENDER_MODE);
  const [presentPgnRaw, setPresentPgn] = useDraftText(DRAFT_KEYS.presentPgn, '0');
  const presentPgn = presentPgnRaw === '1';
  const [panelRaw, setPanelRaw] = useDraftText(DRAFT_KEYS.panel, '1');
  const narrow = useSyncExternalStore(subscribeNarrow, readNarrow);
  const [drawer, setDrawer] = useState(false);
  const panelOpen = narrow ? drawer : panelRaw !== '0';
  const panelShown = panelOpen && !present;
  const drawerShown = narrow && panelShown;
  const panelBtnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useLatest({ open: panelOpen, narrow, present });
  const setPanel = useCallback(
    (next?: boolean) => {
      const { open, narrow, present } = panelRef.current;
      const opening = next ?? !open;
      if (opening === open || present) return;
      const within = document.activeElement?.closest('.side-col') != null;
      reflowStage(
        () => (narrow ? setDrawer(opening) : setPanelRaw(opening ? '1' : '0')),
        DURATION.xl,
        EASE.outStrong,
      );
      const target = opening
        ? narrow && document.querySelector<HTMLElement>('.side-col [role="tab"][aria-selected="true"]')
        : (within || narrow) && panelBtnRef.current;
      if (target) target.focus({ preventScroll: true });
    },
    [panelRef, setPanelRaw],
  );
  useEffect(() => {
    if (!narrow) setDrawer(false);
  }, [narrow]);
  useEffect(() => {
    if (!drawerShown) return;
    const behind = [...document.querySelectorAll<HTMLElement>(DRAWER_INERT)];
    for (const el of behind) el.inert = true;
    return () => {
      for (const el of behind) el.inert = false;
    };
  }, [drawerShown]);
  const [moveSoundRaw, setMoveSoundDraft] = useDraftText(DRAFT_KEYS.moveSound, '1');
  const moveSoundOn = moveSoundEnabled(moveSoundRaw);
  const [themeRaw, setTheme] = useDraftText(THEME_KEY, 'system');
  const theme = parseTheme(themeRaw);
  useLayoutEffect(() => {
    const forced = themeAttribute(theme, RENDER_MODE);
    if (forced) document.documentElement.dataset.theme = forced;
    else delete document.documentElement.dataset.theme;
  }, [theme]);
  const [chromeHidden, setChromeHidden] = useState(false);
  const chromeHiddenRef = useLatest(chromeHidden);
  const scriptTextRef = useLatest(scriptText);
  const playingRef = useLatest(playing);
  const subtitleRef = useLatest({ text: subtitleText, fileName: subtitleFileName });
  const [history, setHistory] = useState(EMPTY_HISTORY);
  const historyRef = useLatest(history);
  const [notice, setNotice] = useState<Notice | null>(null);
  const noticeIdRef = useRef(0);
  const [paletteOpen, setPaletteOpen] = useState<false | 'keys' | 'pointer'>(false);
  const paletteOpenRef = useLatest(paletteOpen);
  const [dropping, setDropping] = useState(false);
  const [jump, setJump] = useState<LineJump | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [errorsExpanded, setErrorsExpanded] = useState(false);
  const [scriptEditError, setScriptEditError] = useState<string | null>(null);
  const [scriptImportError, setScriptImportError] = useState<string | null>(null);
  const [subtitleImportError, setSubtitleImportError] = useState<string | null>(null);

  const boardRef = useRef<HTMLDivElement | null>(null);
  const { state: boardExport, exportBoard } = useBoardExport({ boardRef, clock });
  const boardExportError = boardExport.status === 'error' ? boardExport.message : null;
  const exporting = boardExport.status === 'exporting';

  const narrationTrack = useNarration({ clock, playing, speed });
  const { narration, importFile: adoptNarration, clear: clearNarration } = narrationTrack;
  const narrationRef = useLatest(narration);

  const notify = useCallback((text: string, undo?: () => void, scope?: Notice['scope']) => {
    setNotice({ id: ++noticeIdRef.current, text, undo, scope });
  }, []);
  const dropNotice = useCallback(
    (scope: Notice['scope']) => setNotice((n) => (n?.scope === scope ? null : n)),
    [],
  );
  const runNoticeUndo = () => {
    setNotice(null);
    notice?.undo?.();
  };
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), NOTICE_MS);
    return () => window.clearTimeout(id);
  }, [notice]);
  const draftsRefused = useSyncExternalStore(drafts.subscribe, drafts.refused);
  const shownNotice = notice ?? (draftsRefused ? STORAGE_NOTICE : null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const veilRef = useRef<HTMLDivElement>(null);
  useGhostExit(noticeRef, shownNotice?.id);
  useGhostExit(veilRef, dropping);

  const duration = useMemo(() => {
    return playbackDuration(
      worldBuild.visualEndTime,
      getSubtitleEnd(subtitleCues),
      narration?.duration,
    );
  }, [worldBuild.visualEndTime, subtitleCues, narration]);

  useEffect(() => {
    clock.set((t) => Math.min(t, duration));
  }, [clock, duration]);

  const renderSourceRef = useLatest({ events, worldBuild, duration });
  useEffect(
    () => (RENDER_MODE ? installRenderHandle(clock, () => renderSourceRef.current) : undefined),
    [clock, renderSourceRef],
  );

  const latestScriptReadRef = useRef(0);
  const latestSubtitleReadRef = useRef(0);

  const applyScript = useCallback(
    (text: string, step: HistoryStep, fileName: string | null = null) => {
      latestScriptReadRef.current++;
      const prior = scriptTextRef.current;
      setScriptText(text);
      setScriptFileName(fileName);
      setHistory((h) => nextHistory(h, prior, text, step));
      setScriptEditError(null);
      dropNotice('script');
    },
    [setScriptText, scriptTextRef, dropNotice],
  );

  const travel = useCallback(
    (step: 'undo' | 'redo') => {
      const stack = historyRef.current[step];
      if (stack.length > 0) applyScript(stack[stack.length - 1], step);
    },
    [applyScript, historyRef],
  );
  const undo = useCallback(() => travel('undo'), [travel]);
  const redo = useCallback(() => travel('redo'), [travel]);

  const replaceScript = useCallback(
    (text: string, label: string, fileName: string | null = null) => {
      const lost = scriptTextRef.current;
      applyScript(text, 'push', fileName);
      notify(label, lostWork(lost, text) ? undo : undefined, 'script');
    },
    [applyScript, notify, scriptTextRef, undo],
  );

  const onScriptTextEdit = useCallback(
    (text: string) => {
      applyScript(text, 'type');
      setScriptImportError(null);
    },
    [applyScript],
  );

  const applySubtitles = useCallback(
    (text: string, fileName: string | null = null) => {
      latestSubtitleReadRef.current++;
      setSubtitleText(text);
      setSubtitleFileName(fileName);
      setSubtitleImportError(null);
      dropNotice('subtitles');
    },
    [setSubtitleText, dropNotice],
  );

  const replaceSubtitles = useCallback(
    (text: string, fileName: string) => {
      const lost = subtitleRef.current;
      applySubtitles(text, fileName);
      notify(
        `Imported ${fileName} as subtitles`,
        lostWork(lost.text, text) ? () => applySubtitles(lost.text, lost.fileName) : undefined,
        'subtitles',
      );
    },
    [applySubtitles, notify, subtitleRef],
  );

  const importScriptText = useCallback(
    (text: string, fileName: string) => replaceScript(text, `Imported ${fileName} as script`, fileName),
    [replaceScript],
  );

  const onImportScript = useCallback(
    (file: File) => importTextFile(file, latestScriptReadRef, importScriptText, setScriptImportError),
    [importScriptText],
  );

  const onImportSubtitles = useCallback(
    (file: File) => importTextFile(file, latestSubtitleReadRef, replaceSubtitles, setSubtitleImportError),
    [replaceSubtitles],
  );

  const restoreNarration = useCallback(
    (track: { blob: Blob; name: string }) =>
      void adoptNarration(new File([track.blob], track.name, { type: track.blob.type })),
    [adoptNarration],
  );

  const onImportNarration = useCallback(
    (file: File) => {
      const lost = narrationRef.current;
      void adoptNarration(file).then((adopted) => {
        if (!adopted) return;
        notify(`Imported ${file.name} as narration`, lost ? () => restoreNarration(lost) : undefined);
      });
    },
    [adoptNarration, narrationRef, notify, restoreNarration],
  );

  const onRemoveNarration = useCallback(() => {
    const lost = narrationRef.current;
    if (!lost) return;
    clearNarration();
    notify(`Removed ${lost.name}`, () => restoreNarration(lost));
  }, [clearNarration, narrationRef, notify, restoreNarration]);

  const importAny = useCallback(
    (file: File) => {
      const kind = classifyImport(file.name, file.type);
      if (kind === 'narration') return onImportNarration(file);
      if (!kind) {
        return notify(`Can't import ${file.name}. Use a script, .srt subtitles, or audio.`);
      }
      const [latestRead, setError] =
        kind === 'script'
          ? ([latestScriptReadRef, setScriptImportError] as const)
          : ([latestSubtitleReadRef, setSubtitleImportError] as const);
      importTextFile(
        file,
        latestRead,
        (text, fileName) =>
          classifyImport(fileName, file.type, text) === 'subtitles'
            ? replaceSubtitles(text, fileName)
            : importScriptText(text, fileName),
        setError,
      );
    },
    [importScriptText, notify, onImportNarration, replaceSubtitles],
  );
  const importAnyRef = useLatest(importAny);

  useEffect(() => {
    if (RENDER_MODE) return;
    let depth = 0;
    const carriesFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const onDragEnter = (e: DragEvent) => {
      if (carriesFiles(e) && ++depth === 1) setDropping(true);
    };
    const onDragLeave = (e: DragEvent) => {
      if (carriesFiles(e) && --depth <= 0) {
        depth = 0;
        setDropping(false);
      }
    };
    const onDragOver = (e: DragEvent) => {
      if (carriesFiles(e)) e.preventDefault();
    };
    const onDrop = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDropping(false);
      for (const file of e.dataTransfer?.files ?? []) importAnyRef.current(file);
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [importAnyRef]);

  const lastTickRef = useRef<number | null>(null);
  useEffect(() => {
    if (!playing) {
      lastTickRef.current = null;
      return;
    }
    function tick(now: number) {
      if (lastTickRef.current == null) lastTickRef.current = now;
      const dt = (now - lastTickRef.current) / 1000;
      lastTickRef.current = now;
      const next = Math.min(duration, clock.get() + dt * speed);
      clock.set(next);
      if (next >= duration) setPlaying(false);
      raf = requestAnimationFrame(tick);
    }
    let raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [clock, playing, speed, duration]);

  const { scriptErrors, snapshots, rejectedEventIndexes } = worldBuild;

  const showPresentPgn = present && presentPgn;
  const presentationEventIndex = useClockValue(clock, (t) => {
    if (!showPresentPgn) return -1;
    const reached = lastEventIndexAt(events, t);
    return worldFrameAt(worldBuild, reached, t).replaySourceEventIndex ?? reached;
  });

  const errorLines = useMemo(
    () => new Set(scriptErrors.map((er) => er.line)),
    [scriptErrors],
  );

  const lineKinds = useMemo(() => {
    const kinds = new Map<number, MarkerKind>();
    for (const e of events) {
      kinds.set(e.line, 'error' in e || errorLines.has(e.line) ? 'err' : e.kind);
    }
    return kinds;
  }, [events, errorLines]);
  const activeLine = useClockValue(clock, (t) => events[lastEventIndexAt(events, t)]?.line ?? 0);
  const activeSubtitleLine = useClockValue(
    clock,
    (t) => getActiveSubtitle(subtitleCues, t)?.line ?? 0,
  );

  const seekEvent = useCallback(
    (t: number) => {
      clock.set(
        playingRef.current ? t : landBetween(t, events[lastEventIndexAt(events, t) + 1]?.t),
      );
    },
    [clock, events],
  );

  const gestureIsStale = (): boolean => {
    if (scriptTextRef.current === scriptText) return false;
    setScriptEditError(SCRIPT_CHANGED_DURING_GESTURE_ERROR);
    return true;
  };

  const applyEditPlan = (plan: ScriptEditPlan) => {
    if (plan.kind === 'conflict') {
      setScriptEditError(plan.error);
      return;
    }
    applyScript(plan.text, 'push');
    if (!playingRef.current) clock.set(landBetween(plan.t, plan.nextT));
  };

  const recordGestureLine = (body: string, time: number, shown?: BoardHighlight | BoardArrow) => {
    if (gestureIsStale()) return;
    const erased = shown ? eraseAnnotation(events, scriptText, shown) : null;
    if (erased != null) {
      applyScript(erased, 'push');
      return;
    }
    applyEditPlan(planLineInsert(events, scriptText, time, body));
  };

  const onMoveRejected = (from: string, time: number, chessState: Chess.GameState) => {
    const reason = Chess.explainNoMoves(chessState, from);
    if (!reason) return;
    setScriptEditError(`Can't move from ${from} at ${fmtTime(time, 'always')}: ${reason}.`);
  };

  const onMoveGesture = (from: string, to: string, time: number, chessState: Chess.GameState) => {
    if (gestureIsStale()) return;
    const candidates = Chess.movesBetween(chessState, from, to);
    const mv = candidates.find((m) => !m.promotion || m.promotion === 'q');
    if (!mv) return;
    const san = Chess.sanForMove(chessState, mv);
    const matchesScripted = (scriptedSan: string) => {
      const scripted = Chess.parseSAN(scriptedSan, chessState);
      return !!scripted && Chess.sameMoveSquares(scripted, mv);
    };
    const plan = planMoveGesture(
      events,
      scriptText,
      time,
      san,
      matchesScripted,
      rejectedEventIndexes,
    );
    if (plan.kind === 'seek') {
      setScriptEditError(null);
      seekEvent(plan.t);
    } else {
      applyEditPlan(plan);
    }
  };

  const onNewScript = useCallback(() => replaceScript('', 'Script cleared'), [replaceScript]);

  const exportScript = useCallback(
    () =>
      downloadBlob(
        new Blob([scriptTextRef.current], { type: 'text/plain' }),
        scriptFileName ?? DEFAULT_SCRIPT_FILE_NAME,
      ),
    [scriptFileName, scriptTextRef],
  );

  const onJump = useCallback((target: LineJump | null) => {
    if (target) {
      setTab(target.field === 'script' ? 'script' : 'setup');
      setPanel(true);
    }
    setJump(target && { ...target });
  }, [setPanel]);

  const errorJumps = useMemo<LineJump[]>(
    () => [
      ...scriptErrors.map((er) => ({ field: 'script' as const, line: er.line })),
      ...subtitleResult.errors.map((er) => ({ field: 'subtitle' as const, line: er.line })),
    ],
    [scriptErrors, subtitleResult.errors],
  );
  const errorCursorRef = useRef(-1);
  const nextError = () => {
    errorCursorRef.current = (errorCursorRef.current + 1) % errorJumps.length;
    onJump({ ...errorJumps[errorCursorRef.current], quick: true });
  };

  const onSeekLine = useCallback(
    (field: LineJump['field'], line: number) => {
      if (field === 'subtitle') {
        clock.set(lastAtLine(subtitleCues, line)?.start ?? 0);
        return;
      }
      const reached = lastAtLine(events.filter((e) => !('untimed' in e)), line);
      if (reached) seekEvent(reached.t);
      else clock.set(0);
    },
    [clock, events, seekEvent, subtitleCues],
  );

  const themeRef = useRef<HTMLDivElement>(null);
  const cmdRef = useRef<HTMLButtonElement>(null);
  const presentBtnRef = useRef<HTMLButtonElement>(null);
  usePill(themeRef);
  const presentRef = useLatest(present);
  const togglePresent = useCallback(
    (next?: boolean, pointer = false) => {
      if (next === presentRef.current) return;
      const entering = next ?? !presentRef.current;
      reflowStage(() => setPresent(entering), pointer ? DURATION.lg : DURATION.md);
      if (document.activeElement !== document.body) return;
      const target = entering ? document.querySelector<HTMLElement>('.play-btn') : presentBtnRef.current;
      target?.focus({ preventScroll: true });
    },
    [presentRef],
  );

  const pauseToggle = useCallback(() => {
    if (clock.get() >= duration) {
      clock.set(0);
      setPlaying(true);
    } else {
      setPlaying((p) => !p);
    }
  }, [clock, duration]);

  const exportButtonProps = {
    type: 'button' as const,
    onClick: exportBoard,
    disabled: exporting,
    'aria-label': `Export current board as a ${BOARD_EXPORT_SIZE} by ${BOARD_EXPORT_SIZE} PNG`,
    'data-tip': boardExportError ?? `Export current board as PNG${keyHint('exportPng')}`,
  };

  useEffect(() => () => {
    latestScriptReadRef.current++;
    latestSubtitleReadRef.current++;
  }, []);

  useEffect(() => {
    if (!present) {
      setChromeHidden(false);
      return;
    }
    let timer = 0;
    const arm = () => {
      if (chromeHiddenRef.current) setChromeHidden(false);
      window.clearTimeout(timer);
      if (playing) timer = window.setTimeout(() => setChromeHidden(true), PRESENT_IDLE_MS);
    };
    arm();
    window.addEventListener('pointermove', arm, { passive: true });
    window.addEventListener('pointerdown', arm, { passive: true });
    window.addEventListener('focusin', arm);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('pointermove', arm);
      window.removeEventListener('pointerdown', arm);
      window.removeEventListener('focusin', arm);
    };
  }, [present, playing]);

  const stepEvent = useCallback(
    (dir: -1 | 1) => {
      const i = stepEventIndex(events, clock.get(), dir);
      if (i >= 0) seekEvent(events[i].t);
    },
    [clock, events, seekEvent],
  );

  const handleTransportKey = useCallback(
    (e: TransportKey): boolean => {
      const action = transportAction(e);
      if (!action) return false;
      if (action.type === 'toggle') pauseToggle();
      if (action.type !== 'step') return true;
      const { unit, dir } = action;
      if (unit === 'event') {
        stepEvent(dir);
      } else if (unit === 'tenth') {
        clock.set((t) => stepTenth(t, dir, duration));
      } else {
        clock.set((t) => Math.min(duration, Math.max(0, t + dir)));
      }
      return true;
    },
    [clock, pauseToggle, duration, stepEvent],
  );

  const swallowSpaceUpRef = useRef(false);

  useEffect(() => {
    const within = (e: KeyboardEvent, selector: string) =>
      e.target instanceof Element && e.target.closest(selector) != null;
    function onKeyDown(e: KeyboardEvent) {
      if (paletteOpenRef.current) return;
      if (e.key === 'Escape') {
        const { open, narrow, present } = panelRef.current;
        if (!open || !narrow || present) togglePresent(false);
        else if (!e.defaultPrevented) setPanel(false);
        return;
      }
      if (e.defaultPrevented) return;
      if (transportAction(e)) {
        const space = e.code === 'Space';
        if (within(e, space ? SPACE_EXEMPT : ARROW_EXEMPT)) return;
        handleTransportKey(e);
        if (e.altKey || e.shiftKey) e.preventDefault();
        if (space) {
          e.preventDefault();
          swallowSpaceUpRef.current = true;
        }
        return;
      }
      const combo = shortcutOf(e);
      if (!combo) return;
      if (combo === KEYS.palette) {
        e.preventDefault();
        setPaletteOpen('keys');
        return;
      }
      if (combo === KEYS.panel) {
        e.preventDefault();
        setPanel();
        return;
      }
      if (within(e, TYPING_SELECTOR) || (e.repeat && !combo.includes('Mod'))) return;
      const command = commandsRef.current.find((c) => c.keys === combo);
      if (!command) return;
      e.preventDefault();
      command.run();
    }
    function onKeyUp(e: KeyboardEvent) {
      if (e.code !== 'Space' || !swallowSpaceUpRef.current) return;
      swallowSpaceUpRef.current = false;
      e.preventDefault();
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [handleTransportKey, paletteOpenRef, panelRef, setPanel, togglePresent]);

  const togglePresentPgn = useCallback(
    () => reflowStage(() => setPresentPgn((v) => (v === '1' ? '0' : '1')), DURATION.md),
    [setPresentPgn],
  );
  const toggleMoveSound = useCallback(
    () => setMoveSoundDraft((v) => (moveSoundEnabled(v) ? '0' : '1')),
    [setMoveSoundDraft],
  );

  const speedAt = SPEEDS.indexOf(speed);
  const commands = [
    notice?.undo && { title: `Undo: ${notice.text}`, run: runNoticeUndo },
    {
      title: playing ? 'Pause' : clock.get() >= duration ? 'Restart playback' : 'Play',
      keys: KEYS.play,
      run: pauseToggle,
    },
    { title: 'Rewind to start', keys: KEYS.rewind, run: () => clock.set(0) },
    { title: 'Go to end', run: () => clock.set(duration) },
    { title: 'Previous event', keys: KEYS.prevEvent, run: () => stepEvent(-1) },
    { title: 'Next event', keys: KEYS.nextEvent, run: () => stepEvent(1) },
    speedAt > 0 && {
      title: `Slower: ${SPEEDS[speedAt - 1]}×`,
      keys: KEYS.slower,
      run: () => setSpeed(SPEEDS[speedAt - 1]),
    },
    speedAt < SPEEDS.length - 1 && {
      title: `Faster: ${SPEEDS[speedAt + 1]}×`,
      keys: KEYS.faster,
      run: () => setSpeed(SPEEDS[speedAt + 1]),
    },
    {
      title: present ? 'Exit present mode' : 'Present',
      keys: KEYS.present,
      run: () => togglePresent(),
    },
    present && { title: presentPgn ? 'Hide move list' : 'Show move list', run: togglePresentPgn },
    {
      title: `Flip board to ${orientation === 'white' ? 'Black' : 'White'}`,
      keys: KEYS.flip,
      run: () => setOrientation(orientation === 'white' ? 'black' : 'white'),
    },
    {
      title: moveSoundOn ? 'Mute move sound' : 'Unmute move sound',
      keys: KEYS.sound,
      run: toggleMoveSound,
    },
    ...THEMES.filter((t) => t !== theme).map((t) => ({
      title: `Theme: ${THEME_LABELS[t]}`,
      run: () => setTheme(t),
    })),
    !exporting && { title: 'Export board PNG', keys: KEYS.exportPng, run: () => void exportBoard() },
    ...(present
      ? []
      : [
          { title: 'Import file…', run: () => importInputRef.current?.click() },
          scriptText.trim() !== '' && { title: 'Export script', run: exportScript },
          history.undo.length > 0 && { title: 'Undo script edit', keys: KEYS.undo, run: undo },
          history.redo.length > 0 && { title: 'Redo script edit', keys: KEYS.redo, run: redo },
          errorJumps.length > 0 && { title: 'Go to next error', keys: KEYS.nextError, run: nextError },
          { title: panelOpen ? 'Hide editor panel' : 'Show editor panel', keys: KEYS.panel, run: () => setPanel() },
          ...(['script', 'setup'] as const).map(
            (t) =>
              (tab !== t || !panelOpen) && {
                title: t === 'script' ? 'Show Script' : 'Show Setup',
                keys: KEYS[t],
                run: () => {
                  setTab(t);
                  setPanel(true);
                },
              },
          ),
          scriptText !== '' && { title: 'New script', run: onNewScript },
          scriptText !== DEFAULT_SCRIPT && {
            title: 'Load example script',
            run: () => replaceScript(DEFAULT_SCRIPT, 'Example script loaded'),
          },
          narration && { title: 'Remove narration audio', run: onRemoveNarration },
        ]),
  ].filter((c): c is Command => !!c);
  const commandsRef = useLatest(commands);

  const intentCommand = (query: string): Command | null => {
    const intent = parseIntent(query);
    if (intent?.kind === 'time') {
      const t = Math.min(duration, intent.t);
      return { title: `Go to ${fmtTime(t, 'always')}`, run: () => clock.set(t) };
    }
    if (intent?.kind === 'line' && !present) {
      return {
        title: `Go to script line ${intent.line}`,
        run: () => onJump({ field: 'script', line: intent.line, quick: true }),
      };
    }
    return null;
  };

  return (
    <div
      className={`app${present ? ' app--present' : ''}${
        showPresentPgn ? ' app--present-pgn' : ''
      }${present && chromeHidden ? ' app--idle' : ''}${panelShown ? '' : ' app--folded'}${RENDER_MODE ? ' app--render' : ''}`}
    >
      {narration && <audio ref={narrationTrack.audioRef} src={narration.url} preload="auto" />}
      <div className="sr-only" role="status" aria-live="polite">
        {exporting && 'Exporting board PNG.'}
        {boardExport.status === 'success' && 'Board PNG downloaded.'}
        {boardExportError}
      </div>
      <header className="header">
        <div className="title-block">
          <div className="logo" aria-hidden="true">
            <img src="/gambit-mark.svg" alt="" />
          </div>
          <h1 className="app-title">Gambit</h1>
          <span className="app-sub truncate">Chess timeline renderer</span>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="cmd-btn"
            ref={cmdRef}
            onClick={(e) => setPaletteOpen(e.detail > 0 ? 'pointer' : 'keys')}
            aria-label="Open command palette"
            aria-haspopup="dialog"
          >
            <span className="cmd-label">Commands</span>
            <kbd>{formatKeys(KEYS.palette)}</kbd>
          </button>
          <div className="theme-toggle" ref={themeRef} role="group" aria-label="Theme">
            {THEMES.map((t) => (
              <button
                type="button"
                key={t}
                className="theme-btn"
                aria-pressed={theme === t}
                aria-label={`${THEME_LABELS[t]} theme`}
                data-tip={`${THEME_LABELS[t]} theme`}
                onClick={() => setTheme(t)}
              >
                {THEME_ICONS[t]}
              </button>
            ))}
          </div>
          <button
            {...exportButtonProps}
            className="present-btn present-btn--quiet export-board-btn"
          >
            <span className="export-board-label-wide">
              {EXPORT_LABELS[boardExport.status]}
            </span>
            <span className="export-board-label-compact" aria-hidden="true">
              {EXPORT_GLYPHS[boardExport.status]}
            </span>
          </button>
          <button
            type="button"
            className="present-btn"
            ref={presentBtnRef}
            onClick={(e) => togglePresent(true, e.detail > 0)}
            aria-label="Enter present mode"
            data-tip={`Present${keyHint('present')}`}
          >
            Present
          </button>
        </div>
        <button
          type="button"
          className="panel-toggle"
          ref={panelBtnRef}
          onClick={() => setPanel()}
          aria-label="Editor panel"
          aria-expanded={panelOpen}
          aria-controls={PANEL_REGION_ID}
          data-tip={`${panelOpen ? 'Hide' : 'Show'} editor panel${keyHint('panel')}`}
        >
          {PANEL_ICON}
        </button>
      </header>

      <main className="main">
        <BoardColumn
          clock={clock}
          boardRef={boardRef}
          events={events}
          asks={asks}
          worldBuild={worldBuild}
          lineKinds={lineKinds}
          subtitleCues={subtitleCues}
          duration={duration}
          orientation={orientation}
          editable={tab === 'script' && !present}
          playing={playing}
          onPauseToggle={pauseToggle}
          onSeek={seekEvent}
          onTransportKey={handleTransportKey}
          speed={speed}
          onSpeed={setSpeed}
          moveSoundOn={moveSoundOn}
          onToggleMoveSound={toggleMoveSound}
          onGestureLine={recordGestureLine}
          onMoveGesture={onMoveGesture}
          onMoveRejected={onMoveRejected}
          presentControls={
            present && (
              <div className="present-controls">
                <button
                  {...exportButtonProps}
                  className="present-toggle"
                >
                  {EXPORT_LABELS[boardExport.status]}
                </button>
                <button
                  type="button"
                  className="present-toggle"
                  aria-pressed={presentPgn}
                  onClick={togglePresentPgn}
                  aria-label="Move list"
                  data-tip="Move list"
                >
                  Moves
                </button>
                <button
                  type="button"
                  className="present-toggle"
                  onClick={(e) => togglePresent(false, e.detail > 0)}
                  aria-label="Exit present mode (Escape)"
                  data-tip="Exit present mode (Esc)"
                >
                  Exit
                </button>
              </div>
            )
          }
        />

        {showPresentPgn && (
          <PresentationMoves
            events={events}
            snapshots={snapshots}
            reachedEventIndex={presentationEventIndex}
            rejectedEventIndexes={rejectedEventIndexes}
          />
        )}

        {drawerShown && <div className="panel-veil" onClick={() => setPanel(false)} />}
        {panelShown && (
          <SidePanel
            tab={tab}
            onTab={setTab}
            scriptText={scriptText}
            onScriptText={onScriptTextEdit}
            scriptFileName={scriptFileName}
            canUndo={history.undo.length > 0}
            onUndo={undo}
            canRedo={history.redo.length > 0}
            onRedo={redo}
            onImportScript={onImportScript}
            onExportScript={exportScript}
            jump={jump}
            onJump={onJump}
            onSeekLine={onSeekLine}
            onNewScript={onNewScript}
            fenText={fenText}
            onFenText={setFenText}
            orientation={orientation}
            onOrientation={setOrientation}
            subtitleText={subtitleText}
            onSubtitleText={applySubtitles}
            subtitleFileName={subtitleFileName}
            onImportSubtitles={onImportSubtitles}
            narration={narration}
            narrationPending={narrationTrack.pendingName}
            onImportNarration={onImportNarration}
            onClearNarration={onRemoveNarration}
            fenError={initialSetup.error}
            narrationError={narrationTrack.error}
            boardExportError={boardExportError}
            scriptEditError={scriptEditError}
            scriptImportError={scriptImportError}
            subtitleImportError={subtitleImportError}
            scriptErrors={scriptErrors}
            subtitleErrors={subtitleResult.errors}
            lineKinds={lineKinds}
            activeLine={activeLine}
            activeSubtitleLine={activeSubtitleLine}
            errorsExpanded={errorsExpanded}
            onErrorsExpanded={setErrorsExpanded}
          />
        )}
      </main>

      <input
        ref={importInputRef}
        className="file-input"
        type="file"
        accept={IMPORT_ACCEPT}
        multiple
        onChange={(e) => {
          for (const file of e.currentTarget.files ?? []) importAny(file);
          e.currentTarget.value = '';
        }}
      />
      {shownNotice && (
        <div className="notice" role="status" key={shownNotice.id} ref={noticeRef}>
          <span className="notice-text">{shownNotice.text}</span>
          {shownNotice.undo && (
            <button type="button" className="notice-undo" onClick={runNoticeUndo}>
              Undo
            </button>
          )}
        </div>
      )}
      {dropping && (
        <div className="drop-veil" aria-hidden="true" ref={veilRef}>
          <span>Drop a script, .srt subtitles, or narration audio</span>
        </div>
      )}
      {paletteOpen && (
        <CommandPalette
          commands={commands}
          intent={intentCommand}
          quick={paletteOpen === 'keys'}
          trigger={cmdRef}
          onClose={() => setPaletteOpen(false)}
        />
      )}
    </div>
  );
}
