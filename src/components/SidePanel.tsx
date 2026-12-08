import { memo, useLayoutEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from 'react';
import { downloadBlob } from '../lib/boardExport';
import type { BoardOrientation } from '../lib/boardOrientation';
import type { Clock } from '../lib/clock';
import { fmtTime, type TimelineEvent } from '../lib/timeline';
import { InsertMenu } from './InsertMenu';
import { MoveList } from './MoveList';
import { SYNTAX_HINT } from './SyntaxHint';
import type { NarrationTrack } from './useNarration';
import type { StructureSnapshot } from '../lib/world';

export type PanelTab = 'script' | 'setup';
export type ScriptView = 'moves' | 'text';

const editorLabelId = 'script-editor-label';
const subtitleLabelId = 'subtitle-label';
const newScriptHintId = 'new-script-hint';
const narrationLabelId = 'narration-label';
const narrationFileInputId = 'narration-file';
const narrationErrorId = 'narration-error';
const scriptImportErrorId = 'script-import-error';
const subtitleImportErrorId = 'subtitle-import-error';
const setupTabId = 'setup-tab';
const scriptTabId = 'script-tab';
const panelId = 'side-panel';
const fenErrorId = 'fen-error';
const scriptTextId = 'script-text';
const subtitleTextId = 'subtitle-text';

const ERRORS_COLLAPSED_ROWS = 3;

const DEFAULT_SCRIPT_FILE_NAME = 'script.gambit';

type LineJump = { field: 'script' | 'subtitle'; line: number };

const MIRRORED_STYLES = [
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'font-family', 'font-size', 'font-weight', 'font-style', 'line-height',
  'letter-spacing', 'word-spacing', 'tab-size', 'text-transform',
  'white-space', 'overflow-wrap', 'word-break',
];

function revealLine(el: HTMLTextAreaElement, line: number): void {
  const lines = el.value.split('\n');
  const n = Math.min(Math.max(line, 1), lines.length);
  let start = 0;
  for (let i = 0; i < n - 1; i++) start += lines[i].length + 1;
  el.focus();
  el.setSelectionRange(start, start + lines[n - 1].length);

  const computed = getComputedStyle(el);
  const mirror = document.createElement('div');
  mirror.style.cssText =
    `position:absolute;left:-99999px;top:0;visibility:hidden;box-sizing:border-box;border:0;width:${el.clientWidth}px`;
  for (const prop of MIRRORED_STYLES) {
    mirror.style.setProperty(prop, computed.getPropertyValue(prop));
  }
  mirror.textContent = el.value.slice(0, start);
  const marker = document.createElement('span');
  marker.textContent = '​';
  mirror.append(marker);
  document.body.append(mirror);
  const centre = marker.offsetTop + marker.offsetHeight / 2;
  mirror.remove();
  el.scrollTop = centre - el.clientHeight / 2;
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

  onInsert: (body: string) => void;
  clock: Clock;

  scriptView: ScriptView;
  onScriptView: (view: ScriptView) => void;
  scriptText: string;
  onScriptText: (text: string) => void;
  scriptFileName: string | null;
  canUndo: boolean;
  onUndo: () => void;
  onImportScript: (file: File) => void;
  events: TimelineEvent[];
  snapshots: readonly StructureSnapshot[];
  reachedEventIndex: number;
  errorLines: ReadonlySet<number>;
  playing: boolean;
  onSeek: (t: number) => void;
  onRetime: (line: number, t: number) => number | null;
  onDelete: (lines: number[]) => void;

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
};

export const SidePanel = memo(function SidePanel(p: SidePanelProps) {
  const [jump, setJump] = useState<LineJump | null>(null);
  const jumpTo = (target: LineJump) => {
    if (target.field === 'script') {
      p.onTab('script');
      p.onScriptView('text');
    } else {
      p.onTab('setup');
    }
    setJump({ ...target });
  };
  useLayoutEffect(() => {
    if (!jump) return;
    const el = document.getElementById(jump.field === 'script' ? scriptTextId : subtitleTextId);
    if (!(el instanceof HTMLTextAreaElement)) return;
    setJump(null);
    revealLine(el, jump.line);
  }, [jump, p.tab, p.scriptView]);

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
    <aside className="side-col">
      <div
        className="mode-tabs"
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
      <div
        className="editor"
        role="tabpanel"
        id={panelId}
        aria-labelledby={p.tab === 'script' ? scriptTabId : setupTabId}
      >
        {p.tab === 'script' ? (
          <>
            <ScriptPage {...p} />
            {p.scriptView === 'moves' && <InsertMenu onInsert={p.onInsert} clock={p.clock} />}
          </>
        ) : (
          <SetupPage {...p} />
        )}
        <ErrorsBand {...p} onJump={jumpTo} />
      </div>
    </aside>
  );
});

