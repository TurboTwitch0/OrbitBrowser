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
    if (node.parentElement.closest('script,style,textarea,dialog,[hidden]') || !node.data.trim()) continue;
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
