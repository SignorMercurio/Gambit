import { memo, useEffect, useLayoutEffect, useMemo, useRef, type ChangeEvent, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import type { BoardOrientation } from '../lib/boardOrientation';
import { DURATION, EASE, FADE_MS, FADE_OUT_MS } from '../lib/easing';
import { boxOf, fadeIn, fadeInNew, ghostOut, glideTo, motionLevel } from '../lib/motion';
import { lineSplice } from '../lib/scriptEdit';
import { KEYS, keyHint, shortcutOf } from '../lib/palette';
import { fmtTime, isScriptComment, parseScriptLine } from '../lib/timeline';
import type { ScrollMark } from '../lib/scrollBars';
import { ScrollArea } from './ScrollArea';
import { SYNTAX_HINT } from './SyntaxHint';
import type { NarrationTrack } from './useNarration';
import { usePill, useSlidingMark } from './useSlidingMark';

export type PanelTab = 'script' | 'setup';

const editorLabelId = 'script-editor-label';
const subtitleLabelId = 'subtitle-label';
const narrationLabelId = 'narration-label';
const narrationFileInputId = 'narration-file';
const narrationErrorId = 'narration-error';
const scriptImportErrorId = 'script-import-error';
const subtitleImportErrorId = 'subtitle-import-error';
const setupTabId = 'setup-tab';
const scriptTabId = 'script-tab';
const panelId = 'side-panel';
export const PANEL_REGION_ID = 'editor-panel';
const fenErrorId = 'fen-error';
const scriptTextId = 'script-text';
const subtitleTextId = 'subtitle-text';

const ERRORS_COLLAPSED_ROWS = 3;
const TAB_MS = 200;
const TAB_SHIFT = 12;
const JUMP_MS = 200;

export type LineJump = { field: 'script' | 'subtitle'; line: number; quick?: boolean };

function rowCentre(el: HTMLTextAreaElement, index: number): number | null {
  const row = el.previousElementSibling?.children[index];
  return row instanceof HTMLElement ? row.offsetTop + row.offsetHeight / 2 : null;
}

function centreRow(el: HTMLTextAreaElement, index: number, duration: number): void {
  const at = rowCentre(el, index);
  const backdrop = el.previousElementSibling;
  if (at !== null && backdrop instanceof HTMLElement) {
    glideTo(el, { top: at - el.clientHeight / 2 }, duration, backdrop);
  }
}

function revealLine(el: HTMLTextAreaElement, line: number, duration: number): void {
  const lines = el.value.split('\n');
  const n = Math.min(Math.max(line, 1), lines.length);
  let start = 0;
  for (let i = 0; i < n - 1; i++) start += lines[i].length + 1;
  const held = el.scrollTop;
  el.focus({ preventScroll: true });
  el.setSelectionRange(start, start + lines[n - 1].length);
  el.scrollTop = held;
  centreRow(el, n - 1, duration);
}

function takeSelectedFile(e: ChangeEvent<HTMLInputElement>): File | null {
  const file = e.currentTarget.files?.[0];
  e.currentTarget.value = '';
  return file ?? null;
}

function ImportButton({
  id,
  accept,
  label,
  onFile,
  describedBy,
}: {
  id?: string;
  accept: string;
  label: string;
  onFile: (file: File) => void;
  describedBy?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className="upload-btn import-btn"
        aria-label={label}
        aria-describedby={describedBy}
        onClick={() => inputRef.current?.click()}
      >
        Import
      </button>
      <input
        id={id}
        ref={inputRef}
        className="file-input"
        type="file"
        accept={accept}
        onChange={(e) => {
          const file = takeSelectedFile(e);
          if (file) onFile(file);
        }}
      />
    </>
  );
}

type LineError = { line: number; error: string };

type SidePanelProps = {
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;

  scriptText: string;
  onScriptText: (text: string) => void;
  scriptFileName: string | null;
  canUndo: boolean;
  onUndo: () => void;
  canRedo: boolean;
  onRedo: () => void;
  onImportScript: (file: File) => void;
  onExportScript: () => void;
  jump: LineJump | null;
  onJump: (target: LineJump | null) => void;
  onSeekLine: (field: LineJump['field'], line: number) => void;

  onNewScript: () => void;
  fenText: string;
  onFenText: (text: string) => void;
  orientation: BoardOrientation;
  onOrientation: (orientation: BoardOrientation) => void;
  subtitleText: string;
  onSubtitleText: (text: string) => void;
  subtitleFileName: string | null;
  onImportSubtitles: (file: File) => void;
  narration: NarrationTrack | null;
  narrationPending: string | null;
  onImportNarration: (file: File) => void;
  onClearNarration: () => void;

  fenError: string | null;
  narrationError: string | null;
  boardExportError: string | null;
  scriptEditError: string | null;
  scriptImportError: string | null;
  subtitleImportError: string | null;
  scriptErrors: readonly LineError[];
  subtitleErrors: readonly LineError[];
  errorsExpanded: boolean;
  onErrorsExpanded: (expanded: boolean) => void;

  lineKinds: ReadonlyMap<number, string>;
  activeLine: number;
  activeSubtitleLine: number;
};

export const SidePanel = memo(function SidePanel(p: SidePanelProps) {
  const { jump, onJump } = p;
  const shownTab = useRef(p.tab);
  useLayoutEffect(() => {
    if (!jump) return;
    const el = document.getElementById(jump.field === 'script' ? scriptTextId : subtitleTextId);
    if (!(el instanceof HTMLTextAreaElement)) return;
    onJump(null);
    revealLine(el, jump.line, shownTab.current !== p.tab ? 0 : jump.quick ? DURATION.sm : JUMP_MS);
  }, [jump, onJump, p.tab]);

  const tabsRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<HTMLDivElement>(null);
  const tabFlight = useRef<{ anim: Animation; from: number } | null>(null);
  useSlidingMark(tabsRef, '[aria-selected="true"]', TAB_MS, true);
  useLayoutEffect(() => {
    if (shownTab.current === p.tab) return;
    shownTab.current = p.tab;
    const editor = editorRef.current;
    const level = motionLevel();
    if (!editor || level === 'none') return;
    const last = tabFlight.current;
    const done = last?.anim.effect?.getComputedTiming().progress ?? 1;
    const gone = last ? last.from + (1 - last.from) * done : 1;
    const from = 1 - gone;
    const shift = (p.tab === 'setup' ? TAB_SHIFT : -TAB_SHIFT) * gone;
    const frames: PropertyIndexedKeyframes =
      level === 'full'
        ? { opacity: [from, 1], translate: [`${shift}px 0px`, '0px 0px'] }
        : { opacity: [from, 1] };
    for (const child of editor.children) {
      if (child.matches('.errors')) continue;
      const anim = child.animate(frames, { duration: level === 'full' ? TAB_MS : FADE_MS, easing: EASE.out });
      tabFlight.current = { anim, from };
    }
    if (toolsRef.current) fadeIn(toolsRef.current, FADE_MS, from);
  }, [p.tab]);

  const errorRows = collectErrorRows(p);

  const onTabKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    const next = p.tab === 'script' ? 'setup' : 'script';
    p.onTab(next);
    e.currentTarget
      .querySelector<HTMLElement>(`#${next === 'script' ? scriptTabId : setupTabId}`)
      ?.focus();
  };

  return (
    <aside className="side-col" id={PANEL_REGION_ID} aria-label="Editor">
      <div className="panel-title-row">
        <div
          className="mode-tabs"
          ref={tabsRef}
          role="tablist"
          aria-orientation="horizontal"
          aria-label="Side panel mode"
          onKeyDown={onTabKeyDown}
        >
          <button
            type="button"
            role="tab"
            id={scriptTabId}
            aria-controls={panelId}
            aria-selected={p.tab === 'script'}
            tabIndex={p.tab === 'script' ? 0 : -1}
            className="tab-btn"
            onClick={() => p.onTab('script')}
          >
            Script
          </button>
          <button
            type="button"
            role="tab"
            id={setupTabId}
            aria-controls={panelId}
            aria-selected={p.tab === 'setup'}
            tabIndex={p.tab === 'setup' ? 0 : -1}
            className="tab-btn"
            onClick={() => p.onTab('setup')}
          >
            Setup
          </button>
        </div>
        {p.tab === 'script' && (
          <div className="panel-tools" ref={toolsRef}>
            {p.scriptFileName && <span className="subtitle-file truncate">{p.scriptFileName}</span>}
            <button
              type="button"
              className="upload-btn undo-btn"
              aria-label="Undo last edit"
              data-tip={`Undo${keyHint('undo')}`}
              disabled={!p.canUndo}
              onClick={p.onUndo}
            >
              {UNDO_GLYPH}
            </button>
            <button
              type="button"
              className="upload-btn undo-btn"
              aria-label="Redo last undone edit"
              data-tip={`Redo${keyHint('redo')}`}
              disabled={!p.canRedo}
              onClick={p.onRedo}
            >
              {REDO_GLYPH}
            </button>
            <button
              type="button"
              className="upload-btn"
              aria-label="New empty script"
              disabled={p.scriptText === ''}
              onClick={p.onNewScript}
            >
              New
            </button>
            <ImportButton
              accept=".gambit,.txt,text/plain"
              label="Import script file"
              describedBy={p.scriptImportError ? scriptImportErrorId : undefined}
              onFile={p.onImportScript}
            />
            <button
              type="button"
              className="upload-btn export-btn"
              aria-label="Export script file"
              disabled={!p.scriptText.trim()}
              onClick={p.onExportScript}
            >
              Export
            </button>
          </div>
        )}
      </div>
      <div
        className="editor"
        ref={editorRef}
        role="tabpanel"
        id={panelId}
        aria-labelledby={p.tab === 'script' ? scriptTabId : setupTabId}
      >
        {p.tab === 'script' ? <ScriptPage {...p} /> : <SetupPage {...p} />}
        <ErrorsBand rows={errorRows} {...p} />
      </div>
    </aside>
  );
});

