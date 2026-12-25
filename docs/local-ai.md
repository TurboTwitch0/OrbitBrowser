# On-device AI in Orbit

Orbit can answer questions without a network. This page explains what each
model needs, what Orbit checks before it downloads, and what was measured.

## Models

| Choice | Model | Size | Runtime | Licence |
| --- | --- | --- | --- | --- |
| Lite | SmolLM2 135M Instruct | 162 MB | WebAssembly, CPU | Apache-2.0 |
| Standard | Qwen2.5 0.5B Instruct | 280 MB | WebGPU, graphics card | Apache-2.0 |
| Search by meaning | all-MiniLM-L6-v2 | 25 MB | WebAssembly, CPU | Apache-2.0 |

Orbit downloads a model only when the user asks for it. It asks the browser to
keep the files with `navigator.storage.persist()`, so a full disk cannot quietly
remove them.

## Device check

`classifyDevice()` in `src/local-ai.js` turns browser facts into one report:

- WebGPU is present or absent.
- The adapter is hardware or software (fallback).
- The adapter supports `shader-f16`, which picks the 16-bit model files.
- Device memory (`navigator.deviceMemory`) and processor cores.
- Data saver (`navigator.connection.saveData`).

Rules:

- No WebGPU: Standard is refused. Lite stays available.
- Software WebGPU: Standard is refused. The reason is shown. Lite stays available.
- Less than 4 GB of reported memory: Standard is refused.
- Hardware WebGPU without `shader-f16`: Standard runs with the 32-bit files and
  a warning that it is slower.
- Lite needs a browser with WebAssembly and background workers. Two or more
  cores are recommended.

The model menu disables Standard when the device cannot run it. The model row
always says why, and names Lite.

## Storage

Each choice needs its download size plus working room:

- Lite: 162 MB + 120 MB.
- Standard: 280 MB + 320 MB.

`storagePlan()` compares that total with `navigator.storage.estimate()`. When the
browser reports a quota and the free space is too small, the download button is
disabled and the row says how much is free. When the quota is hidden (some
private windows), Orbit does not block the download.

## Downloads

- Progress is one fraction from 0 to 1 for every runtime. The bar never moves
  backwards.
- Lite counts all five model files, not just the weights, so a resumed download
  that only needs a tokenizer still moves the bar.
- A cancelled or failed download leaves complete files in the browser cache.
  The next load reuses them. The button says **Resume download**.
- The model row counts present files and reads each JSON file. A file with zero
  bytes or broken JSON is reported as damage, and the button says
  **Repair download**. Repair deletes only the damaged files, then the normal
  loader fetches them again.
- **Remove download** deletes every file for the selected model and leaves chats,
  notes and the shared app files alone.

## Speed and streaming

Every reply is measured in the worker:

- time to the first word,
- generated tokens,
- tokens each second.

The last record for each model is kept in `orbit.local-ai.stats.v1` (no prompt
text) and shown under the model menu. A saved answer is never claimed as faster
than the measurement.

Streaming sends each chunk to the page as it arrives. The page appends text and
scrolls only when the reader is already at the end.

## Cancellation

- Standard: the main thread asks the worker to interrupt. If no word has
  arrived yet, the worker is stopped at once. If words are flowing, it gets
  three seconds, then the worker is terminated.
- Lite: the ONNX runtime keeps its worker busy between tokens, so a cancel
  message can wait for the whole reply. Orbit stops the worker at once instead.
  Memory is freed and the saved files stay, so the next load takes about two
  seconds from the cache.
- A cancelled reply is not saved and the prompt goes back into the composer.
- Measured here: cancel returned in about 1.2 s on a Lite reply in progress,
  with the prompt restored and no partial answer in the chat.

## Memory

- A local model lives in its own worker. `unload()` terminates the worker and
  releases graphics and processor memory.
- The toolbar button **Unload model** does this at any time. The downloaded
  files stay.
