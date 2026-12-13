import { isIP } from 'node:net';

export function sendJSON(response, status, data) {
  if (response.destroyed || response.writableEnded) return;
  response.statusCode = status;
  response.setHeader('Content-Type', 'application/json; charset=utf-8');
  response.end(JSON.stringify(data));
}

async function parseBody(request) {
  const limit = 8192;
  if (Number(request.headers['content-length']) > limit) throw new Error('Too large');
  let body = request.body;
  if (body == null) {
    const buffers = [];
    let size = 0;
    for await (const data of request) {
      size += data.length;
      if (size > limit) throw new Error('Too large');
      buffers.push(data);
    }
    body = Buffer.concat(buffers);
  }
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') body = JSON.parse(body);
  if (!body || typeof body !== 'object' || Array.isArray(body) || Buffer.byteLength(JSON.stringify(body)) > limit) throw new Error('Invalid request');
  return body;
}

function caller(request) {
  // Only trust the forwarding header set by the Vercel edge on Vercel itself.
  const forwarded = process.env.VERCEL === '1' && request.headers['x-vercel-forwarded-for'];
  return (typeof forwarded === 'string' && isIP(forwarded) && forwarded) || request.socket?.remoteAddress || 'local';
}

// Keep a bounded, per-instance window. Neither URLs nor queries are used as keys.
export function publicPost(handler, { timeout = 9500, limit = 45 } = {}) {
  const clients = new Map();
  let active = 0;
  return async function orbitPost(request, response) {
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.method !== 'POST') {
      response.setHeader('Allow', 'POST');
      return sendJSON(response, 405, { error: 'Use POST.' });
    }
    const site = request.headers['sec-fetch-site'];
    const host = request.headers.host;
    const origin = request.headers.origin;
    const protocol = request.socket?.encrypted || process.env.VERCEL === '1' ? 'https' : 'http';
    if (site && site !== 'same-origin' || origin && origin !== protocol + '://' + host) {
      return sendJSON(response, 403, { error: 'Open this request in Orbit.' });
    }
    if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] || '')) {
      return sendJSON(response, 415, { error: 'Expected a JSON request.' });
    }
    const now = Date.now();
    for (const [key, record] of clients) {
      if (record.reset > now) break;
      clients.delete(key);
    }
    const key = caller(request);
    const record = clients.get(key) || { count: 0, reset: now + 60_000 };
    if (active >= 6 || record.count >= limit || !record.count && clients.size >= 2048) {
      response.setHeader('Retry-After', String(record.count >= limit ? Math.ceil((record.reset - now) / 1000) : 5));
      return sendJSON(response, 429, { error: 'Orbit is busy. Try again in a moment.' });
    }
    record.count++;
    clients.set(key, record);
    active++;
    const controller = new AbortController();
    const disconnect = () => controller.abort();
    response.once('close', disconnect);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]);
    const aborted = () => {
      if (controller.signal.aborted) return;
      if (response.headersSent) response.end();
      else sendJSON(response, 504, { error: 'This request took too long. Try again.' });
    };
    signal.addEventListener('abort', aborted, { once: true });
    try {
      const body = await parseBody(request).catch(() => null);
      if (!body) return sendJSON(response, 400, { error: 'Check the request and try again.' });
      signal.throwIfAborted();
      await handler(body, response, { signal, ownHost: host?.toLowerCase().split(':')[0] });
    } catch {
      if (response.destroyed || response.writableEnded) return;
      if (response.headersSent) response.end();
      else sendJSON(response, 502, { error: 'Orbit could not connect to this site.' });
    } finally {
      response.off('close', disconnect);
      signal.removeEventListener('abort', aborted);
      active--;
    }
  };
}