const historyGlyph = (flip: boolean) => (
  <svg
    viewBox="0 0 24 24"
    width="15"
    height="15"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.9"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <g transform={flip ? 'translate(24 0) scale(-1 1)' : undefined}>
      <path d="M8.5 5 4 9.5 8.5 14" />
      <path d="M4 9.5h10a5 5 0 0 1 0 10h-3" />
    </g>
  </svg>
);
const UNDO_GLYPH = historyGlyph(false);
const REDO_GLYPH = historyGlyph(true);

const TIMESTAMP_RE = /^(\s*\[[^\]]*\])(.*)$/;
const CUE_INDEX_RE = /^\s*\d+\s*$/;
const CUE_TIME_MARK = '-->';
const SCRIPT_PLACEHOLDER = '[00:01] e4\n[00:02.5] hl e4\n[00:04] e5\n[00:05.5] e2->e4';
const SUBTITLE_PLACEHOLDER = '1\n00:00:01,000 --> 00:00:04,000\nCentral control is established.';

const CodeLine = memo(function CodeLine({
  no,
  text,
  kind,
  active,
  stamped,
}: {
  no: number;
  text: string;
  kind: string | undefined;
  active: boolean;
  stamped: boolean;
}) {
  const stamp = stamped ? text.match(TIMESTAMP_RE) : null;
  const bad = kind === 'err';
  const badStamp = bad && stamped && parseScriptLine(text) === null;
  return (
    <div className="code-line" data-no={no} data-kind={kind} data-active={active || undefined}>
      {stamp ? (
        <>
          <span className={badStamp ? 'code-time code-bad' : 'code-time'}>{stamp[1]}</span>
          <span className={bad && !badStamp ? 'code-body code-bad' : 'code-body'}>{stamp[2]}</span>
        </>
      ) : bad ? (
        <span className="code-body code-bad">{text}</span>
      ) : (
        text
      )}
    </div>
  );
});

