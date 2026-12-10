import { Component, type ReactNode } from 'react';
import { downloadBlob } from '../lib/boardExport';
import { DEFAULT_SCRIPT_FILE_NAME, DRAFT_KEYS, drafts } from '../lib/drafts';

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const script = drafts.read(DRAFT_KEYS.script, '');
    return (
      <main className="crash" role="alert">
        <h1 className="crash-title">Gambit stopped on an error</h1>
        <p className="crash-text">
          Your script, subtitles, and setup are kept in this browser. Reload to carry on; if it
          stops again, export the script first so the work is safe outside it.
        </p>
        <div className="crash-actions">
          <button type="button" className="present-btn" onClick={() => window.location.reload()}>
            Reload
          </button>
          {script.trim() !== '' && (
            <button
              type="button"
              className="present-btn present-btn--quiet"
              onClick={() => downloadBlob(new Blob([script], { type: 'text/plain' }), DEFAULT_SCRIPT_FILE_NAME)}
            >
              Export script
            </button>
          )}
        </div>
      </main>
    );
  }
}
