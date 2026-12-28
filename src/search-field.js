import { icon } from './icons.js';
import { clearBoardSearch } from './board-search.js';
import { copyAnswer } from './copy-answer.js';
import { refreshInstant, resetInstantWords } from './instant.js';
import { read } from './state.js';
import { clearSourceCache } from './web-request.js';
import { AGENT_MENU, agentById, agentChoice, clearOldSearches, deleteSearch, mentionAt, recentSearches, relatedTabs, suggestions, takeMention } from './intent.js';
import { clearSavedSearches, clearSearchFrequency, recordSearchHit, removeSavedSearch, saveSearch } from './search-engine.js';
import { meaningKey } from './semantic.js';
import './search-field.css';

const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

function snippet(choice) {
  const text = choice.description;
  const index = choice.quote ? text.indexOf(choice.quote) : -1;
  if (index < 0) return escape(text);
  return escape(text.slice(0, index)) + '<mark>' + escape(choice.quote) + '</mark>' + escape(text.slice(index + choice.quote.length));
}

export function agentControls() {
  return '<button type="button" class="orbit-mention" aria-label="Choose a TurboAgent" title="Choose a TurboAgent (@)" data-mention>@</button>';
}

export function searchBox({ hero, placeholder }) {
  const id = hero ? 'hero-search-input' : 'command-input';
  const hint = hero ? 'Search or go anywhere' : 'Search the web or enter a URL';
  return '<form autocomplete="off" class="orbit-input ' + (hero ? 'hero-search' : 'address') + '" id="' + (hero ? 'open-orbit-dashboard' : 'command') + '">' +
    icon('search', hero ? 19 : 16) +
    '<span data-agent-pill hidden></span>' +
    '<input id="' + id + '" type="text" role="combobox" aria-label="' + hint + '" placeholder="' + escape(placeholder || hint) +
    '" aria-autocomplete="list" aria-expanded="false" maxlength="2048" enterkeyhint="go" autocapitalize="off" autocomplete="off" spellcheck="false">' +
    (hero ? '<button type="submit" class="hero-go" aria-label="Go">' + icon('right', 17) + '</button>' : '<kbd>Ctrl K</kbd>') +
    '</form>';
}

