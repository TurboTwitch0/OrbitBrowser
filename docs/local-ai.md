# On-device AI in Orbit

Orbit uses one local model session for the dashboard and standalone Turbo AI chat. Open **Model settings** in the dashboard with **Browse Web** set to **Off**, or use the on-device controls in the standalone chat.

| Choice | Weights and supporting files | Runtime | Approximate free space for a new installation |
| --- | --- | --- | --- |
| Lite | SmolLM2 135M Instruct, q8, Apache 2.0 | WebAssembly on the CPU | 162 MB download plus 120 MB headroom |
| Standard · CPU | Qwen2.5 0.5B Instruct, q8, Apache 2.0 | WebAssembly on the CPU | 542 MB download plus 320 MB headroom |
| Standard · WebGPU | Qwen2.5 0.5B Instruct, q4, Apache 2.0 | WebLLM on hardware WebGPU | 297 MB download plus 320 MB headroom |
| Semantic search | all-MiniLM-L6-v2, q8, Apache 2.0 | Separate WebAssembly encoder | Up to 47 MB including the shared runtime |

Sizes are decimal MB, rounded up and including the chat worker or runtime. The device's actual quota and eviction rules vary. Estimates subtract verified saved bytes on a partial installation. A complete saved model can reload without reserving another full copy. Browsers can hide or pad storage estimates. When a write fails, Orbit shows the storage error and keeps the verified files. It suppresses the conflicting estimate.

## Loading and recovery

- **Choose for me** checks hardware, local files and free space without fetching weights. Lite is the initial default. A usable saved model takes priority. Switching keeps the composer draft and releases the old worker.
- Only a deliberate load, resume or repair may fetch weights. A new question can start an already installed offline model from verified local files. Unloading explicitly keeps it off until the next load.
- **Cancel download** releases the worker. Completed files remain in the browser. **Resume download** reuses whole verified files. A partially received file starts again.
- **Repair download** checks digests and replaces damaged files. **Remove download** requires confirmation and checks the result across all caches for the selected model. It preserves chats, notes, the offline app and the runtime shared with semantic search.
- The offline label requires the installed service worker, current application assets, the selected runtime and model files. A browser can evict any of these. Reconnect to finish the installation when needed.
- Model files stay in the current site and browser profile. Orbit cannot share browser storage across different hostnames. The public model hosts receive asset requests. Local prompts, downloaded page contents and generated tokens are never part of those requests.

## Standard without a GPU

