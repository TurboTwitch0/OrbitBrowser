// Keep the exact last read or written JSON. A storage event can arrive after
// blur or pagehide, so also check for a newer value immediately before a write.
export function chatStorage(key, normalize) {
  let previous;
  function changes() {
    let raw;
    try { raw = localStorage.getItem(key); }
    catch { return null; }
    if (previous === raw) return null;
    previous = raw;
    let value = null;
    try { value = JSON.parse(raw); }
    catch { /* Use the same defaults as an empty record. */ }
    return normalize(value);
  }
  function write(value) {
    try {
      const raw = JSON.stringify(value);
      if (raw !== previous && localStorage.setItem(key, raw) === false) return false;
      previous = raw;
      return true;
    } catch {
      return false;
    }
  }
  return { initial: changes() ?? normalize(null), changes, write };
}

export function chatVersions(items) {
  return new Map(items.map(item => [item.id, item.updated]));
}

// Dashboard turns have immutable ids. Standalone threads also have an update
// time. Retain drafts and session-only turns that were never on disk.
export function reconcileChats(local, versions, fresh) {
  const incoming = new Map(fresh.map(item => [item.id, item]));
  const result = [];
  for (const item of local) {
    const next = incoming.get(item.id);
    incoming.delete(item.id);
    if (!next && versions.has(item.id)) continue;
    result.push(next && next.updated !== versions.get(item.id) && next.updated >= item.updated ? next : item);
  }
  for (const next of incoming.values()) {
    if (!versions.has(next.id)) result.push(next);
  }
  return result.length === local.length && result.every((entry, i) => entry === local[i]) ? local : result;
}