- A loaded model is unloaded after ten minutes with the tab hidden, so the
  browser gets its memory back.
- Standard unloads any earlier engine before a new download, so two models
  never share graphics memory.

## Reply length and creativity

Two simple choices: **Short / Balanced / Long** and **Precise / Balanced /
Creative**. They map to exact `max_tokens`, `temperature` and `top_p` values in
`generationOptions()`. Lite uses greedy decoding for **Precise** and adds
sampling otherwise. The choice is stored in `orbit.local-ai.settings.v1` and
applies to the next reply, not to saved text.

## Switching models

Changing the model keeps the prompt. When a local reply is running, the reply
stops, the typed text goes back into the composer, and the new model is set up.
A hosted reply is never stopped by a model change.

## Offline conversation and workspace

Chats, drafts, notes, highlights, study progress and memory are local. With the
Lite or Standard model saved, these flows work with the network off:

- chat with the current agent,
- questions about saved notes, boards, highlights and study goals,
- semantic search over saved notes (25 MB MiniLM model),
- Memory commands and Recall answers, which never use a model at all.

## Software WebGPU

**Finding:** a software adapter passes the WebGPU check and WebLLM starts to
load. It then spends minutes compiling shaders and generating the first token.
The old client timeout was 120 seconds and ended the request with no words. It
looked like a stall, and the files were already downloaded.

**Fix:** Orbit now reads `adapter.info.isFallbackAdapter` in the page and in the
worker. It refuses Standard before the download, says why, and offers Lite. If a
software adapter somehow reaches generation, the first-token timeout is now 180
seconds, the quiet-stream timeout is 90 seconds, and a long reply is not cut off
by a fixed total limit.

The same rule protects a real card that is very slow: after the first word,
Orbit waits for the next word, not for the whole reply.

## Models that were evaluated but not added

| Model | Licence | Size | Why it is not in the picker |
| --- | --- | --- | --- |
| SmolLM2-360M-Instruct | Apache-2.0 | about 390 MB | Slower than Lite for a small quality gain. It would add a third download with no clear user. |
| Qwen2.5-1.5B-Instruct (WebLLM) | Apache-2.0 | about 1.1 GB | Needs a hardware adapter with `shader-f16` and about 2 GB free memory. Stalls on software WebGPU, like Standard. Worth adding only for strong desktops, after a real inference test. |

No model is reported as working until a real reply is generated on the target
device. `npm run test:local-ai` runs a scored check in a real browser and writes
`evals/local-ai.json`. A synthetic download or a seeded cache does not count.

## WHAT WAS VERIFIED HERE

- Unit tests: `npm test` covers the device matrix, storage plan, progress
  shapes, resume fractions, cache damage, settings, the meter, failure advice,
  idle unload and the Standard file list.
- Real inference: Lite (SmolLM2 135M) loaded in a Chromium preview and answered
  a chat prompt. Measured result: 49 tokens, first word in 1.57 s, 16.8 tokens
  each second. The reply was short but off topic, which fits a 135M model.
- Corruption: a zero-byte `config.json` in the Lite cache showed
  "Saved model files are damaged" and a **Repair download** button. Repair
  loaded the model again in about five seconds.
- Cancel: a Lite reply in progress stopped in about 1.2 s. The prompt returned
  and no partial answer was saved.
- Settings and switching: Short/Precise was stored and survived a model switch.
  A typed prompt stayed in the composer while the model changed.
- Standard did **not** work in this preview browser, and this is a real limit:
  the adapter reports Apple Metal 3 with `shader-f16`, yet the load failed. Two
  separate causes were seen. First, `Cache.add()` failed on a 68 MB weight file
  even though the same file downloaded with `fetch`. Second, with the IndexedDB
  backend the weights loaded, then WebGPU rejected the compute pipeline
  (`index_kernel`). Standard is therefore **not** verified. The app now names a
  cache write failure and a shader failure, and points to Lite.
