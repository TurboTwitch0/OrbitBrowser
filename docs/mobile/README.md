# Orbit on phones, tablets and touch screens

This batch makes the shell, Reader and Canvas usable on small screens and with
touch. It adds a repeatable audit for widths, short heights, landscape, large
text, long chats, large notes and a simulated keyboard.

## Cross-browser checks

The offline, update and layout scripts default to Chromium. Use Playwright's
Firefox or WebKit builds with the same compiled site to compare engines.
This example uses an isolated browser context for each scenario and writes
each layout report outside the tracked evaluation files.

```sh
npx playwright install chromium firefox webkit
npm run build
for engine in chromium firefox webkit
do
  ORBIT_TEST_BROWSER="$engine" ORBIT_AUDIT_OUT="/tmp/orbit-$engine.json" node scripts/mobile-audit.mjs
  ORBIT_TEST_BROWSER="$engine" node scripts/verify-offline.mjs
  ORBIT_TEST_BROWSER="$engine" node scripts/verify-updates.mjs
done
```

Use the matching system libraries for each browser. An installation in a
custom location can set `CHROMIUM_EXECUTABLE_PATH`, `FIREFOX_EXECUTABLE_PATH`
or `WEBKIT_EXECUTABLE_PATH`. Firefox supports the touch and size checks
without Playwright's mobile viewport option. These are Linux browser
engines with simulated viewports and keyboard changes. Real device safe
areas, assistive technology and platform keyboards need separate checks.

The layout audit waits for the Spaces drawer and Reader split view to finish
moving. It tests the bottom navigation separately from the top toggle. The Chromium browser
suite also checks that a rotation releases the workspace when the drawer
becomes a rail. It tests focus restoration, chat answers after a resize,
the Resume browser control and the paint order of private, reload and
offline notices. A background that ignores clicks can still cover text.

## What changed

- **Bottom navigation** (`src/mobile.js`, `src/mobile.css`): a 5-item bar with
  Home, Spaces, Canvas, Search and Ask. It shows at 900 px and below, keeps the
  safe-area inset, and hides when the source browser is open or the keyboard is
  up. Settings → Appearance → **Bottom navigation** turns it off.
- **Adaptive navigation**: the top bar becomes compact on small screens, and the
  Spaces drawer gains **Back**, **Forward** and **Home** buttons. These are the
  accessible alternatives to the swipe gestures.
- **Swipe gestures**: swipe right from the left edge to open Spaces, swipe left
  to close it, and swipe left or right on a page to go back or forward. Swipes
  start only on page background, never on inputs, frames or the Canvas.
- **Long-press menus**: press and hold a workspace tab or a source tab. A menu
  opens with real actions: Open, Filter, Remove (saved notes and links), or Pin,
  Duplicate and Close (source tabs). Desktop right-click opens the same menu.
- **Keyboard-aware sizing**: `visualViewport` sets `--orbit-vv-height`. The app
  and the split view use that height, the bottom bar hides, and the focused field
  scrolls into view when the keyboard is open.
- **Safe areas**: `viewport-fit=cover`, left/right shell padding, drawer and
  settings insets, and bottom bar padding for `env(safe-area-inset-bottom)`.
- **Landscape**: shorter top bar, no status bar, compact hero, narrow drawer,
  and a single-pane source browser on short screens. The bottom bar stays.
- **Mobile Reader controls**: the Reader mode row is sticky with 40 px targets;
  Find in Reader takes its own row and uses a 16 px field; highlight and footer
  buttons are 40 px tall.
- **One-handed use**: primary navigation, the composer and the Reader controls
  sit at the bottom of their own area. The Quit/Ask chips stay in reach.
- **Touch Canvas**: the toolbar shrinks to the screen width and scrolls its tools
  sideways; the minimap hides below 640 px so it cannot cover the zoom bar; the
  card count stacks above the zoom bar. Pinch zoom and card drag were already in
  place and are unchanged.
- **Sidebar behaviour**: the phone drawer closes with Escape, the scrim, its
  toggle or a left swipe. The page behind it becomes `inert`, so screen readers
  and Tab cannot reach hidden content.
- **Drafts** in New note and Add link save 250 ms after typing stops. Orbit
  also checks for changes when the dialog closes or the page is hidden.
  Reopening restores the last saved fields. Submitting clears the matching
  draft. If the browser refuses a write or another window changed the
  draft, cancel the discard prompt to keep editing. Private sessions and
  disabled draft saving leave the previous draft alone. Orbit skips saving
  fields flagged as credentials.