const CodeEditor = memo(function CodeEditor({
  id,
  text,
  lines,
  kinds,
  onText,
  labelledBy,
  placeholder,
  stamped = false,
  activeFrom,
  activeTo,
  field,
  onSeekLine,
}: {
  id: string;
  text: string;
  lines: readonly string[];
  kinds: readonly (string | undefined)[];
  onText: (text: string) => void;
  labelledBy?: string;
  placeholder?: string;
  stamped?: boolean;
  activeFrom: number;
  activeTo: number;
  field: LineJump['field'];
  onSeekLine: (field: LineJump['field'], line: number) => void;
}) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const field = textRef.current;
    const rows = backdropRef.current?.children;
    const first = rows?.[activeFrom - 1];
    const last = rows?.[activeTo - 1];
    if (!field || document.activeElement === field) return;
    if (!(first instanceof HTMLElement) || !(last instanceof HTMLElement)) return;
    const top = first.offsetTop;
    const bottom = last.offsetTop + last.offsetHeight;
    if (top < field.scrollTop) {
      glideTo(field, { top: top - first.offsetHeight }, DURATION.sm, backdropRef.current);
    } else if (bottom > field.scrollTop + field.clientHeight) {
      glideTo(field, { top: bottom + last.offsetHeight - field.clientHeight }, DURATION.sm, backdropRef.current);
    }
  }, [activeFrom, activeTo]);
  useSlidingMark(backdropRef, activeFrom === activeTo ? '.code-line[data-active]' : null, 150);

  const drawn = useRef<{ lines: readonly string[]; tops: number[] } | null>(null);
  const typed = useRef(false);
  useLayoutEffect(() => {
    const rows = backdropRef.current?.children;
    const field = textRef.current;
    if (!rows || !field) return;
    const was = drawn.current;
    const tops = Array.from(rows, (row) => (row as HTMLElement).offsetTop);
    drawn.current = { lines, tops };
    const byHand = typed.current;
    typed.current = false;
    if (!was || was.lines === lines || byHand || motionLevel() !== 'full') return;
    const cut = lineSplice(was.lines, lines);
    if (!cut) return;
    const kept = cut.at + cut.added;
    const dy = kept < rows.length ? was.tops[cut.at + cut.removed] - tops[kept] : 0;
    const reach = Math.abs(dy) + field.clientHeight;
    for (let i = cut.at; i < rows.length; i++) {
      const at = tops[i] - tops[0] - field.scrollTop;
      if (at > reach) break;
      if (at < -reach) continue;
      if (i >= kept) {
        if (dy) rows[i].animate({ translate: [`0px ${dy}px`, '0px 0px'] }, { duration: DURATION.sm, easing: EASE.inOut });
      } else {
        for (const part of rows[i].children.length ? rows[i].children : [rows[i]]) fadeIn(part, DURATION.sm);
      }
    }
  }, [lines]);

  const marks = useMemo(() => {
    const mark = (i: number, tone: ScrollMark['tone'], tag: string): ScrollMark => ({
      tone,
      tag: `${tag} · line ${i + 1}`,
      text: lines[i].trim(),
      at: () => (textRef.current ? rowCentre(textRef.current, i) : null),
      pick: () => textRef.current && centreRow(textRef.current, i, JUMP_MS),
    });
    const found = kinds.flatMap((kind, i) => (kind === 'err' ? [mark(i, 'error', 'Error')] : []));
    if (activeFrom >= 1 && activeFrom <= lines.length) found.push(mark(activeFrom - 1, 'now', 'Playhead'));
    return found;
  }, [lines, kinds, activeFrom]);

  return (
    <ScrollArea className="code-editor" view={textRef} marks={marks}>
      <div className="code-backdrop scroll-view" ref={backdropRef} aria-hidden="true">
        {lines.map((line, i) => (
          <CodeLine
            key={i}
            no={i + 1}
            text={line}
            kind={kinds[i]}
            active={i + 1 >= activeFrom && i + 1 <= activeTo}
            stamped={stamped}
          />
        ))}
      </div>
      <textarea
        id={id}
        ref={textRef}
        className="code-textarea scroll-view"
        spellCheck={false}
        value={text}
        placeholder={placeholder}
        aria-labelledby={labelledBy}
        onChange={(e) => {
          typed.current = true;
          onText(e.target.value);
        }}
        onKeyDown={(e) => {
          if (shortcutOf(e) !== KEYS.seekLine) return;
          e.preventDefault();
          const { value, selectionStart } = e.currentTarget;
          onSeekLine(field, value.slice(0, selectionStart).split('\n').length);
        }}
        onScroll={(e) => {
          if (backdropRef.current) backdropRef.current.scrollTop = e.currentTarget.scrollTop;
        }}
      />
      <div
        className="code-gutter"
        aria-hidden="true"
        data-tip={`Seek to this line${keyHint('seekLine')}`}
        onWheel={(e) => {
          if (textRef.current) textRef.current.scrollTop += e.deltaY;
        }}
        onClick={(e) => {
          const text = textRef.current;
          const rows = backdropRef.current?.children;
          if (!text || !rows) return;
          const y = e.clientY - text.getBoundingClientRect().top + text.scrollTop;
          for (let i = 0; i < rows.length; i++) {
            const row = rows[i] as HTMLElement;
            if (y >= row.offsetTop + row.offsetHeight) continue;
            onSeekLine(field, i + 1);
            return;
          }
        }}
      />
    </ScrollArea>
  );
});

