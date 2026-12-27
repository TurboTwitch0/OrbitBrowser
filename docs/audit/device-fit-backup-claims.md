# Canvas fit, device backup and claim links

## Scope

The December 27 handoff described uncommitted changes. The cloud checkout did not open. The linked report and uncommitted files were unavailable on GitHub, so this implementation uses the verified `main` commit `570a0f1` as its baseline. The other visible branch was 45 commits behind that revision. The unavailable checkout was left untouched.

## What changed

- **Canvas** measures the mounted inspector just before fitting. Desktop cards center in the free space to its left. An inspector presented as a bottom sheet does not subtract horizontal space. On a phone, automatic fit starts at a readable zoom. The Fit button can still show the whole board. Height-only changes on narrow screens preserve the view while typing.
- **Workspace settings → Data and backup** starts with Download full backup and Restore full backup. The same validation, confirmation, stale-write check and undo journal serve both Settings and Privacy Center. Choosing a file opens a review. It writes nothing until confirmation. A cancelled or invalid selection clears the pending review.
- **Backup safety** uses the existing checked JSON format. It includes saved workspace records, without the private session, session-only drafts, downloaded model binaries, privacy preferences, trash or restore journal. An unreadable record stops the export. Data that fails automatic restore validation is labeled as a recovery copy. Download links remain available for 60 seconds. The status reports the request, item count and size. Browsers do not confirm that a user completed a save. Files are unencrypted and should be stored privately.
- **Evidence** already had empty citation slots for unsupported claims on this baseline. Quote slots now follow the same order. Structured claim rows take precedence over older compacted lists. Each side of conflicting evidence has its own link. A shared legacy citation is accepted for only one point. Reformatting carries each point's quote, title and URL together. A target must match a valid public source after URL normalization.

## Repeatable checks

Use Node 22.12 or newer and the checked-in lockfile. The Vercel install command uses `ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci`. For local Chromium, run `npx playwright install --with-deps chromium` or set `CHROMIUM_EXECUTABLE_PATH` to an installed executable.

```sh
node --test server/board-system.test.js server/privacy.test.js server/reliable-evidence.test.js
node --test --test-name-pattern='device release' test/browser.test.js
npm test
npm run test:browser
npm run build
npm run test:offline
```

The four browser cases measure card bounds on startup, resize and explicit Fit, read the downloaded JSON, confirm restore and undo, reject a malformed file at 320 px, simulate a blocked download, and check rendered claim links against saved evidence. All browser data comes from disposable profiles.

## Verification

The isolated preview used Chromium 158 with the repository's Playwright. Its test-only installer and build command are excluded from the release tree. The first combined check exposed a mobile test that tried to tap a collapsed sidebar. The corrected test opens Spaces before selecting Settings.

- [Full verification build](https://github.com/TurboTwitch0/OrbitBrowser/commit/fe947d46a322406ae023de582dead76a1b20eb56) passed `npm ci`, `npm test` (552 passed), `npm run test:browser` (158 passed) and `npm run build`. The preview required the reported counts and zero skipped tests.
- [Offline verification](https://github.com/TurboTwitch0/OrbitBrowser/commit/8cc333d4cab1d94ad984680b29e2b45ae0e9e06c) passed `npm run test:offline`. After installing the production service worker and disconnecting the browser, the phone downloaded an actual file, reopened it and cancelled the restore. The saved reading remained intact and no undo record was written.
- [Evidence and layout verification](https://github.com/TurboTwitch0/OrbitBrowser/commit/80228e8eba3e45a9eb4cd804a002cebc455440c6) passed 94 of 94 deterministic reliability cases with zero network calls. The production build was exercised at 320×568, 375×667, 390×844, 430×932, 568×320, 768×1024, 1024×640, 1440×900 and 1920×1080. Chromium captured both views at each size. The checks measured card bounds, centering, control visibility and pointer reachability. At 1024×640 the open inspector measured 300 px. Screenshot dimensions were checked programmatically. There was no manual visual review.

## Production

GitHub `main` advanced from `570a0f1` to [the verified application revision](https://github.com/TurboTwitch0/OrbitBrowser/commit/2ddbf4937910bd7877a648a351b414cd8a1bd2b7) through the existing Vercel integration. On December 27, 2026 at 20:43 UTC, [the live verification](https://github.com/TurboTwitch0/OrbitBrowser/commit/3b7e20079c03c6195ac3247d639ad1b55c9af1ee) passed all six checks against [Orbit Browser](https://orbitcloudbrowser.vercel.app/). It required the exact commit, matched the entry, manifest, HTML and service worker, verified every listed asset and exercised public references, Reader, its cross-origin rejection and hosted AI provider status.

For a later deployment, run the following from the clean revision once Vercel marks it successful.

```sh
ORBIT_EXPECTED_COMMIT="$(git rev-parse HEAD)" ORBIT_VERIFY_ASSETS=1 npm run test:live
```
