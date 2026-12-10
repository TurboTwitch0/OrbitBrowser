const ENDPOINT = '/api/turbo-chat';
const RESPONSE_LIMIT = 32000;

export async function getTurboProviders(signal) {
  const response = await fetch(ENDPOINT, { signal, cache: 'no-store', headers: { Accept: 'application/json' } });
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('Online AI is not connected on this site.');
  }
  const data = await response.json();
  return Array.isArray(data.providers) ? data.providers.filter(item =>
    typeof item?.id === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(item.id) &&
    typeof item.label === 'string' && item.label.length <= 48 && item.available === true
  ) : [];
}

class TurboCloudError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const errorByStatus = {
  400: 'The online provider couldn’t accept this message. Try a shorter prompt.',
  401: 'The access code was rejected. Enter the code for this OrbitBrowser deployment.',
  403: 'This deployment did not authorize the request.',
  429: 'The online provider has reached its limit. Try again later or start an offline chat.',
  503: 'The online provider is unavailable. Try again later or start an offline chat.'
};

export async function streamTurboCloud({ provider, agent, messages, code, onChunk, signal }) {
  const response = await fetch(ENDPOINT, {
    method: 'POST', signal, cache: 'no-store',
    headers: {
      'Content-Type': 'application/json', Accept: 'application/x-ndjson, text/event-stream',
      Authorization: `Bearer ${code}`
    },
    body: JSON.stringify({ provider, agent, messages })
  });
  if (!response.ok) throw new TurboCloudError(errorByStatus[response.status] ?? 'The online provider couldn’t reply. Please try again.', response.status);
  const contentType = response.headers.get('content-type') || '';
  if (!response.body || !/application\/(?:x-)?ndjson|text\/event-stream/i.test(contentType)) {
    throw new TurboCloudError('Online AI is not connected on this site.');
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  let reply = '';
  let finished = false;

  function consume(line) {
    const text = line.trim();
    if (!text || /^(?::|event:|id:|retry:)/.test(text)) return;
    const data = text.replace(/^data:\s*/, '');
    if (data === '[DONE]') {
      finished = true;
      return;
    }
    const record = JSON.parse(data);
    if (typeof record.error === 'string') throw new TurboCloudError(record.error.slice(0, 220));
    if (typeof record.delta === 'string') {
      reply += record.delta;
      if (reply.length > RESPONSE_LIMIT) throw new TurboCloudError('The online reply was too long.');
      onChunk?.(record.delta);
    }
    finished ||= record.done === true;
  }

  try {
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      if (buffer.length > RESPONSE_LIMIT) throw new TurboCloudError('The online provider sent an invalid reply.');
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        consume(line);
        if (finished) break;
      }
    }
    if (!finished && buffer) consume(buffer);
    if (!finished) throw new TurboCloudError('The online reply was interrupted.');
    if (!reply.trim()) throw new TurboCloudError('The online provider returned an empty reply.');
    return reply;
  } finally {
    await reader.cancel().catch(() => {});
  }
}