function ScriptPage(p: SidePanelProps) {
  const lines = useMemo(() => p.scriptText.split('\n'), [p.scriptText]);
  const kinds = useMemo(
    () => lines.map((text, i) => p.lineKinds.get(i + 1) ?? (isScriptComment(text) ? 'comment' : undefined)),
    [lines, p.lineKinds],
  );
  return (
    <>
      <h2 className="sr-only" id={editorLabelId}>Script</h2>
      {SYNTAX_HINT}
      <CodeEditor
        id={scriptTextId}
        text={p.scriptText}
        lines={lines}
        kinds={kinds}
        onText={p.onScriptText}
        labelledBy={editorLabelId}
        placeholder={SCRIPT_PLACEHOLDER}
        stamped
        activeFrom={p.activeLine}
        activeTo={p.activeLine}
        field="script"
        onSeekLine={p.onSeekLine}
      />
    </>
  );
}

function SubtitleEditor(p: SidePanelProps) {
  const lines = useMemo(() => p.subtitleText.split('\n'), [p.subtitleText]);
  const kinds = useMemo(() => {
    const bad = new Set(p.subtitleErrors.map((er) => er.line));
    return lines.map((text, i) => {
      if (bad.has(i + 1)) return 'err';
      if (text.includes(CUE_TIME_MARK)) return 'time';
      if (CUE_INDEX_RE.test(text) && lines[i + 1]?.includes(CUE_TIME_MARK)) return 'index';
      return undefined;
    });
  }, [lines, p.subtitleErrors]);
  let activeTo = p.activeSubtitleLine;
  while (activeTo > 0 && lines[activeTo]?.trim()) activeTo++;
  return (
    <CodeEditor
      id={subtitleTextId}
      text={p.subtitleText}
      lines={lines}
      kinds={kinds}
      onText={p.onSubtitleText}
      placeholder={SUBTITLE_PLACEHOLDER}
      activeFrom={p.activeSubtitleLine}
      activeTo={activeTo}
      field="subtitle"
      onSeekLine={p.onSeekLine}
    />
  );
}