**Use Standard on CPU** selects a separate [Qwen2.5 0.5B ONNX build](https://huggingface.co/onnx-community/Qwen2.5-0.5B-Instruct/tree/22942cb7d7ba4cc81bb4673549ca4d4614469b5e). Choose **Download model** to start the transfer. A failed GPU probe never starts it. Both CPU choices need WebAssembly and background workers. Orbit blocks Standard on devices reporting less than 4 GB of memory. The browser may withhold that estimate. A successful check does not guarantee that the browser can allocate enough memory.

Lite, Standard on CPU and semantic search share the WebAssembly runtime. CPU Standard has its own five pinned files, including a 512,096,557-byte weight. The CPU and GPU weights cannot be interchanged. Switching frees the active worker and preserves typed text. Removing one download leaves the other downloads and the shared runtime intact.

### Model checks during navigation

WebKit can report “Context is stopped” if the browser tears down the page during a Cache API read. A rapid sequence of 32 disconnected reloads reproduced ten page errors on an intermediate build. The automatic model check now waits for the page to be shown and a frame to be painted. Navigating away or closing the chat cancels a queued check. Selecting a model or starting a download takes priority over background work. The new runtime also waits for an in-flight status check before deciding whether to check an updated worker.

The same 32 reloads on WebKit 27.2 passed both with and without instrumentation. Both partial downloads remained removable. The full offline checks passed twice. Run `npm run build` and then `ORBIT_TEST_BROWSER=webkit node scripts/verify-model-reloads.mjs` to repeat this with an isolated profile and synthetic partial downloads.

A later reload run exposed a separate dashboard stylesheet failure. Blocking just the dashboard CSS reproduced the stalled loading screen in both Chromium and WebKit. The production bundler had placed the import rejection handler inside the stylesheet preload. The dashboard now awaits the complete import in a try/catch, so a failed stylesheet reaches the existing error screen. The same check now also blocks the stylesheet in a fresh profile, goes back to the workspace, restores the resource and opens the AI input after a reload.

### Updates to installed models

After a shell update, Orbit checks that the installed manifest contains the current page's JavaScript entry. When only the CPU worker changes and the previous runtime and an ONNX weight are present, Orbit requests just the updated worker script from the same site. The service worker checks its release digest before caching it. A first visit, an empty cache, offline mode or the browser's Data Saver flag skips this background request. No model weights are fetched. If this step cannot finish, use **Load saved model** while online to refresh the runtime.

## Checks before WebGPU downloads

The picker distinguishes missing WebGPU, an inaccessible adapter, a software adapter, insufficient reported system memory (below 4 GB) and insufficient adapter limits. Browser-reported memory is approximate. The browser may withhold it. A GPU without 16-bit shaders can use the 32-bit variant.

The worker asks for the matching GPU variant again and compiles a small compute pipeline before fetching weights. It checks WebLLM 0.2.86's fallback limits of 256 MiB per buffer, 128 MiB per storage binding, 32 KiB workgroup storage, 10 storage buffers per stage and 256 invocations per workgroup. The probe device is destroyed. A real model can still fail during shader compilation, allocation or inference. Every such failure offers Lite. The current cloud Chromium has no usable hardware GPU adapter. **Hardware WebGPU inference is unverified here.**

## Files and integrity

The pinned revisions live in `src/lite-files.js`, `src/turbo-ai-model.js` and `src/meaning-files.js`. `src/model-pins.js` contains decoded byte lengths and SHA-256 values from the corresponding Hugging Face LFS objects and pinned JSON and WASM artifacts. A revision change requires refreshing both the URL and its manifest. The largest Standard WebGPU shard is 68,067,328 bytes. A WebLLM Cache.add failure alone cannot distinguish interrupted transport from a failed cache write.

`src/model-cache.js` fills WebLLM's exact revision URLs and cache names with a verified response before WebLLM starts. Both CPU models and MiniLM use verified custom caches in local-only mode. The picker checks sizes and small configuration digests. For an otherwise complete Standard CPU installation it lists the pinned ONNX file by URL and says that verification is pending. This avoids reading half a gigabyte on the main thread each time the picker opens. The inference worker checks every digest before use, including on disconnected reload. Files with the wrong length, unexpected content, or HTTP partial responses are rejected. Web Locks coordinate cache changes across Orbit tabs where available.

### Standard transfer check

On December 26, 2026, Chromium 159 fetched just the first pinned `q4f16_1` weight in an isolated storage test. Both the old `Cache.add` call and the new verified download received all 68,067,328 bytes through the model host redirect. The new path also passed a full offline digest check and removal. The original failure did not recur. No model was started in this test. Normal WebGPU setup continues to block model requests on this machine because the adapter is unavailable.

## Replies and privacy

`src/local-model.js` owns model state, settings, errors, storage checks, progress, cancellation and speed records. `src/local-prompt.js` selects relevant, completed exchanges. An unrelated question does not receive an inventory of the workspace. File and workspace text is quoted as untrusted data. Preferences enter prompts only when memory is enabled. Local results from the dashboard remain session-only. Standalone chats use the existing on-device history with private material filtered out.

To compare the installed model with a quick answer, type `/model` followed by a question in the dashboard or standalone on-device Turbo AI chat. This skips deterministic tools and public search. It never switches a hosted thread to a local provider or downloads an uninstalled model. Sensitive input and memory commands remain blocked. A dashboard reply is temporary and a standalone on-device reply follows the ordinary local chat retention settings.

Both CPU models can use short, relevant examples for rewrites, invitations and lists. Simple heat transfer and phase change questions can use one fact from the built-in lessons. Personal memory or quoted reference material takes precedence. Examples are separate from chat history, included only for that request and never displayed or stored as generated replies. A normal question can also receive a labeled built-in lesson without loading a model. Use `/model` to test actual inference.

Lite uses deterministic decoding for constrained and factual requests on Balanced. Creative enables sampling and Precise uses greedy decoding. Explicit format limits take precedence over default answer length. Length is an upper bound, with Lite capped at 512 generated tokens. Small models can still be inaccurate or miss the requested format. Check important answers against trustworthy sources.

Standard allows up to 180 seconds for its first text and 90 seconds of silence between later chunks. Both CPU models stop by terminating the worker immediately because the inference loop can delay delivery of a stop message. Standard on WebGPU terminates immediately before first text and gives an active stream up to three seconds for a clean stop. Failed or truncated turns do not enter subsequent model context. Idle hidden sessions release their model after ten minutes.

The model choice uses `orbit.turbo.model.v1`. Length and creativity use `orbit.local-ai.settings.v1`. The latest speed record for each model uses `orbit.local-ai.stats.v1` and contains timings and token counts only. The displayed speed is approximate. Both CPU models measure generated tokens at the token callback. Standard on WebGPU uses the usage record when the runtime supplies one and otherwise estimates from output length.

## Reproducing the checks

- `npm test` covers cache integrity, recovery, quota, feature checks, driver errors, watchdog boundaries and prompt selection. GPU fixtures exercise failure handling.
- `npm run test:offline` checks the installed shell, both chat surfaces, Reader, OCR, storage quota and failed model removal without downloading weights.
- `npm run test:model-limits` limits the origin's storage in a disposable Chromium profile. It tests a real cache write refusal or an early quota warning, then resumes in two windows, cancels the transfer, reloads offline and removes the partial download. This requests public Lite files and can transfer up to the full weight file on a fast connection.
- `npm run test:semantic` interrupts the optional encoder download and verifies that resume fetches just the missing weight. It changes one configuration byte, disconnects Chromium and verifies detection. After a selective repair, it checks real matching, offline reload, both search fields, highlighting and removal.
- `npm run test:model` uses a disposable profile. It interrupts one Lite request, verifies selective resume, introduces a one-byte corruption in the config, checks selective repair, disconnects, reloads, cancels live generation and verifies real replies in both chats. It then removes the model. `npm run test:model -- cpu` runs the same checks on Standard on CPU. `npm run test:model -- standard` verifies download, offline reload, inference and removal on a suitable GPU.
- `npm run test:local-ai` measures eight real offline replies via `/model` in a new profile with Precise decoding. It checks for fresh model statistics and the corresponding saved assistant text. Use `npm run test:local-ai -- cpu` or `npm run test:local-ai -- gpu` for separate Standard reports. The heuristic checks assess topic, format, size and looping. Read the answers before drawing conclusions about factual accuracy.
- `npm run test:local-ai -- lite --extended --strict` and `npm run test:local-ai -- cpu --extended --strict` add twelve writing, format and science questions. Each additional question starts its own conversation. The strict switch also fails the run on a missed quality check. Add `--out path/to/results.json` to retain a separate run.

### Standard on CPU in Chromium

On 26 December 2026, Chromium 159 on a shared Linux host reported no WebGPU adapter. A fresh Qwen installation including the transfer took 94 seconds. Six direct prompts produced six offline replies with 2.3–2.9 seconds to first token and 3.4–5.3 tokens per second. Some answers missed details or added false information. A separate disposable profile passed the interrupted transfer, selective repair, isolated runtime repair, offline reload, two-chat generation and model removal checks. Stopping a real reply restored the draft in 90 ms. These are single-run observations on the initial CPU implementation.

### Standard on CPU in other engines

On the same day, isolated Firefox 159 and WebKit 27.2 profiles completed a fresh Standard CPU installation, reloaded disconnected, generated real responses in both chats and removed the saved model. The initial runs took 3.93 s and 3.34 s to the first token and restored the prompt in 241 ms and 266 ms after stopping. These checks used the CPU implementation before the final picker optimization. A separate Chromium run after the optimization reached the saved model picker in 896 ms without reading the weight on the main thread. These timings include other activity on the host.

We repeated the checks with fresh profiles after the picker change. Neither engine requested the weight from the page while displaying the picker. The worker still checked the entire file when the model loaded. Both completed a second reply on the dashboard and removed the model successfully.

| Engine | Offline reload to picker | Cancellation to restored draft | First token of next standalone reply |
| --- | ---: | ---: | ---: |
| Firefox 159 | 1.36 s | 159 ms | 3.84 s |
| WebKit 27.2 | 13.28 s | 498 ms | 5.16 s |

These are single observations on a busy host, including scheduling and other work during page reload. WebKit startup with a saved CPU model can still be slow. These offline timings are separate from the cold home page measurements.

To repeat the cross-browser checks with Standard, append `cpu` to each `verify-model.mjs` command below. The first installation costs about 542 MB per profile. A successful CPU run gives no evidence about WebGPU.

### Offline Lite checks on other engines

After [installing the browser engines](mobile/README.md#cross-browser-checks), build once. Each command uses a fresh profile and downloads about 140 MB of pinned model files. Run the commands separately so that generation and cancellation timings are easier to interpret.

```sh
npm run build
ORBIT_TEST_BROWSER=firefox node scripts/verify-model.mjs
ORBIT_TEST_BROWSER=webkit node scripts/verify-model.mjs
```

The test disconnects the browser, confirms a service worker controls the reloaded page and stops an active reply. It checks prompt restoration and requires fresh token counts for both the standalone chat and the dashboard. After removing the model it checks that the offline shell is still present and that neither chat posted to the hosted API. The default Chromium run also intercepts dedicated worker requests to test selective repair and resume.

On WebKit 27.2 a status check could read the entire 137,147,981-byte Lite weight file. Disconnecting started overlapping checks and leaving the page with a pending cache read reported “Context is stopped”. Terminating the worker alone reproduced the same failure. Both chats now share one pending inspection. Connectivity changes update the interface without reading weights again. Loading still checks the files and the worker verifies their hashes. Transfers, repairs and changes from another Orbit window request updated file information.

On 26 December 2026 the production build of `e051005` passed fresh Lite installations with Playwright 1.65.2 on Linux. The cancellation column measures the time from requesting a stop during a real reply until the composer held the original prompt with no busy reply. Each number is one observation under concurrent load.

| Engine | Standalone and dashboard offline | Cancellation | Model removal |
| --- | --- | ---: | --- |
| Chromium 159.0.8154.6 | Passed | 278 ms | Passed |
| Firefox 159.0 | Passed | 144 ms | Passed |
| WebKit 27.2 | Passed | 584 ms | Passed |

A second WebKit run opened a copy of a profile from the earlier build. After updating the app it loaded the existing five model files, generated in both chats and removed the model with zero external transfers. Separate Standard WebGPU checks found no adapter in Chromium and no WebGPU API in either of the other engines. All three retained the typed prompt when selecting Lite. None requested Standard weights.

## Measured offline replies

On December 26, 2026 the same eight prompts were run in isolated Chromium 159 profiles. The [recovered build](../evals/local-ai-before.json) at `259ea13` returned the instruction “1–3 short sentences” repeatedly at Precise decoding and scored 0/8. Removing unrelated history, simplifying instructions and fixing list handling raised this to 7/8. A polite rewrite still came back as a general offer to help. With two small editing examples the [updated run](../evals/local-ai.json) scored 8/8. Each reply has a generation record. On the release build, the cold download and initialization took 31.385 seconds. First tokens took 448–1,264 ms with post-first-token throughput of 10.8–19.3 tokens per second. In a separate run, stopping a live Lite response restored the draft in 211 ms. Timing depends on the device and network.

This is a small development set, used for tuning as well as checks. It does not establish a general accuracy rate. Some answers still include unnecessary text, and the evaporation example is imprecise about how liquid turns into vapor. Keep the local model away from high-stakes decisions and check important facts against reliable sources.

## Earlier live upgrade and independent spot checks

On 26 December 2026, one isolated Chromium profile installed Lite from production `0df4262`. It generated offline, then upgraded to `9e908ce` with fresh model downloads blocked. **Load saved model** fetched only the updated JavaScript worker. It reused the five saved Lite files, the WebAssembly binary and its matching module. After disconnecting and reloading, it generated a 125-token reply in the existing chat. A new profile on the release also passed the interrupted transfer, selective repair, offline generation in both chats and removal checks. Stopping a live reply restored the draft in 312 ms. These were separate from Standard.

The [six additional prompts and replies](../evals/production-offline-samples.json) use normal routing. Each prompt starts a new chat. Copies of the test profile started fully disconnected, first on the old site, then on the new site with Balanced and Precise settings. Worker messages confirmed six generated replies on the previous version and five in each new run. The fourth prompt in each new run used a local writing tool. The test verified its displayed text and exclusion from ordinary chat history. The first attempt to read that response from history could not find it. The check was repeated on the visible chat.

| Request | What happened on the new site |
| --- | --- |
| What a thermometer measures | Both settings answered “temperature” in one sentence. |
| Explain condensation | Both described vapor becoming liquid but incorrectly attributed this to evaporation. |
| Two ways to waste less food | Both drifted into packaging and other waste. Balanced gave five items and Precise gave ten. |
| Make “Close the window” polite | The private writing tool returned “Could you please close the window?” without a model request. |
| Saturday book-club invitation | The reply omitted Saturday and the club and added an unrequested genre. |
| Metal spoon in hot tea | Neither reply explained conduction. Both contradicted themselves. |

These misses are important even though the original eight checks passed. The small model still needs verification for science, exact constraints and faithful rewriting. Selecting Precise alone did not solve these examples.

## Offline reply comparison

On 26 December 2026 we repeated the original eight prompts and added the six earlier production questions and six variations. The exact [prompts and scoring rules](../evals/local-accuracy.mjs) cover science, instructions, editing, list length, event details and repetition. These development questions informed changes to the model prompts. Their scores measure regressions on this set. They cannot estimate accuracy on unrelated questions.

Each row used a separate Chromium 159 profile. After installation the browser disconnected. All 60 requests used `/model` with Precise decoding. Each reply required matching saved text and fresh generation statistics. Orbit sent zero POST requests. The first eight prompts shared a conversation and the remaining twelve each used a new one.

| Configuration and complete replies | Checks passed | Install, including transfer | Median time to first token | Median tokens/s |
| --- | ---: | ---: | ---: | ---: |
| [Lite on 626e0e6](../evals/local-ai-extended-before.json) | 11/20 | 30.0 s | 0.72 s | 16.8 |
| [Updated Lite](../evals/local-ai-extended.json) | 20/20 | 43.6 s | 1.67 s | 9.7 |
| [Standard on CPU](../evals/local-ai-extended-cpu.json) | 20/20 | 89.0 s | 5.48 s | 3.4 |

The table records first installations on the builds in the linked JSON files. After the WebKit lifecycle fix in `1abdffc`, Chromium repeated all 40 updated requests from saved installations with the model host blocked. Both models returned exactly the same text as in their fresh profiles. Loading from the cache on this busy host took 3.76 s for Lite and 17.29 s for Standard on CPU. No requests were sent to a hosted model.

The measurements include concurrent browser testing on a shared Linux host. They describe these runs only. We rescored the unchanged replies from the earlier version under the same rules. Review found that the previous scorer rejected a valid insulation explanation about trapped air maintaining body temperature. Crediting it changed the earlier score from 10 to 11. The corrected rule still requires an explanation of how the coat works.

The earlier Lite model confused evaporation and condensation and omitted Saturday from a book club invitation. Both new models kept the dates and venues and explained the direction of heat transfer in the spoon questions. Some passing answers still need care. Lite describes evaporation as occurring “primarily due to its high heat energy.” Molecules can leave the surface of a liquid well below its boiling point. Its thermometer answer repeats “temperature” without explaining the sensor. Standard on CPU says a coat traps heat, giving little detail about how trapped air slows heat loss. The built-in evaporation lesson covers the surface process and explains that boiling is unnecessary.

### What people see in ordinary offline chats

We reopened an isolated Lite profile from `626e0e6` on the new build with the model host blocked. Orbit fetched one updated JavaScript worker and kept all five model files. A disconnected reload restored the unsent draft and the model generated a new reply.

We then tried the six earlier production questions without `/model` on copies of the upgraded installation. Each started a new chat. Balanced and Precise produced the same results. Three requests used a labeled built-in lesson and the polite rewrite used the private writing tool. Only the list and invitation used Lite. The test observed worker text chunks and completion for those two. The rewrite appeared on screen and stayed out of ordinary history.

| Request | Result |
| --- | --- |
| What a thermometer measures | A thermometer measures temperature, which tells us how hot or cold something is. |
| Explain condensation | Condensation happens when water vapor cools enough to become tiny drops of liquid water. |
| Two ways to waste less food | 1. Plan meals ahead of time. 2. Use leftovers to make new dishes. |
| Polite rewrite | Could you please close the window? |
| Saturday book club | Please join us for our book club on Saturday! |
| Metal spoon in hot tea | In thermal conduction, heat moves by direct contact from the warmer tea to the cooler metal spoon. |

### Installed copies and cold offline launch

On the public site at `0f56dde` a fresh Standard CPU installation recovered from an interrupted file and deliberate corruption in an isolated Chromium profile. The app opened offline. Stopping a running generation brought back the draft in 157 ms. A subsequent six-token answer began after 3.032 s. The dashboard also generated offline, and removal succeeded.

After the writing and dashboard recovery changes in `e57d443` and `f250db6`, both models repeated their 20 direct answers word for word on build `index-CHkT1Mv5.js`. Under concurrent testing on this host it took 4.76 s to load Lite and 21.96 s to load Standard on CPU from disk. Model loading is separate from time to first text. For each model we also launched Chromium already disconnected, using a copy of its installed profile. Both chats produced new token records with the shared settings, no external requests and no POSTs. These CPU checks do not establish WebGPU compatibility.

### Switching recipients in a single conversation

On production build `0f56dde`, a request for a greeting about gardens brought back the neighborhood from a previous greeting. The history selector had counted the shared writing format as a subject. It now discounts format and tone words when matching a new writing request. A follow-up such as “make it shorter” or “write another greeting for him” can still use the preceding turn.

We rechecked the change in Chromium after an offline reload with five stored Lite files. One new chat received these requests in order, each prefixed with `/model`. The worker emitted text and completed each turn. No model files were downloaded and no POST requests were made.

| Request | Offline Lite reply |
| --- | --- |
| Write a short greeting to a new neighbor. | Welcome to our community! |
| Write a single short greeting to a friend who likes gardens. | Hi, have you been enjoying gardening lately? |
| Write a short greeting for someone who enjoys chess. | Hi, have you been enjoying chess lately? |

The short examples help preserve the interest. They can also produce repetitive phrasing. The examples apply only to a narrow form of informal greeting. A named recipient, language instruction, additional task or attached material should retain its own instructions.
