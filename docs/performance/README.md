# Orbit performance audit — 2026-12-21

See the [December 26 release measurements](2026-12-26.md) for comparisons with the recovered branch, mobile startup, live checks, offline reloads and model timings.

This audit measured the built site before and after the changes. Every number
below comes from a local production build and local Chromium 159. Tests, build
and scripts are in this repository. The machine is a shared cloud VM, so small
differences are noise. Each finding says how many runs it uses.

## How to reproduce

```
npm ci
npm run build
CHROMIUM_EXECUTABLE_PATH=<chromium> npm run perf:audit -- dist --out evals/perf-after.json
CHROMIUM_EXECUTABLE_PATH=<chromium> npm run perf:compare -- evals/perf-baseline.json evals/perf-after.json
CHROMIUM_EXECUTABLE_PATH=<chromium> node scripts/perf-load-ab.mjs <baselineDist> dist 3
CHROMIUM_EXECUTABLE_PATH=<chromium> node scripts/perf-listeners.mjs dist
CHROMIUM_EXECUTABLE_PATH=<chromium> node scripts/perf-memory.mjs dist 5
```

- `scripts/perf-audit.mjs` starts the built site with `vite preview`, then
  measures load, dashboard, search, Canvas and the service worker.
  `PERF_ONLY=canvas,search` runs one section. `PERF_TRIALS` sets load trials.
- `evals/perf-baseline.json` is the untouched build. `evals/perf-after.json` is
  the build with this work. Both use the same script.
- The Canvas seed is 150 or 600 cards with one edge between neighbours. The
  search seed is 320 saved links, 240 Reader highlights and 12 offline readings.
  The dashboard seed is 16 saved turns with 70 lines each.
- Cold mobile runs use 4× CPU slowdown and 150 ms latency at 200 kbit/s.
- `scripts/perf-load-ab.mjs` runs both builds in one process and alternates
  them. This controls for machine load. Use it for load claims.

## Initial downloads and CSS

Built files in the first HTML request. Fonts are not compressed, so the gzip
column for fonts equals their size.

| Files | Before | After |
| --- | --- | --- |
| Entry JavaScript | 355,660 B (124,117 B gzip) | 355,970 B (124,266 B gzip) |
| Main CSS | 123,194 B (27,917 B gzip) | 123,253 B (27,939 B gzip) |
| Other initial JS | 11,777 B | 11,777 B |
| Two preloaded fonts | 69,288 B | 69,288 B |
| Initial total | 559,919 B (226,356 B gzip) | 560,287 B (226,525 B gzip) |

The first page makes 9 requests. These include 3 JavaScript files, 1 CSS file and
2 fonts. No model worker, OCR worker or Canvas script is requested.

Existing splitting already keeps heavy code out of the first load:
`react-vendor` (68.1 kB gzip) loads with a React view, `AgentDashboard` (56.2 kB
gzip) loads when the user shows intent, `CanvasBoard` (11.9 kB gzip) plus
`board-system` (8.3 kB gzip) load only on Canvas, `workflows` (33.0 kB gzip) and
`turbo` (33.9 kB gzip) load on demand. This audit added no new split because the
first-load set did not grow (169 B gzip) and the remaining entry code is needed
for the first screen.

## First paint and main-thread blocking

Interleaved A/B run, 3 trials per build, alternating order, cache disabled:

| Metric | Before | After |
| --- | --- | --- |
| Desktop first contentful paint | 292 ms | 308 ms |
| Desktop blocking time | 0 ms | 13 ms |
| Mobile first contentful paint | 1,872 ms | 1,860 ms |
| Mobile total blocking time | 230 ms | 208 ms |
| Mobile longest task | 280 ms | 258 ms |

A second 5-trial interleaved run showed the same pattern (after: desktop FCP
252 ms, mobile FCP 1,828 ms, mobile blocking 201 ms). The first-load bytes did
not change. The differences are within run noise. The mobile blocking task is
the parse and run of the entry script, not a network wait.

## Dashboard opening and long conversations

Median of 3 open runs. "Long" is a saved chat with 16 turns, 70 lines each.

| Metric | Before | After |
| --- | --- | --- |
| Empty dashboard, click to input | 279 ms | 153 ms |
| Long dashboard, click to input | 323 ms | 218 ms |
| Long dashboard, long-task time | 61 ms | 0 ms |
| Typing handler, average | 0.19 ms | 0.19 ms |
| Heap after open (empty / long) | 7.76 / 10.15 MB | 7.76 / 10.11 MB |

The saved conversation is capped at 16 turns already. Each turn now uses
`content-visibility: auto` with a remembered intrinsic size, so off-screen
turns skip layout and paint. The scroll height of the seeded chat is 35,925 px
after the change and 36,872 px before, so the scroll bar stays close to the real
size.

