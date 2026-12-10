# Gambit

A Vite + React chess timeline renderer for teachers and content creators: a
deterministic, recordable chess board driven by a small timestamped script.

```sh
npm run dev        # Vite, usually http://127.0.0.1:5173/
npm test           # the specification; CI runs it and the build
npm run test:browser  # motion and storage in a real Chromium; run after UI changes
npm run build      # typechecks, then bundles
```

## The Invariant

Script text, Start FEN, and current time fully determine the board. Every feature
derives from those three; nothing caches a second copy of board state, and no surface
writes board state directly. If a change makes the same three inputs render two
different frames, the change is wrong.
