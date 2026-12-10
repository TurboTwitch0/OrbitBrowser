export function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

export function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function objectFromStorage(key) {
  const value = read(key, {});
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function parseWebAddress(value) {
  const address = value.trim();
  if (!address || /\s/.test(address)) return null;
  const scheme = /^https?:\/\//i.test(address);
  const bareHost = /^(?:localhost|(?:[\w-]+\.)+[\p{L}\p{N}-]{2,}|(?:\d{1,3}\.){3}\d{1,3}|\[[a-f0-9:]+\])(?=[:/?#]|$)/iu;
  if (!scheme && !bareHost.test(address)) return null;
  try {
    const url = new URL(scheme ? address : `https://${address}`);
    return url.hostname && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}
