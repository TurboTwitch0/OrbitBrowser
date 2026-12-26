import { hasCredentialLink } from './private-input.js';

export function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

export function save(key, value) {
  try {
    // Native Storage returns undefined. Orbit's guard returns false when a
    // preference prevents the write, which is distinct from quota exhaustion.
    return localStorage.setItem(key, JSON.stringify(value)) !== false;
  } catch {
    // Storage can be full, disabled or over quota. The shell listens and shows
    // one plain warning instead of pretending the write worked.
    try { globalThis.dispatchEvent?.(new CustomEvent('orbit:storage-failed', { detail: { key } })); } catch { /* no DOM */ }
    return false;
  }
}

export function objectFromStorage(key) {
  const value = read(key, {});
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

const specialHosts = new Set([
  'localhost', 'local', 'localdomain', 'internal', 'intranet', 'corp', 'lan', 'home',
  'arpa', 'alt', 'onion', 'invalid', 'test', 'example',
]);

export function parseWebAddress(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\p{Cc}\p{Cf}\\]/u.test(value)) return null;
  const address = value.trim().replace(/^\/\//, 'https://');
  if (!address || /\s/.test(address) || hasCredentialLink(address)) return null;
  const scheme = /^https?:\/\//i.test(address);
  if (!scheme && !/^(?:localhost|(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]{1,63}\.?|\[[a-f0-9:]+\])(?=[:/?#]|$)/iu.test(address)) return null;
  if (!/^[^/?#@]+(?:[/?#]|$)/.test(address.replace(/^https?:\/\//i, ''))) return null;
  try {
    const url = new URL(scheme ? address : 'https://' + address);
    url.hostname = url.hostname.replace(/\.$/, '');
    return url.hostname && !url.username && !url.password && url.href.length <= 2048 ? url : null;
  } catch {
    return null;
  }
}

// The UI and reader share this grammar. The reader also checks all DNS answers at connect time.
export function publicAddress(value) {
  const url = parseWebAddress(value);
  if (!url || url.protocol !== 'https:' || url.port || url.hostname.length > 253) return null;
  const labels = url.hostname.split('.');
  const tld = labels.at(-1);
  if (labels.length < 2 || specialHosts.has(tld) || !/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(tld)) return null;
  return labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? url : null;
}

export function addressIntent(input) {
  const text = input.trim().replace(/^(?:open|visit|go to)\s+/i, '');
  const url = publicAddress(text);
  const looksLikeUrl = /^(?:[a-z][\w+.-]*:\/\/|https?:|data:|javascript:|vbscript:|file:|about:|blob:|mailto:|www\.|\/\/|localhost(?:[:/?#]|$)|\[[a-f0-9:]+\]|[^\s/?#]+\.[^\s/?#]+(?:[/?#]|$))/i.test(text);
  return { url, invalid: !url && looksLikeUrl };
}
