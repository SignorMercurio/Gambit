# Gambit

Chess timeline renderer. Replays a game from a timestamped script with annotations (highlights, arrows), synced SRT subtitles, a scrubber, custom FEN starts, speed controls, and a short click each time a piece lands (mutable from the transport). Built for a desktop, mouse-driven screen-recording workflow — scrub the timeline, then screen-record a clip or screenshot a frame for videos, lessons, and articles.

![Gambit rendering an annotated chess position](docs/screenshot.png)

## Run

Requires Node.js 22.12+.

```sh
npm install
npm run dev
```

Open the URL Vite prints (typically http://localhost:5173).

## Script syntax

```
[mm:ss] e4!                 # SAN move; optional quality suffix: !!, !, ?, or ??
[mm:ss] hl d4,e4 pin        # highlight squares (also accepts "highlight"); optional pin lasts until cl/rs/st/fen
[mm:ss] f1->c4 pin          # arrow; pin is optional; also accepts →, "to", or "arrow"
[mm:ss] cl                  # clear annotations (also accepts "clear")
[mm:ss] rs                  # reset to the configured Start FEN (also accepts "reset")
[mm:ss] st                  # reset to the standard position (also accepts "start")
[mm:ss] fen <FEN>           # set a position (also accepts "setfen")
[mm:ss] br                  # enter a variation (also accepts "branch")
[mm:ss] ml                  # return to mainline (also accepts "mainline")
[mm:ss] rp [seconds]        # replay prior mainline moves, 0.5s each by default (also accepts "replay")
[mm:ss] mind                # enter the deterministic mind's-eye view
[mm:ss] reveal              # reveal the full board again
[mm:ss] ask 3 Which move?   # question card under the board with a 3s countdown (1–30s)
```

A line that starts with `#` is a comment. The `#` notes after each command above
annotate this README; a script line carries no trailing comment.

`rp` replays every successfully applied move before it that is outside all
`br` / `ml` variations. Each move takes 0.5 seconds unless `rp <seconds>` gives
a different step: 0.1–10 seconds, written with a leading digit and at most one
decimal place (`rp 1`, `rp 0.5`); anything else is a script error. The replay
keeps the authored start time, including finer precision such as `[3.06]`.
Resets, standard starts, and valid FEN changes between moves are honored without
consuming a replay step. A reset after the last move can hold the starting board
for explanation before `rp`; replay finishes on its last move and subsequent
commands continue from that position. The replay
must fit before the next authored event; otherwise Gambit shows a script error
and leaves the board unchanged. Use `reveal` before `rp` when mind's-eye mode is
active.

## Board PNG export

Use **Export PNG** in the editor header or the Present bar to download
the currently visible board as a 1440×1440 image. The export keeps the current
orientation, coordinates, pieces, highlights, arrows, last-move tint, checks,
capture effects, annotation badges, and mind's-eye frame. Subtitles, controls,
the move list, and in-progress editing gestures are excluded. Browser zoom and the board's
onscreen size do not change the output dimensions.

The PNG is the frame on screen at the moment you click; playback and editing
carry on while it renders. If rendering takes longer than 15 seconds, an error
appears and you can retry.

## Video render

Instead of screen recording present mode, render a timeline to video frame by
frame (needs `npm run dev`, ffmpeg, and a Chromium-family browser; pass `--chrome`
or set `$CHROME` if none is found):

```sh
node scripts/render-video.mjs --script output.gambit --fen '<FEN>' \
  --srt output.srt --audio output.mp3 --out render.mov
```

The output is a 30fps H.264 MOV of present mode at 1440×900 @2x, cropped to the
board and its subtitle strip, with the narration and the piece clicks mixed in. `--until 20` renders a 20-second preview.
The board faces the side to move in `--fen` (Black at the bottom when Black is
to move); `--orientation white|black` overrides it.
The render keeps the stage flat (the editor's vignette and ghost squares are
off) and tags the board's rect in the MOV as `gambit_board=x,y,w,h`,
so a compositor can keep the board opaque and key the flat stage around it onto
its own backdrop.

## Subtitles

Open the **Setup** tab to paste SRT text or import a `.srt` file. Subtitle cues use standard SRT time ranges and must be separated by a blank line:

```
1
00:00:01,000 --> 00:00:04,000
Central control is established.
```

## Commands and shortcuts

Press `⌘K` / `Ctrl+K`, or **Commands** in the header, for the command palette. It
lists every action available right now with its shortcut; typing a time (`1:23`)
or a line (`L12`) jumps there instead.

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `←` `→` | Step 1 second; with `Shift` 0.1 second, with `Alt` one event |
| `0` | Rewind to start |
| `[` `]` | Slower / faster |
| `P` | Present mode (`Esc` exits) |
| `F` | Flip the board |
| `M` | Mute or unmute the move sound |
| `E` | Export the board PNG |
| `1` `2` | Script / Setup tab |
| `⌘\` | Show or hide the editor panel (a drawer over the board in a narrow window) |
| `⌘Z` `⇧⌘Z` | Undo / redo script edits |
| `F8` | Go to the next error |
| `⌘↵` | In an editor, seek to the caret's line (or click its line number) |

Drop a script, an `.srt` file, or narration audio anywhere on the window to import
it. Clearing or replacing the script, the subtitles, or the narration shows an
**Undo** for a few seconds.

## Development

```sh
npm test              # node --test "test/*.test.mjs", one file per module
npm run test:browser  # motion and storage in a real Chromium; set $CHROME if none is found
npm run build
```

Contributor notes: [AGENTS.md](AGENTS.md); the test suite is the specification.

## Credits

Staunty chess piece SVGs by sadsnake1 via Lichess, modified for Gambit
(warmer outline color; nothing else changed). See the
[piece asset notice](./public/licenses/LICENSE-pieces.txt) (CC BY-NC-SA 4.0)
for the exact changes.
That license includes a NonCommercial restriction; confirm that it covers the
intended recording/distribution, or replace the piece set before commercial use.

## License

Code is licensed under [MIT](./LICENSE).

Chess piece SVGs remain [CC BY-NC-SA 4.0](./public/licenses/LICENSE-pieces.txt);
see Credits above for the NonCommercial caveat. Fonts remain
[OFL-1.1](./public/licenses/LICENSE-fonts.txt). Chess rules are provided by
[chess.js](https://github.com/jhlywa/chess.js) under
[BSD-2-Clause](./public/licenses/LICENSE-chess.js.txt).