function SetupPage(p: SidePanelProps) {
  const { narration } = p;
  const narrationName = p.narrationPending ?? narration?.name;
  const viewRef = useRef<HTMLDivElement>(null);
  usePill(viewRef);
  const audioRef = useRef<HTMLDivElement>(null);
  const audioSeen = useRef<WeakSet<Element> | null>(null);
  useLayoutEffect(() => {
    const first = !audioSeen.current;
    audioSeen.current ??= new WeakSet();
    const shown = audioRef.current?.querySelectorAll(':scope > span, :scope > .remove-btn') ?? [];
    fadeInNew(shown, audioSeen.current, !first && motionLevel() !== 'none');
  }, [narrationName, narration, p.narrationPending]);
  return (
    <>
      <h2 className="sr-only">Setup</h2>
      <div className="setup-position">
        <div className="fen-field">
          <label htmlFor="start-fen">Start FEN</label>
          <input
            id="start-fen"
            type="text"
            spellCheck={false}
            value={p.fenText}
            aria-invalid={p.fenError ? true : undefined}
            aria-describedby={p.fenError ? fenErrorId : undefined}
            aria-errormessage={p.fenError ? fenErrorId : undefined}
            onChange={(e) => p.onFenText(e.target.value)}
          />
        </div>
        <div className="orientation-field">
          <span className="orientation-label">Board orientation</span>
          <div className="view-toggle" ref={viewRef} role="group" aria-label="Board orientation">
            <button
              type="button"
              className="view-btn"
              aria-pressed={p.orientation === 'white'}
              onClick={() => p.onOrientation('white')}
            >
              White
            </button>
            <button
              type="button"
              className="view-btn"
              aria-pressed={p.orientation === 'black'}
              onClick={() => p.onOrientation('black')}
            >
              Black
            </button>
          </div>
        </div>
      </div>
      <section className="subtitle-editor grow" aria-labelledby={subtitleLabelId}>
        <div className="subtitle-editor-head">
          <label id={subtitleLabelId} htmlFor={subtitleTextId}>Subtitles</label>
          <div className="subtitle-actions">
            {p.subtitleFileName && <span className="subtitle-file truncate">{p.subtitleFileName}</span>}
            <ImportButton
              accept=".srt,text/plain"
              label="Import subtitle file"
              describedBy={p.subtitleImportError ? subtitleImportErrorId : undefined}
              onFile={p.onImportSubtitles}
            />
          </div>
        </div>
        <SubtitleEditor {...p} />
      </section>
      <section className="subtitle-editor" aria-labelledby={narrationLabelId}>
        <div className="subtitle-editor-head">
          <label id={narrationLabelId} htmlFor={narrationFileInputId}>Narration audio</label>
          <div className="subtitle-actions" ref={audioRef}>
            {narrationName && <span className="subtitle-file truncate">{narrationName}</span>}
            {narration && !p.narrationPending && (
              <span className="narration-duration">{fmtTime(narration.duration, 'always')}</span>
            )}
            {narration && (
              <button
                type="button"
                className="upload-btn remove-btn"
                aria-label="Remove narration audio"
                onClick={p.onClearNarration}
              >
                Remove
              </button>
            )}
            <ImportButton
              id={narrationFileInputId}
              accept="audio/*"
              label="Import narration audio file"
              describedBy={p.narrationError ? narrationErrorId : undefined}
              onFile={p.onImportNarration}
            />
          </div>
        </div>
      </section>
    </>
  );
}