function ScriptPage(p: SidePanelProps) {
  return (
    <>
      <div className="panel-header">
        <div className="panel-title-row">
          <h2 className="sr-only" id={editorLabelId}>Script</h2>
          <div className="subtitle-actions">
            <div className="view-toggle" role="group" aria-label="Script view mode">
              <button
                type="button"
                className="view-btn"
                aria-pressed={p.scriptView === 'moves'}
                onClick={() => p.onScriptView('moves')}
              >
                Moves
              </button>
              <button
                type="button"
                className="view-btn"
                aria-pressed={p.scriptView === 'text'}
                onClick={() => p.onScriptView('text')}
              >
                Text
              </button>
            </div>
            {p.scriptFileName && <span className="subtitle-file">{p.scriptFileName}</span>}
            {p.canUndo && (
              <button
                type="button"
                className="upload-btn undo-btn"
                aria-label="Undo last edit"
                onClick={p.onUndo}
              >
                Undo
              </button>
            )}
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
              onClick={() =>
                downloadBlob(
                  new Blob([p.scriptText], { type: 'text/plain' }),
                  p.scriptFileName ?? DEFAULT_SCRIPT_FILE_NAME,
                )
              }
            >
              Export
            </button>
          </div>
        </div>
        {p.scriptView === 'text' ? (
          SYNTAX_HINT
        ) : (
          <p className="panel-hint">
            Drag to move · right-drag arrow · right-click highlight
          </p>
        )}
      </div>
      {p.scriptView === 'moves' ? (
        <MoveList
          events={p.events}
          snapshots={p.snapshots}
          reachedEventIndex={p.reachedEventIndex}
          errorLines={p.errorLines}
          onSeek={p.onSeek}
          playing={p.playing}
          labelId={editorLabelId}
          onRetime={p.onRetime}
          onDelete={p.onDelete}
        />
      ) : (
        <textarea
          id={scriptTextId}
          className="script-textarea"
          spellCheck={false}
          value={p.scriptText}
          aria-labelledby={editorLabelId}
          onChange={(e) => p.onScriptText(e.target.value)}
        />
      )}
    </>
  );
}

function SetupPage(p: SidePanelProps) {
  const { narration } = p;
  return (
    <>
      <h2 className="sr-only">Setup</h2>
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
        <div className="view-toggle" role="group" aria-label="Board orientation">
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
      <div className="orientation-field">
        <div>
          <span className="orientation-label">Script</span>
          <p className="panel-hint" id={newScriptHintId}>
            Clears the script. Undo (⌘/Ctrl+Z) restores it.
          </p>
        </div>
        <button
          type="button"
          className="upload-btn"
          aria-label="New empty script"
          aria-describedby={newScriptHintId}
          disabled={p.scriptText === ''}
          onClick={p.onNewScript}
        >
          New
        </button>
      </div>
      <section className="subtitle-editor grow" aria-labelledby={subtitleLabelId}>
        <div className="subtitle-editor-head">
          <label id={subtitleLabelId} htmlFor={subtitleTextId}>Subtitles</label>
          <div className="subtitle-actions">
            {p.subtitleFileName && <span className="subtitle-file">{p.subtitleFileName}</span>}
            <ImportButton
              accept=".srt,text/plain"
              label="Import subtitle file"
              describedBy={p.subtitleImportError ? subtitleImportErrorId : undefined}
              onFile={p.onImportSubtitles}
            />
          </div>
        </div>
        <textarea
          id={subtitleTextId}
          className="subtitle-textarea"
          spellCheck={false}
          value={p.subtitleText}
          onChange={(e) => p.onSubtitleText(e.target.value)}
          placeholder={'1\n00:00:01,000 --> 00:00:04,000\nCentral control is established.'}
        />
      </section>
      <section className="subtitle-editor" aria-labelledby={narrationLabelId}>
        <div className="subtitle-editor-head">
          <label id={narrationLabelId} htmlFor={narrationFileInputId}>Narration audio</label>
          <div className="subtitle-actions">
            {narration && (
              <>
                <span className="subtitle-file">{narration.name}</span>
                <span className="narration-duration">
                  {fmtTime(narration.duration, 'always')}
                </span>
                <button
                  type="button"
                  className="upload-btn"
                  aria-label="Remove narration audio"
                  onClick={p.onClearNarration}
                >
                  Remove
                </button>
              </>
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
        <p className="panel-hint narration-hint">
          Follows the timeline. Kept with the script across reloads.
        </p>
      </section>
    </>
  );
}

function ErrorsBand(p: SidePanelProps & { onJump: (target: LineJump) => void }) {
  const rows: { tag: string; text: string; id?: string; jump?: LineJump }[] = [];
  if (p.fenError) rows.push({ tag: 'FEN', text: p.fenError, id: fenErrorId });
  if (p.narrationError) rows.push({ tag: 'AUD', text: p.narrationError, id: narrationErrorId });
  if (p.boardExportError) rows.push({ tag: 'PNG', text: p.boardExportError });
  if (p.scriptEditError) rows.push({ tag: 'EDIT', text: p.scriptEditError });
  if (p.scriptImportError) {
    rows.push({ tag: 'SCRIPT', text: p.scriptImportError, id: scriptImportErrorId });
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
  if (rows.length === 0) return null;

  const collapsed = !p.errorsExpanded && rows.length > ERRORS_COLLAPSED_ROWS;
  return (
    <div className={`errors${p.errorsExpanded ? ' errors--expanded' : ''}`} role="status">
      {(collapsed ? rows.slice(0, ERRORS_COLLAPSED_ROWS) : rows).map((row, i) => (
        <div key={i} className="err-row">
          {row.jump ? (
            <button
              type="button"
              className="err-line err-jump"
              aria-label={`Go to ${row.jump.field} line ${row.jump.line}`}
              onClick={() => p.onJump(row.jump!)}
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
          onClick={() => p.onErrorsExpanded(!p.errorsExpanded)}
        >
          {collapsed ? `Show ${rows.length - ERRORS_COLLAPSED_ROWS} more` : 'Show fewer'}
        </button>
      )}
    </div>
  );
}
