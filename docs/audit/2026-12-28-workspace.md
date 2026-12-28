# Orbit Browser release review · December 28, 2026

The starting revision was [dbd724a](https://github.com/TurboTwitch0/OrbitBrowser/commit/dbd724a) on `main`. It already included the three fixes from the earlier handoff. The next set of changes addresses problems found while using the deployed workflows in isolated browser profiles.

## Find and recover work

| Problem observed | Change and verification |
| --- | --- |
| Opening the inspector at 1024 × 640 obscured the last column of cards. At 320 px, Fit showed six blank blocks. | Canvas reserves the editor area and keeps titles visible at low zoom. **Find on board** can jump to a card outside the rendered viewport. The inspector and Fit now keep all six example cards visible on the tablet. |
| A phone keyboard could hide the current field. Rotation sometimes left focus on the page body. | The editor scrolls the field into view when its available height changes. The rail returns focus to the sidebar toggle even if the browser hides it before the resize callback. The previously lost focus in 4 of 20 Chromium rotations was fixed. After rendering, 20 of 20 rotations in each of Chromium, Firefox and WebKit focused the toggle. |
| Searching for an unfinished task required knowing which board contained it. | `is:task`, `is:card` and `is:board` search the local board store from either input. A task opens with its checkbox focused. Saved filters stay local. Covered keyboard use, same-window changes, live updates from another tab, private terms and offline reload. |
| A rejected save could discard a draft. Two windows could overwrite each other. | Compare the edited board with the version loaded by the tab. Preserve other boards and keep rejected edits in memory for retry or a separate copy. An unsaved draft can still be lost if the browser process closes. |
| Missing task IDs caused false conflicts. Renaming a board with an unreadable card could erase it. | Stable fallback IDs allow earlier tasks and connections to survive edits. An incomplete board offers a separate copy of the readable portion. Import checks IDs, cards, tasks, connections and undo snapshots before replacement. |
| Opening a board and entering a remote image URL caused ten requests in a controlled test. | The same sequence caused zero requests after the change. The host appears before the user chooses **Load image**. The preview uses anonymous CORS and no referrer. The test intercepted all requests and checked failed loading, retry, editing, credential rejection and changed URLs. Hosts can block previews. |

### Backup safety

Use **Data and backup** in Workspace settings or open Privacy Center. Review Add and Replace labels before confirming. Each checkbox corresponds to a complete storage record. For instance, the boards collection can contain many boards. **Missing only** restores absent records and leaves existing ones alone. An already matching backup has nothing to apply.

The restore rechecks selected records before writing. A changed or unreadable record stops the operation. Undo tracks only the replaced or added records, so later edits to a skipped collection survive. Backups are unencrypted device files. There is no cloud sync.

## Inspect evidence in both chats

The new `npm run test:evidence` suite asks 20 follow-up questions about fixed, synthetic ferry reports. It checks exact passage text, original URL and source number, competing evidence, missing sources, unsupported claims and ambiguous requests. For the baseline, the same script ran within an isolated checkout of `dbd724a`. Network and model calls were intercepted and counted.

| Workflow | Cases passed | Fetch attempts | Model attempts |
| --- | ---: | ---: | ---: |
| Earlier workflow | 2/20 | 28 | 9 |
| Updated workflow | 20/20 | 0 | 0 |

Try **What supports the second claim?**, **Show both sides of claim 2** or **Quote source 1**. A purported quotation must match the excerpt for that particular URL. A paraphrase can link to a cited source without being presented as a quotation. These checks measure attribution to saved excerpts. They cannot establish whether a publisher is correct or up to date.

## Real on-device checks

Each run installed the selected model in an isolated profile. The evaluation disconnected Chromium after setup, checked fresh generation statistics and a saved answer for each prompt, then removed the test profile. The latency and speed figures are medians across the 20 responses per model. Other verification work shared the machine, so these timings should be treated as observations for this host.

| Model | Cold setup including transfer | First token | Tokens per second | Rubric | Hosted POSTs |
| --- | ---: | ---: | ---: | ---: | ---: |
| Lite | 31.37 s | 0.918 s | 18.9 | 20/20 | 0 |
| Standard on CPU | 109.54 s | 3.773 s | 5.55 | 20/20 | 0 |

The rubric covers topic, format, nonempty text, length and phrase loops. A pass does not guarantee factual accuracy. In separate Chromium runs, both models completed offline inference in both chats. Stopping a streaming reply restored the prompt in 322 ms for Lite and 66 ms for Standard CPU. Reloading the saved CPU picker took 883 ms and read no model weights.

Verified interrupted model transfers, selective retry, repair of same-length corruption, runtime repair and removal. In a separate quota test, two verified files survived a failed transfer and active cancellation took 41 ms. A real semantic model also passed setup, interruption, repair, offline search in both fields, highlighting and removal.

Chromium exposed the WebGPU API but returned no graphics adapter. Orbit offered Lite or Standard on CPU, retained the prompt and made zero model requests on that check. **WebGPU inference remains unverified.**

## Search performance

`scripts/benchmark-search.mjs` alternates reparsing the board data with reusing a short-lived index. It compares the identity and order of results for every prefix and clears the index between sequences. The fixture has 600 cards, 1,200 tasks and 1,186,465 bytes of JSON. These are JavaScript timings in Node, excluding layout, browser storage and painting.

| Search | Samples per variant | Reparse median | Reuse median | Reparse p95 | Reuse p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Card text | 52 | 10.11 ms | 1.76 ms | 23.14 ms | 6.60 ms |
| Open tasks | 32 | 3.57 ms | 1.47 ms | 8.05 ms | 2.52 ms |

The first run revealed an empty result at the two-letter prefix `co` between matching `c` and `con`. A regression test now checks every prefix. The board index is temporary, is checked against the underlying storage string on each query and is cleared when the suggestion panel closes.

## Startup on a simulated phone

The first 10 paired trials had a median first contentful paint of 620 ms on the starting revision and 660 ms with the changes. The dashboard interaction took 414.5 and 440.5 ms respectively. A resource trace showed some small script requests waiting for a connection. A separate build combined five shared script files into one to test whether that wait mattered.

The larger comparison used two rounds of 12 trials for each of three builds, rotating order within each round and changing which server served each build. Each trial used a new Chromium 159 profile at 390 × 844 with 4× CPU throttling, 80 ms latency, a 10 Mbit/s downlink, reduced motion and no service worker or browser cache. The runner activates Ask immediately after first paint and waits for a visible input. All columns below are independent medians in milliseconds.

| Build | First contentful paint | Ask to visible input | Navigation to visible input |
| --- | ---: | ---: | ---: |
| Starting revision `dbd724a` | 662 | 437.5 | 1,200 |
| Release `20520f7` | 650 | 439.5 | 1,139.5 |
| Experimental shared bundle | 652 | 434 | 1,161.5 |

The combined bundle reduced requests, but it reached the visible input sooner than the release in only 6 of 24 paired trials. The release keeps the existing bundler configuration. First-paint and activation differences across the two builds and the original are small compared with run-to-run variation. There is no reliable overall startup speedup to claim. To repeat a direct comparison, build the original in a separate checkout and run `ORBIT_TRIALS=12 node scripts/measure-home.mjs /path/to/previous/dist` from the current build.

Separate six-pair checks of the release against the original measured 169 to 160 ms from typing to an instant answer, and 97 to 94 ms from activating Spaces to seeing the drawer. The corresponding navigation-to-result medians were 950.5 to 862.5 ms and 822 to 800 ms. Add `--search` or `--drawer` to the measurement command to repeat them.

## Verification

The updated unit suite passed 578 tests, up from 552 on the starting revision. After the rotation fix, the full Chromium suite passed 175 tests without skips. The intelligence suite passed 297 cases with a usefulness score of 0.861. The reliability suite passed 94 cases without a network request. The dependency audit reported zero known vulnerabilities.

The mobile audit passed 143 checks. Visual comparisons covered widths of 320, 375, 390, 430, 568, 768, 1024, 1440 and 1920 px. A separate simulated keyboard exercise reduced a 390 px viewport from 844 to 471, 370 and 310 px in height and then restored it. These are automated browser and viewport checks. Physical device keyboards may behave differently.

The production offline test installs the service worker and then disconnects the browser. Chromium, Firefox and WebKit passed restore, Reader, task search and editing, session recovery, both chats, OCR and storage checks. The service-worker update exercise passed all 19 checks, including corrupt staging files, selective repair and access restrictions.

### Production verification

Vercel deployed [bc3b9dd](https://github.com/TurboTwitch0/OrbitBrowser/commit/bc3b9dd2ed75cdb3f40698102bb3c494939bad29) from `main` to [Orbit Browser](https://orbitcloudbrowser.vercel.app/). At 01:26 UTC, the production release identified itself as `43e45efa4e26c9934391` with entry `/assets/index-CpqW2nrT.js`. All six smoke checks passed. They covered the app shell, 61 verified files (30,936,647 bytes), public citations, Reader extraction, cross-origin rejection and the provider availability endpoint. The manifest and service worker hashes matched the clean local build. The endpoint reported that hosted AI was unavailable.

An isolated Chromium profile installed the live service worker and confirmed all 57 offline files were cached. With the browser disconnected, the test downloaded and previewed a backup, cancelled once, then restored only the missing readings. The newer journal survived. The same session reopened a saved article, completed a Canvas task by keyboard and confirmed that the change persisted after reload. Both chats answered offline exercises and retained study progress. Retrying a simulated failed removal of a partial model left the offline app intact. The run recorded zero POST requests and zero page exceptions.

Separate live checks used sample data to inspect phone and tablet layouts, follow a task to another board, review backup selections and display conflicting passages in a saved fact-check. They also confirmed that the unavailable graphics adapter led to a choice of Lite or Standard on CPU without a model download.

### Reproduce

Use Node 24 and isolated test data. Run the following checks from the repository root. Use an output directory outside the checkout for generated reports.

```sh
ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci
npx playwright install chromium
npm test
npm run test:browser
npm run build
npm run test:evidence
node scripts/eval-intelligence.mjs --out /tmp/orbit-intelligence.json
npm run test:reliability -- --out /tmp/orbit-reliability.json
npm run test:search-bench -- --out /tmp/orbit-search.json
ORBIT_AUDIT_OUT=/tmp/orbit-mobile.json node scripts/mobile-audit.mjs
npm run test:offline
npm run test:updates
npm audit
```

For Firefox or WebKit, install that Playwright engine and run `ORBIT_TEST_BROWSER=firefox node scripts/verify-offline.mjs` or use `webkit` instead. The following optional checks download real model files into disposable profiles.

```sh
npm run test:semantic
npm run test:model-limits
npm run test:model
npm run test:model -- cpu
npm run test:local-ai -- lite --extended --out /tmp/orbit-lite.json
npm run test:local-ai -- cpu --extended --out /tmp/orbit-cpu.json
```

After a Git deployment, run `ORBIT_EXPECTED_COMMIT=$(git rev-parse HEAD) ORBIT_VERIFY_ASSETS=1 npm run test:live`. Environments with an outbound proxy may also require Node's `NODE_USE_ENV_PROXY=1`.
