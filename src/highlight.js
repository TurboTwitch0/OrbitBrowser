// Locate literal text, including in an editable note. Never interpolate a
// passage into HTML or a selector, or access an embedded website's document.
export function highlightText(root, quote) {
  if (!root || typeof quote !== 'string' || !quote.trim()) return false;
  const zone = root.closest('.orbit-remote') ? 'orbit-reader-hit' : 'orbit-note-hit';
  const names = [quote, ...quote.split(/ · |\n/).sort((a, b) => b.length - a.length)]
    .map(s => s.trim().toLowerCase()).filter(Boolean);
  const candidates = new Set(names);
  const editor = root.querySelector('textarea[aria-label="Note text"], textarea[data-page-field="journal-body"]');
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement.closest('script,style,textarea,dialog,[hidden],.orbit-page-links') || !node.data.trim()) continue;
    nodes.push(node);
  }
  for (const needle of candidates) {
    const position = editor?.value.toLowerCase().indexOf(needle);
    if (position >= 0) {
      editor.focus();
      editor.setSelectionRange(position, position + needle.length);
      editor.scrollIntoView({ block: 'nearest' });
      return true;
    }
    for (const node of nodes) {
      const index = node.data.toLowerCase().indexOf(needle);
      if (index === -1 || index + needle.length > node.length) continue;
      const range = new Range();
      range.setStart(node, index);
      range.setEnd(node, index + needle.length);
      if (globalThis.CSS?.highlights && globalThis.Highlight) {
        const mark = new Highlight(range);
        CSS.highlights.set(zone, mark);
        setTimeout(() => {
          if (CSS.highlights.get(zone) === mark) CSS.highlights.delete(zone);
        }, 8000);
      } else {
        const selection = getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      const bounds = root.getBoundingClientRect();
      const rect = range.getBoundingClientRect();
      if (root.scrollHeight > root.clientHeight) {
        root.scrollTop += rect.top - bounds.top - Math.max(8, (root.clientHeight - rect.height) / 2);
      } else node.parentElement.scrollIntoView({ block: 'center' });
      return true;
    }
  }
  return false;
}


// Find every literal match inside Reader paragraphs, highlight all of them with
// the CSS Custom Highlight API and center the active match in the reader.
export function findReaderText(root, query, startIndex = 0) {
  const zone = 'orbit-reader-find';
  if (globalThis.CSS?.highlights) CSS.highlights.delete(zone);
  const needle = typeof query === 'string' ? query.trim().toLowerCase() : '';
  if (!root || needle.length < 2 || !/[\p{L}\p{N}]/u.test(needle)) return { count: 0, index: -1 };
  const matches = [];
  for (const block of root.querySelectorAll('.orbit-remote-excerpt')) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && matches.length < 800; node = walker.nextNode()) {
      const text = node.data.toLowerCase();
      let from = 0;
      while (matches.length < 800) {
        const at = text.indexOf(needle, from);
        if (at < 0) break;
        const range = new Range();
        range.setStart(node, at);
        range.setEnd(node, at + needle.length);
        matches.push(range);
        from = at + Math.max(1, needle.length);
      }
    }
  }
  if (!matches.length) return { count: 0, index: -1 };
  if (globalThis.CSS?.highlights && globalThis.Highlight) {
    const mark = new Highlight();
    for (const range of matches) mark.add(range);
    CSS.highlights.set(zone, mark);
  }
  const index = ((startIndex % matches.length) + matches.length) % matches.length;
  const active = matches[index];
  const bounds = root.getBoundingClientRect();
  const rect = active.getBoundingClientRect();
  if (root.scrollHeight > root.clientHeight) {
    root.scrollTop += rect.top - bounds.top - Math.max(8, (root.clientHeight - rect.height) / 2);
  } else active.startContainer.parentElement?.scrollIntoView({ block: 'center' });
  return { count: matches.length, index };
}


// Reading progress percent for a scroll container. A document that fits on
// screen counts as fully read.
export function readingPercent(scrollTop, scrollHeight, clientHeight) {
  const max = scrollHeight - clientHeight;
  if (!Number.isFinite(max) || max <= 1) return 100;
  const top = Number.isFinite(scrollTop) ? scrollTop : 0;
  return Math.max(0, Math.min(100, Math.round(100 * top / max)));
}