## Large workspace search

57 keystrokes over 320 bookmarks, 240 highlights and 12 offline readings. The
time is the synchronous input handler, so it excludes the frame wait.

| Metric | Before | After |
| --- | --- | --- |
| Average key | 13.38 ms | 12.69 ms |
| 95th percentile key | 28.1 ms | 30.9 ms |
| Worst key | 45.4 ms | 76.3 ms |
| Average to next paint | 26.89 ms | 30.03 ms |

Search time did not improve beyond run noise. The cleaned highlight list, the
offline reading text and the saved-chat rows are now cached until their stored
value changes, which removes repeated JSON parsing and URL work. The measured
typing time does not show a reliable gain, so this report claims none.

## Canvas

Median of 3 runs per size. Zoom is 15 wheel steps inside one browser
evaluation, so command round trips do not count as frame time.

| Metric | Before | After |
| --- | --- | --- |
| 150 cards, open | 429 ms | 420 ms |
| 150 cards, zoom frame median | 51.9 ms | 32.0 ms (−38%) |
| 150 cards, worst zoom frame | 104.1 ms | 82.2 ms (−21%) |
| 600 cards, open | 722 ms | 598 ms (−17%) |
| 600 cards, zoom frame median | 30.3 ms | 25.5 ms (−16%) |
| 600 cards, worst zoom frame | 309.6 ms | 221.6 ms (−28%) |

Changes:

1. Card components are memoized with stable handlers read through a ref, so a
   zoom or pan no longer re-renders every card. Selection is a `Set`.
2. At zoom below 55%, card text, tasks and images are hidden and shadows are
   removed. The text is unreadable at that size anyway.
3. During an active wheel, pinch or pan, the same light rendering is used. The
   full card returns once the view stops for 180 ms. The measured settle frame
   after zoom is 0.4–2 ms.

The board still draws every card that intersects the viewport. Virtualisation
starts above 120 cards, but a full fit shows the whole board, so 600 cards are
all visible by design. Layout remains pure JavaScript: the existing 400-card
layout test takes about 29 ms, so a worker for layout is not justified by these
measurements.

## Memory, listeners, duplicate requests, service worker

- Repeated dashboard open and Back, 5 cycles: heap 5.3 MB before the first
  open, then 8.8–10.8 MB. It does not grow with each cycle. Window and document
  listeners: 43 on Home, 58 with the dashboard open, 58 on every cycle after.
  No listener growth.
- Listener count: Home 43, dashboard 59, Canvas 41 (window plus document).
  Canvas registers one wheel listener with cleanup, and disconnects its
  `ResizeObserver`. No excessive listener count was found.
- First load makes 9 requests with 0 duplicate resource URLs. No API call runs
  on the untouched start page.
- Service worker: active after the first visit, shell cache holds 42 files plus
  one metadata entry, and the first load still makes 9 requests. It does not
  download a second copy of the page. Hashed assets use the immutable HTTP
  cache. Model workers use separate caches only when the model is used.
- Storage: note drafts and the dashboard draft are debounced (300–350 ms).
  Canvas drag writes no storage during `pointermove`; it saves on release.
  These were confirmed by reading the code and by the existing browser tests,
  not by a write-count trace.
- Model initialisation: no model file is requested on the first page. The 162 MB
  Lite and 280 MB Standard models load only after an explicit action, in
  workers.

## Limits of this audit

- All runs use one shared VM. Chrome frame timing varies by up to 2× between
  runs, so only repeated medians are used. The Canvas and dashboard numbers
  moved in the same direction in separate runs, but the exact values will
  differ on another machine.
- No real phone, real GPU or hardware WebGPU model was available. Mobile is
  emulated with CPU and network throttling.
- Long-conversation rendering is measured with saved local answers. A live
  streamed model answer was not measured.
- Search latency uses saved local data. A semantic ranker with a loaded
  on-device model was not measured.
- Animations were checked by code and reduced-motion rules; a frame-by-frame
  animation trace was not recorded.

## Files changed for performance

- `src/CanvasBoard.jsx`: memoized card layer, stable handlers, gesture light
  rendering.
- `src/canvas-board.css`: far-zoom and gesture rendering rules.
- `src/orbit-workspace.css`: off-screen turn rendering.
- `src/highlights.js`, `src/readings.js`, `src/recall.js`, `src/search-engine.js`,
  `src/intent.js`: cached stored records and precomputed host and text fields.
- `scripts/perf-audit.mjs`, `scripts/perf-compare.mjs`,
  `scripts/perf-load-ab.mjs`, `scripts/perf-listeners.mjs`,
  `scripts/perf-memory.mjs`: measurement scripts.