type ErrorRow = { tag: string; text: string; id?: string; jump?: LineJump };

function collectErrorRows(p: SidePanelProps): ErrorRow[] {
  const rows: ErrorRow[] = [];
  if (p.fenError) rows.push({ tag: 'FEN', text: p.fenError, id: fenErrorId });
  if (p.narrationError) rows.push({ tag: 'Audio', text: p.narrationError, id: narrationErrorId });
  if (p.boardExportError) rows.push({ tag: 'PNG', text: p.boardExportError });
  if (p.scriptEditError) rows.push({ tag: 'Edit', text: p.scriptEditError });
  if (p.scriptImportError) {
    rows.push({ tag: 'Script', text: p.scriptImportError, id: scriptImportErrorId });
  }
  if (p.subtitleImportError) {
    rows.push({ tag: 'SRT', text: p.subtitleImportError, id: subtitleImportErrorId });
  }
  for (const er of p.scriptErrors) {
    rows.push({ tag: `L${er.line}`, text: er.error, jump: { field: 'script', line: er.line } });
  }
  for (const er of p.subtitleErrors) {
    rows.push({ tag: `S${er.line}`, text: er.error, jump: { field: 'subtitle', line: er.line } });
  }
  return rows;
}

function ErrorsBand({ rows, ...p }: SidePanelProps & { rows: ErrorRow[] }) {
  const bandRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const flight = useRef<Animation[]>([]);
  const any = rows.length > 0;
  const shown = useRef(any);
  useLayoutEffect(() => {
    const had = shown.current;
    shown.current = any;
    if (any && !had && bandRef.current && motionLevel() !== 'none') fadeIn(bandRef.current, FADE_OUT_MS);
  }, [any]);
  if (!any) return null;

  const toggle = () => {
    const band = bandRef.current;
    const button = band?.querySelector('.errors-toggle');
    const next = !p.errorsExpanded;
    const level = motionLevel();
    if (!band || !button || level === 'none') {
      p.onErrorsExpanded(next);
      return;
    }
    const was = boxOf(band);
    const buttonWas = boxOf(button);
    const leaving =
      next || level !== 'full'
        ? []
        : [...band.querySelectorAll('.err-row')]
            .slice(ERRORS_COLLAPSED_ROWS)
            .map((el) => ({ node: el.cloneNode(true) as HTMLElement, box: boxOf(el) }))
            .filter(({ box }) => box.top >= was.top && box.top + box.height <= was.top + was.height);
    for (const a of flight.current) a.cancel();
    flight.current = [];
    flushSync(() => p.onErrorsExpanded(next));
    const added = next ? [...band.querySelectorAll('.err-row')].slice(ERRORS_COLLAPSED_ROWS) : [];
    if (level !== 'full') {
      for (const el of added) fadeIn(el, FADE_MS);
      return;
    }
    const now = boxOf(band);
    const buttonNow = boxOf(button);
    const dy = was.top - now.top;
    const own = buttonWas.top - was.top - (buttonNow.top - now.top);
    const timing = { duration: DURATION.md, easing: EASE.inOut };
    const slide = [`0px ${dy}px`, '0px 0px'];
    const fill = getComputedStyle(band).backgroundColor;
    flight.current = [
      band.animate(
        dy > 0
          ? { translate: slide, clipPath: [`inset(0px 0px ${dy}px 0px)`, 'inset(0px 0px 0px 0px)'] }
          : { translate: slide, boxShadow: [`0px ${-dy}px 0px 0px ${fill}`, `0px 0px 0px 0px ${fill}`] },
        timing,
      ),
      button.animate({ translate: [`0px ${own}px`, '0px 0px'] }, timing),
    ];
    for (const el of added) fadeIn(el, DURATION.md, 0, 0.5);
    for (const { node, box } of leaving) ghostOut(node, box, 1);
  };

  const collapsed = !p.errorsExpanded && rows.length > ERRORS_COLLAPSED_ROWS;
  return (
    <ScrollArea
      className={`errors${p.errorsExpanded ? ' errors--expanded' : ''}`}
      role="status"
      ref={bandRef}
      view={listRef}
    >
      <div className="errors-view scroll-view" ref={listRef}>
        {(collapsed ? rows.slice(0, ERRORS_COLLAPSED_ROWS) : rows).map((row, i) => (
          <div key={i} className="err-row">
            {row.jump ? (
              <button
                type="button"
                className="err-line err-jump"
                aria-label={`Go to ${row.jump.field} line ${row.jump.line}`}
                onClick={(e) => p.onJump({ ...row.jump!, quick: e.detail === 0 })}
              >
                {row.tag}
              </button>
            ) : (
              <span className="err-line">{row.tag}</span>
            )}
            <span id={row.id}>{row.text}</span>
          </div>
        ))}
        {rows.length > ERRORS_COLLAPSED_ROWS && (
          <button
            type="button"
            className="errors-toggle"
            aria-expanded={p.errorsExpanded}
            onClick={toggle}
          >
            {collapsed ? `Show ${rows.length - ERRORS_COLLAPSED_ROWS} more` : 'Show fewer'}
          </button>
        )}
      </div>
    </ScrollArea>
  );
}
