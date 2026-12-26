import { execFileSync } from 'node:child_process';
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
assets.push('/orbit.svg', '/orbit.webmanifest', '/icon-180.png', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png');
const workerPath = `/assets/${worker.name}`;
const digest = data => createHash('sha256').update(data).digest('hex');
const paths = ['/index.html', ...assets, workerPath, ...lite];
const integrity = Object.fromEntries(await Promise.all(paths.map(async path => [
  path, digest(await readFile(new URL(path.slice(1), output))),
])));
const version = digest(JSON.stringify(integrity)).slice(0, 20);
const runtimeVersion = digest(JSON.stringify(lite.map(path => [path, integrity[path]]))).slice(0, 20);
const manifest = JSON.stringify({ version, assets, worker: workerPath, lite, runtimeVersion, integrity });
await writeFile(new URL('orbit-precache.json', output), manifest);

// Vercel Git deployments supply the source commit. A local checkout may
// contain edits, so also expose that state rather than claiming a clean build.
let commit = process.env.VERCEL_GIT_COMMIT_SHA;
let dirty = false;
if (!/^[0-9a-f]{40}$/i.test(commit || '')) {
  commit = null;
  const git = args => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    const revision = git(['rev-parse', '--verify', 'HEAD']);
    dirty = Boolean(git(['status', '--porcelain', '--untracked-files=normal']));
    if (/^[0-9a-f]{40}$/i.test(revision)) commit = revision;
  } catch { /* A source archive may have no Git metadata. */ }
}
const entry = (await readFile(index, 'utf8')).match(/<script[^>]+src="(\/assets\/[^"]+\.js)"/)?.[1];
if (!entry || !integrity[entry]) throw new Error('Missing production entry file.');
const provenance = { commit, dirty, version, entry, manifestSha256: digest(manifest),
  serviceWorkerSha256: digest(await readFile(new URL('orbit-ai-sw.js', output))) };
await writeFile(new URL('orbit-version.json', output), JSON.stringify(provenance) + '\n');
