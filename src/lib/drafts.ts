export const DRAFT_KEYS = {
  script: 'gambit:draft:script',
  subtitles: 'gambit:draft:subtitles',
  fen: 'gambit:draft:start-fen',
  orientation: 'gambit:draft:board-orientation',
  presentPgn: 'gambit:draft:present-pgn',
  moveSound: 'gambit:draft:move-sound',
  panel: 'gambit:draft:panel',
} as const;

export const DEFAULT_SCRIPT_FILE_NAME = 'script.gambit';

type DraftStore = Pick<Storage, 'getItem' | 'setItem'>;

export function createDrafts(store: () => DraftStore) {
  let refused = false;
  const listeners = new Set<() => void>();
  const settle = (next: boolean) => {
    if (next === refused) return;
    refused = next;
    for (const listener of listeners) listener();
  };
  return {
    read(key: string, fallback: string): string {
      try {
        return store().getItem(key) ?? fallback;
      } catch {
        return fallback;
      }
    },
    save(key: string, value: string): void {
      try {
        store().setItem(key, value);
        settle(false);
      } catch {
        settle(true);
      }
    },
    refused: () => refused,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const drafts = createDrafts(() => window.localStorage);

export const DRAFTS_REFUSED =
  "Changes are not being saved: this browser's storage is full or blocked. Export the script to keep it.";

export const PANEL_NARROW_QUERY = '(max-width: 1240px)';
