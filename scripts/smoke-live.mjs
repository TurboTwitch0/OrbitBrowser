// Post-deploy smoke test for the live Orbit Browser deployment.
// Checks that the home page, the Reader API and the hosted Turbo AI route
// respond with the expected status codes and JSON shapes.
// Run with: npm run test:live
// Optional base URL: node scripts/smoke-live.mjs https://example.vercel.app/
import assert from 'node:assert/strict';

const base = new URL(process.argv[2] || process.env.LIVE_URL || 'https://orbitcloudbrowser.vercel.app/');
const TIMEOUT_MS = 25000;
const SAME_ORIGIN = { Origin: base.origin, 'Sec-Fetch-Site': 'same-origin' };

async function request(path, init = {}) {
  const response = await fetch(new URL(path, base), {
    ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return { response, text: await response.text() };
}

function parseJSON(text) {
  try { return JSON.parse(text); } catch { throw new Error('Response is not valid JSON.'); }
}

let failures = 0;
async function check(name, run) {
  try {
    await run();
    console.log('PASS ' + name);
  } catch (error) {
    failures += 1;
    console.error('FAIL ' + name + ': ' + error.message);
  }
}

await check('home page serves the app shell', async () => {
  const { response, text } = await request('/');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') || '', /text\/html/i);
  assert.match(text, /id="orbit-root"/);
});

await check('POST /api/orbit-reader returns Reader text for example.com', async () => {
  const { response, text } = await request('/api/orbit-reader', {
    method: 'POST',
    headers: { ...SAME_ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://example.com/' }),
  });
  const body = parseJSON(text);
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.url, 'https://example.com/');
  assert.equal(typeof body.title, 'string');
  assert.ok(body.title.length > 0, 'Reader title is empty.');
  assert.ok(Array.isArray(body.paragraphs) && body.paragraphs.length > 0, 'Reader returned no paragraphs.');
  assert.ok(body.paragraphs.every(paragraph => typeof paragraph === 'string'), 'Reader paragraphs must be strings.');
  assert.equal(typeof body.truncated, 'boolean');
  assert.ok(body.blockedBy === null || typeof body.blockedBy === 'string');
  assert.equal(body.title, 'Example Domain');
});

await check('POST /api/orbit-reader rejects a cross-origin request', async () => {
  const { response, text } = await request('/api/orbit-reader', {
    method: 'POST',
    headers: { Origin: 'https://example.invalid', 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://example.com/' }),
  });
  const body = parseJSON(text);
  assert.equal(response.status, 403);
  assert.match(body.error, /Orbit/);
});

await check('GET /api/turbo-chat reports provider availability', async () => {
  const { response, text } = await request('/api/turbo-chat', { headers: SAME_ORIGIN });
  const body = parseJSON(text);
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.ok(Array.isArray(body.providers) && body.providers.length > 0, 'No providers listed.');
  const groq = body.providers.find(provider => provider.id === 'groq');
  assert.ok(groq, 'Groq provider is missing.');
  assert.equal(typeof groq.label, 'string');
  assert.equal(typeof groq.model, 'string');
  assert.equal(typeof groq.available, 'boolean');
  assert.ok(body.reason === null || typeof body.reason === 'string');
  if (!groq.available) assert.equal(typeof body.reason, 'string');

  // The hosted chat POST needs an operator access code. Without one, the route
  // must still answer with a safe JSON error instead of crashing.
  const chat = await request('/api/turbo-chat', {
    method: 'POST',
    headers: { ...SAME_ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider: 'groq', messages: [{ role: 'user', content: 'Hello' }] }),
  });
  const reply = parseJSON(chat.text);
  assert.equal(chat.response.status, groq.available ? 401 : 503, JSON.stringify(reply));
  assert.equal(typeof reply.error, 'string');
  console.log('     hosted AI available: ' + groq.available);
});

if (failures) {
  console.error(failures + ' live smoke check(s) failed for ' + base.origin);
  process.exitCode = 1;
} else {
  console.log('All live smoke checks passed for ' + base.origin);
}
