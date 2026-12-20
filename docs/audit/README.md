# Orbit Browser reliability audit

20 December 2026 · [Live workspace](https://orbitcloudbrowser.vercel.app/) · [Code changes](https://github.com/TurboTwitch0/OrbitBrowser/compare/2f0c372...b8adfbb)

I reproduced the following problems on the original build, `2f0c372`, using disposable Chromium profiles, synthetic records and dummy credentials. The revised build uses the same dependencies. The most serious issues involved private text, lost work and answers that were invisible on phones.

## A reply that disappeared in landscape

At 568 × 320, ask Turbo AI “What is 21 × 2?”. The answer was present in the page with zero pixels available for the conversation. Compact model settings now leave a 74 px scroll area with the result visible. A 390 × 370 viewport grew from 7 px to 125 px. The setup row expands on demand and Escape returns focus to it.

| Before | After |
| --- | --- |
| ![Landscape screen with model setup and no visible answer](landscape-before.png) | ![Same question and screen with the answer 42 visible above the composer](landscape-after.png) |

These are screenshots of local production builds in Chromium with mobile viewport and touch emulation. The Memory dialog also uses one scroll area so a short viewport can reach the saved entries and their controls.

Opening a saved reading before visiting Turbo AI exposed a second layout problem. In the stacked layout, the reading area could shrink to 57 px and the conversation to 0 px. At 740 × 600 or smaller, Orbit shows one pane at a time. **Back to workspace** and **Resume browser** preserve the draft and reading position. The browser test opens a saved passage in paragraph 74, switches to chat, resumes the passage, then resizes a focused chat to simulate a keyboard. It checks focus, visible text, scroll position and the absence of a second fetch.

## Findings and repeatable checks

| Reproduction | What changed |
| --- | --- |
| Try to save a dummy password as a memory, close the chat and reopen it. The refusal still left the text in chat storage. | Both chats filter recognized secrets and private commands before drafts and history. Recall, branches, exports and restored model context also filter older private exchanges. |
| Say “Forget about ...” with several memories saved, or prevent a memory write. | An empty match cannot erase the collection. Memory now reports failed writes, and a multi-item forget uses a single write. |
| Open two windows, then create a note or bookmark in each. A stale window could overwrite the first change. | Writes preserve unrelated records. Conflicting changes to one record produce a warning and leave the local edit available. Note backups include unsaved edits. |
| Export and reimport a title-only note, a body over 20,000 characters and similar notes in two Spaces. | The backup preserves whitespace, full text, Space, folder, tags, task targets and valid references. Import accepts up to 500 entries and 16 MiB, subject to device space. |
| Delete a chat in one window, then leave the other or start a new chat there. | Both chats reconcile updates and avoid restoring the deleted conversation. Deleting an active conversation elsewhere cancels its pending reply. Interrupted requests keep the draft, and regeneration leaves the last complete answer saved until success. |
| Search for text after the 30th paragraph of a saved article, including one already open in Web view. | Search covers all retained paragraphs, selects the saved version and jumps to the passage. Reader splits long paragraphs and labels shortened copies. Limits remain 12 copies, 90 paragraphs and 120,000 characters per copy. |
| Paste a dummy token in a URL fragment, encoded key or Reader redirect. | The shared address checks stop recognized credential URLs before bookmarking, restoring or fetching them. Both inputs also accept labeled public identifiers, including ISBN links and long post IDs. |
| Block a dashboard download or deny a model-cache deletion. | Home remains reachable after a loading failure. Orbit checks remaining files, reports incomplete removal and offers a retry. A missing graphics adapter produces guidance before downloading Standard. |
| Fill a temporary browser profile to its real local storage limit, edit a note, free space and edit again. | The prior saved body survives, the user sees a session-only warning, and the next successful save persists. The production test runs this in a separate local profile. |

These are safeguards for recognized formats. Orbit cannot identify an arbitrary secret in free text. Keep credentials and payment details out of notes, prompts and uploads. The cross-window tests exercise stale state and ordered changes. Browser local storage offers no transactional guarantee for writes that occur at exactly the same time.

## Performance

| Local production measurement | Original | Revised |
| --- | ---: | ---: |
| Untouched Home JavaScript, including module preloads | 510,660 bytes | 276,027 bytes |
| Same files, compressed individually with gzip | 169,376 bytes | 97,893 bytes |
| All assets listed in the offline manifest, gzip | 654,844 bytes | 664,256 bytes |

The initial JavaScript decreased by **42.2% compressed**. React and the browser panels load on demand on an empty Home page. A restored browser pane can request them immediately. The service worker separately warms the offline files, including the startup scripts, so the two totals overlap. The offline set grew by about 1.4%. The byte counts describe payload size. Network latency varies by device and connection.

I tested the first AI open as well as the initial page. The first revision reduced startup downloads but added a second loading delay to the dashboard. I removed that delay and repeated the test.

| Median of eight cold runs per build | Original | Revised |
| --- | ---: | ---: |
| First contentful paint | 854 ms | 686 ms |
| Immediate Ask Turbo AI click to visible composer | 410.5 ms | 416 ms |
| Navigation to visible composer | 1,320 ms | 1,129.5 ms |

The runs alternated order in separate Chromium profiles at 390 × 844, with 4× CPU slowdown, 80 ms latency, 10 Mbit/s download, no HTTP cache and the service worker blocked. Each click followed the first paint without a hover. The click times were comparable and time from navigation to the composer improved by about 14%. A second run while the browser suite was active showed the same direction, with 1,490 ms and 1,342 ms from navigation to composer, and 447 ms from click to composer for both builds. These local trials do not predict a specific device’s timing.

Reader search now reuses normalized text while the saved library is unchanged. In an isolated comparison during the Reader work, 12 articles of 78 paragraphs each (1,247,513 characters of stored JSON) took 14.1 ms per single-term input on the original build and 1.8 ms with indexing. Multi-term input took 14.3 ms and 3.0 ms respectively. The final builds were also measured under load, with 20.55 ms and 1.15 ms for one term, and 16.6 ms and 3.1 ms for several terms. Each series used 55 changing queries. The median excludes the first sample. These measurements cover the input handler on this machine and exclude painting and network time.

## Verification

The original unit and browser suites passed 274 and 90 tests respectively. The revised suites passed **288 unit tests and 110 browser tests**, with zero failures or skips. The production build and offline check passed. The dependency audit reported no known vulnerabilities. The package lockfile is unchanged.

Use Node 22.12 or newer. The browser scripts accept `CHROMIUM_EXECUTABLE_PATH` for a system Chromium installation.

```sh
npm ci
npx playwright install chromium
npm test
npm run test:browser
npm run test:offline
npm audit
```

The offline check builds the app, verifies every installed shell asset and exercises disconnected reload, saved Reader, both chats, cache-deletion retry, screenshot OCR, text-file privacy and real local storage exhaustion. The browser checks await asynchronous clipboard and cache operations before evaluating their results.

A separate local upgrade check served the two production builds successively at the same address. With the network disconnected, the older window could load its deferred AI dashboard. The updated window reloaded, found the previous version’s saved passage, ran a calculation and returned to its reading position.

After building, run `node scripts/measure-home.mjs` to measure the current version. To compare two local builds, pass the earlier Orbit build’s `dist` directory as the only argument. The script starts loopback previews, alternates test order, reports medians and removes its browser profiles on exit. It sets no timing threshold.

Optional integration checks download model files into disposable profiles. The live check makes requests to the production site.

```sh
npm run test:semantic
npm run test:model
npm run test:live
```

MiniLM returned matches offline in both search bars. Lite downloaded, generated a completed reply offline and was removed. This checks completion only. In a separate trial Lite did not follow a one-word instruction.

Standard downloaded, loaded offline and was removed in a separate cache test with software WebGPU. Generation reached the 120-second timeout on that adapter. The recovery message appeared and the prompt survived. The removal click immediately after the stall also timed out on that run. Hardware WebGPU generation remains unverified. Run `npm run test:model -- standard` on a supported device.

The live deployment reported hosted Groq unavailable. Controlled streams covered interruption and retry. Native operating-system pickers, physical phone keyboards and real hosted generation remain unverified. Screenshot OCR and file attachment were exercised through the file inputs.
