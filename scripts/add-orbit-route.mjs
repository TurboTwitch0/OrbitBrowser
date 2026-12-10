import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';

const output = new URL('../dist/', import.meta.url);
const namedRoute = new URL('orbitbrowser/', output);
const index = new URL('index.html', output);
await mkdir(namedRoute, { recursive: true });
await copyFile(index, new URL('index.html', namedRoute));

const emitted = await readdir(new URL('assets/', output), { withFileTypes: true });
const worker = emitted.find(entry => entry.isFile() && /^turbo-ai\.worker-.+\.js$/.test(entry.name));
if (!worker) throw new Error('The offline AI worker is missing from the build.');
const litePattern = /^(?:turbo-lite\.worker-.+\.js|ort-wasm-simd-threaded(?:\.jsep)?-.+\.(?:mjs|wasm))$/;
const screenPattern = /^(?:turbo-screen-ocr-.+\.js|worker\.min-.+\.js|tesseract-core-lstm\.wasm-.+\.js|eng\.traineddata-.+\.gz)$/;
const lite = emitted.filter(entry => entry.isFile() && litePattern.test(entry.name))
  .map(entry => `/assets/${entry.name}`).sort();
if (!lite.some(path => path.includes('/turbo-lite.worker-')) ||
    !lite.some(path => path.endsWith('.wasm')) ||
    !lite.some(path => path.endsWith('.mjs'))) {
  throw new Error('The Lite model’s offline runtime is missing from the build.');
}
const assets = emitted.filter(entry => entry.isFile() && entry.name !== worker.name &&
  !litePattern.test(entry.name) && !screenPattern.test(entry.name))
  .map(entry => `/assets/${entry.name}`).sort();
assets.push('/orbit.svg');
const workerPath = `/assets/${worker.name}`;
const version = createHash('sha256').update(await readFile(index)).update(JSON.stringify([assets, workerPath, lite])).digest('hex').slice(0, 20);
await writeFile(new URL('orbit-precache.json', output), JSON.stringify({ version, assets, worker: workerPath, lite }));
