// Small shared transport for inline answers and remote pages.
export const sourceCache = new Map();

export async function request(path, body, signal, timeout) {
  const deadline = AbortSignal.timeout(timeout);
  const response = await fetch(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline, redirect: 'error',
    credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const message = typeof error?.error === 'string' ? error.error : 'Orbit could not reach this site.';
    throw Object.assign(new Error(message), {
      status: response.status, reason: typeof error?.reason === 'string' ? error.reason : undefined,
    });
  }
  return response;
}

export async function getInstantData(body, signal) {
  const response = await request('/api/orbit-instant', body, signal, 4000);
  return response.json();
}

export const articleCache = new Map();

export function clearSourceCache() {
  sourceCache.clear();
  articleCache.clear();
}
