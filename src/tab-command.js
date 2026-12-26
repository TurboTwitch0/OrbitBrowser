// Recognize explicit tab commands only. The command is a request for a
// preview. A state change always requires an action inside the manager.
const trimLabel = input => (input || '').replace(/^["“']|["”']$/g, '').trim();
const cleanTopic = input => (input || '').replace(/^(?:(?:all|my|the|these|open|browser|source|current|other|inactive|background) )+/i, '').trim();

export function parseTabCommand(input, { inManager = true } = {}) {
  if (typeof input !== 'string') return null;
  const text = input.trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '').replace(/^(?:please|(?:can|could|would) you) /i, '');
  if (text.length < 3 || text.length > 200) return null;
  if (/^(?:(?:show|open) (?:the )?tab manager|tab manager|manage (?:my |open |source )*tabs)$/i.test(text)) return { action: 'manager', text };
  if (/^(?:(?:show|open|list) (?:my )?)?(?:saved )?(?:tab|browsing) sessions$/i.test(text)) return { action: 'sessions', text };
  if (/^(?:(?:show|list|restore|open|reopen) (?:my |the |last )*)?(?:recently )?closed (?:source )?tabs?$/i.test(text)) return { action: 'closed', text };
  if (/^(?:(?:show|find|list|check|any|got) (?:my |all |for |the )*)?duplicate (?:source )?tabs?$/i.test(text)
    || inManager && /^(?:(?:show|list|find) )?duplicates$/i.test(text)) return { action: 'duplicates', text };
  if (/^(?:close|clear|remove|delete) (?:all |my |the )*duplicate (?:source )?tabs?$/i.test(text)
    || inManager && /^(?:close|remove) duplicates$/i.test(text)) return { action: 'close-duplicates', destructive: true, text };
  if (/^close (?:all (?:my |the |open |source |browser )*tabs|every (?:source )?tab)$/i.test(text)) return { action: 'close-all', destructive: true, text };
  if (/^(?:clean ?up|tidy) (?:all |my |open |source )*tabs$/i.test(text)
    || inManager && /^(?:cleanup|clean up|suggest cleanup)$/i.test(text)) return { action: 'cleanup', text };
  if (/^(?:take|save|create) (?:a |the )?(?:tab |browser )?snapshot(?: of (?:my |open )?tabs)?$/i.test(text)) return { action: 'snapshot', text };

  const save = /^(?:save|create|make) (?:a |my |this |current |new )*(?:tab |browsing )?session(?: (?:called |named |as )?(.+))?$/i.exec(text)
    || /^(?:save|keep) (?:my |these |all |open )*tabs as (?:a session (?:called |named )?)?(.+)$/i.exec(text);
  if (save) return { action: 'session', name: trimLabel(save[1]).slice(0, 80), text };

  const restore = /^(?:restore|reopen|recover|bring back|open) (?:my |the )?(.+?)$/i.exec(text);
  if (restore && /\bsession\b/i.test(restore[1])) {
    const day = /^(yesterday|today|last|previous|latest|recent)(?:'s|’s)? /i.exec(restore[1]);
    const label = restore[1].slice(day?.[0].length || 0);
    const match = /^(?:(.+?) )?(?:tab |browsing )?session$/i.exec(label)
      || /^(?:tab |browsing )?session (?:named |called |for |on |about )?(.+)$/i.exec(label);
    if (!match) return null;
    const topic = trimLabel(match[1]).replace(/^(?:tab|browsing)$/i, '');
    return { action: 'restore-session', day: day?.[1].toLowerCase() || '', topic, text };
  }

  const find = /^(?:find|show|list|which|get) (?:my |open |source )*(tabs?|websites?|sites?|pages?) (?:related to|about|on|for) (.+)$/i.exec(text);
  if (find && (inManager || /^tabs?$/i.test(find[1]))) return { action: 'find', topic: find[2], text };

  const move = /^move (.+) (?:to|into) (?:the )?(home|study|workshop)(?: space)?$/i.exec(text);
  const group = /^(organi[sz]e|group|suspend) (.+?)$/i.exec(text);
  if (move || group) {
    const action = move ? 'move-space' : /^suspend$/i.test(group[1]) ? 'suspend' : 'organize';
    const subject = move ? move[1] : group[2];
    const match = /^(?:(.+?) )?tabs?(?: (?:about|on|for|related to|in) (.+))?$/i.exec(subject);
    if (!match) return null;
    const before = cleanTopic((match[1] || '') + ' ');
    if (before && match[2]) return null;
    const topic = trimLabel(match[2] || before);
    return { action, topic, ...(move ? { spaceId: move[2].toLowerCase() } : {}), text };
  }
  return null;
}