- **Install and PWA**: `/orbit.webmanifest` with 192, 512 and maskable 512 icons,
  an Apple touch icon, standalone display, shortcuts, theme color, and the usual
  Apple meta tags. Settings gains an **App and offline** panel with an install
  button, or Share → Add to Home Screen instructions on iOS.
- **Offline recovery** offers a Try again button when the service worker
  cannot find a complete local copy. With a saved copy, a dismissible
  banner explains which tools work offline. The banner is separate from
  the private session and reload notices.
- **Accessibility**: a hidden live region announces the space and tab after each
  move; the bottom bar has labels and `aria-current`, `aria-pressed` and
  `aria-expanded`; the drawer keeps focus visible; skip links and landmarks are
  unchanged. Long-press menus use `role="menu"`, keep focus inside, and close on
  Escape.

## How to run the audit

```sh
npm run mobile:audit
```

The command builds the app, starts `vite preview` on a free loopback port, and runs
`scripts/mobile-audit.mjs` in Chromium. It writes `evals/mobile-audit.json` and
prints one line per check.

## What the audit checks

The main widths are 320, 360, 375, 390, 412, 430, 768, 1024, 1440 and 1920 px.
Shorter views include 568×320, 390×370, 390×420, 844×390, 932×430 and 1024×600.

For each size it checks the home page, the Spaces drawer, the settings dialog,
the bottom bar, the long-press menu and the Canvas. It also checks:

- horizontal overflow of the document and of visible elements;
- buttons, inputs and selects under 24 px in either direction (WCAG 2.5.8);
- the focused field with a simulated keyboard and the hidden bottom bar;
- text at 200% (root font size doubled);
- a saved 14-turn chat, and the composer with the keyboard open;
- a 16,000-character note in the Notes studio;
- a saved Reader page, the Reader controls, Find in Reader and its input with
  the keyboard open;
- the last edit made just before closing a previously autosaved note
- an edge swipe that opens Spaces and a left swipe that closes it.

The Canvas world is excluded from the element-overflow check on purpose: cards
are meant to sit outside the viewport and the canvas clips them. The toolbar
itself is checked.

## Cross-browser results · 26 December 2026

The build containing `5586d7a` passed the following checks in isolated
Playwright contexts. The [tracked report](../../evals/mobile-audit.json)
contains the individual Chromium layout results.

| Linux engine | Layout checks | Disconnected reload and recovery | Update checks |
| --- | ---: | --- | ---: |
| Chromium 159.0.8154.6 | 143/143 | Passed | 19/19 |
| Firefox 159.0 | 143/143 | Passed | 19/19 |
| WebKit 27.2 | 143/143 | Passed | 19/19 |

The offline suite exercised both chats, an existing reading, a saved quiz,
image text extraction, model removal after a storage failure, private
draft cleanup and note recovery when local storage was full. It uses no
model downloads. Separate model checks are described in
[the local AI guide](../local-ai.md).

## Results (2026-12-22)

- `node scripts/mobile-audit.mjs`: **108 pass, 0 fail**.
- `npm test`: **370 pass, 0 fail**.
- `node scripts/verify-offline.mjs`: passed: offline reload, saved Reader,
  dashboard, standalone chat, failed model removal and retry, OCR, private
  drafts, and note recovery at the real storage quota.
- Screenshots were viewed at 320×568, 390×844, 768×1024 and 844×390, plus the
  file menu and the Reader at 390.

Problems the audit found and the fixes:

| Problem | Fix |
| --- | --- |
| Canvas toolbar was 428 px wide on a 320 px screen | shrinkable flex items, `minmax(0,1fr)` root grid, toolbar `min-width:0` |
| "Open canvas" was 24 px tall on touch | 44 px minimum height under `pointer: coarse` |
| Settings hid under the new bottom bar | drawer and scrim stop above the bar |
| Notes studio toolbar had 17–27 px buttons on touch | 40 px targets for `.ns-btn`, `.ns-link`, format buttons |
| Drawer measured 1–4 px off-screen | measured during the slide animation; the audit now waits for it |
| Reader controls were small and the Find field was narrow | sticky 40 px row, full-width find field |

## Limits

- The keyboard test sets the same class and height variable that the real
  `visualViewport` listener sets. It is not a real phone keyboard.
- The audit defaults to Chromium. Safari on iOS was not tested. Safe areas, the
  `visualViewport` behaviour and Add to Home Screen can differ there.
- No real screen reader (VoiceOver or TalkBack) was used.
- No real device, notch, or hardware pinch gesture was used.
- Text at 200% is simulated with the root font size. Many component sizes are
  in pixels, so this does not scale all text like browser page zoom does.
- Long presses and swipes use timed gestures that can vary under load.