// Both the DOM workspace and React dashboard use this controller. Mount the list outside
// scrolling panes so the hero clip, split view and mobile keyboard never cut it off.
export function bindSearchField(form, {
  spaces, choose, engine, related, onValue, onAgent, available = () => true, notify = () => {},
} = {}) {
  const input = form.querySelector('input, textarea');
  const mention = form.querySelector('[data-mention]');
  const pill = form.querySelector('[data-agent-pill]');
  const popup = document.createElement('div');
  popup.id = input.id + '-suggestions';
  popup.className = 'orbit-suggestions';
  popup.setAttribute('role', 'listbox');
  popup.setAttribute('aria-label', 'Suggestions');
  popup.hidden = true;
  document.body.append(popup);
  input.setAttribute('aria-controls', popup.id);
  input.setAttribute('aria-haspopup', 'listbox');
  mention?.setAttribute('aria-haspopup', 'listbox');
  mention?.setAttribute('aria-controls', popup.id);
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let rows = [];
  let index = 0;
  let selected;
  let token;
  let picking = false;
  let repositionFrame = 0;
  let ignoreFocus = false;
  let lookup;
  let timer;

  function cancelLookup() {
    clearTimeout(timer);
    lookup?.abort();
    lookup = null;
  }

  function refresh(request) {
    if (!request) return;
    const semantic = request.kind === 'meaning';
    if (semantic ? (!related || read(meaningKey, false) !== true) : read('orbit.agent-workspace.v1', {})?.browse === 'off') return;
    const query = input.value;
    const job = new AbortController();
    lookup = job;
    if (semantic) {
      const status = popup.querySelector('.orbit-field-error');
      status.setAttribute('role', 'status');
      status.textContent = 'Looking for related passages on this device…';
    }
    timer = setTimeout(async () => {
      try {
        if (semantic) {
          const items = await relatedTabs(request, spaces(), related, job.signal);
          if (lookup !== job || popup.hidden || query !== input.value) return;
          const submit = job.submit;
          render(0, false, items);
          if (submit && items.length) pick(items[0]);
          return;
        }
        await refreshInstant(request, job.signal);
        if (lookup === job && !popup.hidden && !index && !popup.scrollTop && query === input.value) render(0, false);
      } catch {
        if (semantic && lookup === job && !popup.hidden && query === input.value) render(0, false);
      }
    }, request.kind === 'rates' ? 60 : semantic ? 420 : 320);
  }

  function position() {
    repositionFrame = 0;
    if (popup.hidden) return;
    const bounds = form.getBoundingClientRect();
    const viewport = window.visualViewport;
    const width = viewport?.width || innerWidth;
    const height = viewport?.height || innerHeight;
    const top = viewport?.offsetTop || 0;
    const left = viewport?.offsetLeft || 0;
    const box = Math.min(picking ? 336 : Math.max(bounds.width, 320), width - 22);
    const below = top + height - bounds.bottom - 18;
    const above = bounds.top - top - 18;
    const upwards = above > below && below < 280;
    popup.style.width = box + 'px';
    popup.style.maxHeight = Math.max(75, Math.min(picking ? 336 : 370, upwards ? above : below)) + 'px';
    popup.style.left = Math.max(left + 11, Math.min(bounds.left, left + width - box - 11)) + 'px';
    popup.style.top = (upwards ? bounds.top - popup.offsetHeight - 7 : bounds.bottom + 7) + 'px';
    popup.dataset.above = String(upwards);
  }

  function schedulePosition(event) {
    if (popup.hidden || repositionFrame || (event?.target instanceof Node && popup.contains(event.target))) return;
    repositionFrame = requestAnimationFrame(position);
  }

  function close() {
    cancelLookup();
    clearBoardSearch();
    popup.hidden = true;
    picking = false;
    token = null;
    rows = [];
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    mention?.setAttribute('aria-expanded', 'false');
  }

  function focus() {
    ignoreFocus = true;
    input.focus({ preventScroll: true });
    ignoreFocus = false;
  }

  function setText(value) {
    input.value = value;
    onValue?.(value);
  }

  function selectAgent(agent, emit = true) {
    selected = agent;
    pill.hidden = !agent;
    pill.innerHTML = agent ? '<button type="button" class="orbit-agent-pill" aria-label="Remove @' +
      escape(agent.name) + '">' + icon(agent.icon, 14) + '<span>@' + escape(agent.name) + '</span>' + icon('close', 12) + '</button>' : '';
    if (emit) onAgent?.(agent?.id);
    close();
  }

  function highlight(next, scroll = false) {
    if (!rows.length) return;
    index = (next + rows.length) % rows.length;
    const options = popup.querySelectorAll('[role="option"]');
    options.forEach((option, position) => option.setAttribute('aria-selected', String(position === index)));
    const choice = options[index];
    input.setAttribute('aria-activedescendant', choice.id);
    if (scroll) choice.scrollIntoView({ block: 'nearest' });
  }

  function render(start = 0, allowRefresh = true, relatedItems) {
    cancelLookup();
    if (input.disabled || input.readOnly || !available()) return close();
    if ((!spaces || selected) && !picking) return close();
    const matches = picking ? AGENT_MENU.filter(item => item.name.toLowerCase().startsWith(token?.filter || '')) : [];
    const { groups, error, request } = picking
      ? { groups: [{ title: 'TurboAgents', items: matches.map(agentChoice) }], error: matches.length ? '' : 'No matching agent. Press Esc to keep typing.' }
      : relatedItems?.length ? { groups: [{ title: 'Related passages · On device', items: relatedItems }] }
      : suggestions(input.value, spaces(), recentSearches(), selected, engine);
    rows = [];
    popup.dataset.picker = String(picking);
    popup.innerHTML = groups.map(group => {
      const history = group.title === 'Recent searches';
      const savedGroup = group.title === 'Saved searches' || group.title === 'Saved filters';
      const header = group.title === 'Instant answer' ? '' : '<div class="orbit-suggest-header"><span>' + escape(group.title) + '</span>' +
        (history ? '<span class="orbit-history-actions"><button type="button" data-clear-recent>Clear all</button><button type="button" data-clear-old>Clear older</button></span>' :
          savedGroup && group.items.length ? '<button type="button" data-clear-saved>Clear saved</button>' : '') + '</div>';
      const entries = group.items.map((choice, groupIndex) => {
        const i = rows.push(choice) - 1;
        const id = popup.id + '-' + i;
        const instant = choice.type === 'instant';
        const action = group.title === 'Search & AI' && groupIndex > 0;
        const savedRow = savedGroup && choice.type === 'saved';
        const kind = instant ? ' data-instant="' + choice.answer.kind + '"' : choice.type === 'board' ? ' data-board' : '';
        return '<div class="orbit-choice-row"' + kind + '><button type="button" class="orbit-choice" id="' + id + '" role="option" tabindex="-1" data-choice="' + i + '">' +
          '<span class="orbit-choice-icon">' + icon(choice.icon, 16) + '</span><span class="orbit-choice-copy"><strong>' + escape(action ? choice.subtitle : choice.title) + '</strong>' +
          (choice.description ? '<span>' + snippet(choice) + '</span>' : '') +
          (choice.answer?.attribution ? '<small>' + escape(choice.answer.attribution) + '</small>' : '') + '</span>' +
          (!instant && !action && choice.subtitle ? '<small>' + escape(choice.subtitle) + '</small>' : '') + '</button>' +
          (instant ? '<button type="button" class="orbit-copy-instant" data-copy-answer="' + i + '" aria-label="Copy instant answer" title="Copy ' + escape(choice.subtitle.toLowerCase()) + '">' + icon('copy', 15) + '</button>' : '') +
          (history ? '<button type="button" class="orbit-forget" data-forget="' + i + '" aria-label="Delete recent search ' + escape(choice.title) + '">' + icon('close', 15) + '</button>' : '') +
          (savedRow ? '<button type="button" class="orbit-forget" data-forget-saved="' + i + '" aria-label="Delete saved search ' + escape(choice.title) + '">' + icon('close', 15) + '</button>' : '') + '</div>';
      }).join('');
      return '<div role="group" aria-label="' + escape(group.title) + '">' + header + entries + '</div>';
    }).join('') + (error ? '<p class="orbit-field-error" role="alert">' + escape(error) + '</p>' : '');
    popup.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    input.removeAttribute('aria-activedescendant');
    mention?.setAttribute('aria-expanded', String(picking));
    popup.scrollTop = 0;
    position();
    highlight(Math.min(start, rows.length - 1), start > 0);
    if (allowRefresh) refresh(request);
  }

  function pick(choice) {
    if (!choice) return;
    if (choice.type === 'agent') {
      if (token) setText((input.value.slice(0, token.start) + input.value.slice(token.end)).trimStart());
      selectAgent(choice.agent);
      focus();
      input.setSelectionRange(input.value.length, input.value.length);
      return;
    }
    if (selected && !input.value.trim()) { focus(); return; }
    if (choice.type === 'save-search') {
      const result = saveSearch(choice.query, choice.workflow || 'auto');
      if (result.ok) {
        notify(result.existed ? 'That search is already saved.' : 'Saved search on this device.');
        setText(choice.query);
        focus();
        render(0, false);
        input.setSelectionRange(input.value.length, input.value.length);
      } else {
        notify(result.error, 'error');
        focus();
      }
      return;
    }
    // Applying a saved filter must return to local results, including when
    // the item has since been removed. Never submit the filter as a prompt.
    if (choice.type === 'complete' || (choice.type === 'saved' && choice.filter) ||
        (choice.type === 'correction' && choice.workflow === 'tabs')) {
      setText(choice.title);
      focus();
      render();
      input.setSelectionRange(input.value.length, input.value.length);
      return;
    }
    if (choose?.(choice, input.value.trim()) === false) return;
    if (choice.tabId || choice.type === 'reading' || choice.type === 'highlight') recordSearchHit(choice);
    setText('');
    selectAgent(undefined);
    input.blur();
  }

  function submit() {
    if (spaces && !input.value.trim() && popup.hidden) { focus(); render(); return; }
    if (selected && !picking) return pick({ type: 'ask', workflow: selected.id });
    if (popup.hidden) render();
    if (lookup && !rows.length) lookup.submit = true;
    pick(rows[index]);
  }

  function changed() {
    if (!available() || input.readOnly) return close();
    const complete = takeMention(input.value);
    if (complete && (/\s$/.test(input.value) || complete.text)) {
      setText(complete.text);
      selectAgent(complete.agent);
      return;
    }
    token = mentionAt(input.value, input.selectionStart);
    picking = Boolean(token);
    render();
  }

  input.addEventListener('input', event => { if (!event.isComposing) changed(); }, options);
  input.addEventListener('compositionend', changed, options);
  if (spaces) form.addEventListener('click', event => {
    if (!event.target.closest('button, input')) input.focus({ preventScroll: true });
  }, options);
  input.addEventListener('focus', () => {
    if (!ignoreFocus && spaces) render();
  }, options);
  input.addEventListener('click', () => {
    if (popup.hidden && spaces && !selected) render();
  }, options);
  input.addEventListener('keydown', event => {
    if (event.isComposing || event.defaultPrevented || !available()) return;
    if (event.key === 'Backspace' && !input.value && selected) {
      event.preventDefault();
      selectAgent(undefined);
      return;
    }
    if (event.key === 'Escape' && !popup.hidden) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key === 'Tab' && !event.shiftKey && !popup.hidden) {
      // Clear all, delete and copy live in the popup, so Tab must reach them first.
      const control = popup.querySelector('button:not([tabindex="-1"]):not([disabled])');
      if (control) {
        event.preventDefault();
        control.focus();
        return;
      }
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      if (popup.hidden && !spaces) return;
      event.preventDefault();
      if (popup.hidden) render();
      else highlight(index + (event.key === 'ArrowUp' ? -1 : 1), true);
    } else if (event.key === 'Enter' && !event.shiftKey && (spaces || picking)) {
      event.preventDefault();
      event.stopPropagation();
      submit();
    } else if (event.key === 'Delete' && event.shiftKey && rows[index]?.type === 'recent') {
      event.preventDefault();
      forget(rows[index].title);
    }
  }, options);
  if (spaces) form.addEventListener('submit', event => { event.preventDefault(); submit(); }, options);
  mention?.addEventListener('click', () => {
    if (!available()) return;
    focus();
    if (picking) return close();
    token = mentionAt(input.value, input.selectionStart);
    picking = true;
    render();
  }, options);
  pill.addEventListener('click', () => { selectAgent(undefined); focus(); }, options);

  function forget(value) {
    if (!value) {
      clearSourceCache();
      resetInstantWords();
      if (!clearSearchFrequency()) notify('Unable to clear search ranking history in this browser.', 'error');
    }
    if (!deleteSearch(value)) notify('Unable to update recent searches in this browser.', 'error');
    focus();
    render(value ? index : 0);
  }
  function forgetOld() {
    if (!clearOldSearches()) notify('Unable to update recent searches in this browser.', 'error');
    focus();
    render(0);
  }
  function forgetSaved(value) {
    const ok = value ? removeSavedSearch(value) : clearSavedSearches();
    if (!ok) notify('Unable to update saved searches in this browser.', 'error');
    focus();
    render(value ? Math.min(index, rows.length - 1) : 0, false);
  }
  popup.addEventListener('mousedown', event => event.preventDefault(), options);
  popup.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      focus();
      return;
    }
    if (event.key !== 'Tab') return;
    const controls = [...popup.querySelectorAll('button:not([tabindex="-1"]):not([disabled])')];
    if (!controls.length) return;
    event.preventDefault();
    const next = controls.indexOf(document.activeElement) + (event.shiftKey ? -1 : 1);
    if (next >= 0 && next < controls.length) controls[next].focus();
    else {
      close();
      focus();
    }
  }, options);
  popup.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-copy-answer')) void copyAnswer(rows[Number(button.dataset.copyAnswer)].copy, notify);
    else if (button.hasAttribute('data-clear-recent')) forget();
    else if (button.hasAttribute('data-clear-old')) forgetOld();
    else if (button.hasAttribute('data-clear-saved')) forgetSaved();
    else if (button.hasAttribute('data-forget')) forget(rows[Number(button.dataset.forget)]?.title);
    else if (button.hasAttribute('data-forget-saved')) forgetSaved(rows[Number(button.dataset.forgetSaved)]?.title);
    else pick(rows[Number(button.dataset.choice)]);
  }, options);
  const dismiss = event => {
    if (!popup.hidden && !form.contains(event.target) && !popup.contains(event.target)) close();
  };
  document.addEventListener('pointerdown', dismiss, options);
  document.addEventListener('focusin', dismiss, options);
  window.addEventListener('blur', close, options);
  let refreshFrame = 0;
  window.addEventListener('storage', event => {
    if (popup.hidden || picking || refreshFrame || !spaces) return;
    if (event.key && !/^orbit\.(?:boards|recent-searches|saved-searches|search-frequency|recent-tabs|agent-workspace|turbo\.conversations|answer-notes|links|reader-highlights|saved-readings)\b/.test(event.key)) return;
    refreshFrame = requestAnimationFrame(() => {
      refreshFrame = 0;
      if (!popup.hidden && !picking) render(index, false);
    });
  }, options);
  window.addEventListener('resize', schedulePosition, options);
  window.addEventListener('scroll', schedulePosition, { ...options, capture: true, passive: true });
  window.visualViewport?.addEventListener('resize', schedulePosition, options);
  window.visualViewport?.addEventListener('scroll', schedulePosition, options);
  const observer = new ResizeObserver(schedulePosition);
  observer.observe(form);
  return {
    get agent() { return selected?.id; },
    setAgent(id) { selectAgent(agentById(id), false); },
    focus() { focus(); input.select(); render(); },
    showFilter(query) {
      selectAgent(undefined);
      setText(query);
      focus();
      input.setSelectionRange(query.length, query.length);
      render();
    },
    close,
    dispose() {
      cancelLookup();
      clearBoardSearch();
      observer.disconnect();
      cancelAnimationFrame(repositionFrame);
      cancelAnimationFrame(refreshFrame);
      listeners.abort();
      popup.remove();
    },
  };
}
