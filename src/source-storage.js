// Source tabs and named sessions live in separate records. Read each once
// and check its revision before saving so an idle window cannot replace new
// tabs, edits, or a backup restored in a different window.
export function sourceRecord(key, normalize) {
  let raw;
  let unavailable = false;
  function read() {
    try { return localStorage.getItem(key); }
    catch { unavailable = true; }
  }
  function load() {
    const value = read();
    try {
      const data = normalize(JSON.parse(value));
      raw = value;
      return data;
    } catch {
      unavailable = true;
      return normalize(null);
    }
  }
  function state() {
    const latest = read();
    if (unavailable) return 'unavailable';
    return latest === raw ? 'current' : 'stale';
  }
  function write(next) {
    const status = state();
    if (status !== 'current') return { error: status };
    const previous = raw;
    if (previous === next) return { ok: true };
    try {
      const result = next === null ? localStorage.removeItem(key) : localStorage.setItem(key, next);
      if (result === false) return { error: 'disabled' };
    } catch (error) {
      return { error: error?.name === 'QuotaExceededError' ? 'quota' : 'unavailable' };
    }
    raw = next;
    return { ok: true, rollback: () => write(previous) };
  }
  return { load, state, save: value => write(JSON.stringify(value)) };
}

export function sourceWarning(code) {
  if (code === 'disabled') return 'Saving source history is disabled. Check privacy settings before trying again.';
  if (code === 'quota') return 'Browser storage is full. Back up your work and free some space before trying again.';
  if (code === 'stale') return 'Source tabs or sessions changed in another window. Reload Orbit to use the latest version.';
  return 'Orbit cannot read or write source history. Check browser storage and export a backup.';
}
