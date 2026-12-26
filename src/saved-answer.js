import { copyAnswer } from './copy-answer.js';
import { pastExchanges } from './recall.js';
import { icon } from './icons.js';

// A saved exchange is a document, never a new prompt. Resolve the selected
// record again so a deletion or another window's edit cannot reopen stale text.
export function openSavedAnswer(app, choice, notify) {
  const find = () => pastExchanges().find(row => row.id === choice.exchangeId
    && row.question === choice.question && row.when === choice.when);
  const record = find();
  if (!record) {
    notify('That conversation has changed. Search again to see the latest answers.', 'error');
    return false;
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'orbit-saved-answer';
  dialog.setAttribute('aria-label', 'Saved answer');
  dialog.innerHTML = `<header><span>Saved answer</span>
    <button type="button" class="icon-button" aria-label="Close saved answer" autofocus>${icon('close')}</button></header>
    <article tabindex="0" aria-label="Saved conversation"><small></small><h2></h2><div data-saved-answer></div></article>
    <footer><span role="status"></span><button type="button" class="utility-button">${icon('copy', 15)} Copy answer</button></footer>`;
  const date = new Date(record.when);
  const saved = record.when > 0 && Number.isFinite(date.getTime()) ? ' · ' + date.toLocaleDateString() : '';
  dialog.querySelector('small').textContent = record.source + saved;
  dialog.querySelector('h2').textContent = record.fullQuestion;
  const body = dialog.querySelector('[data-saved-answer]');
  const offset = choice.quote ? record.answer.indexOf(choice.quote) : -1;
  if (offset < 0) body.textContent = record.answer;
  else {
    const mark = document.createElement('mark');
    mark.textContent = choice.quote;
    body.append(record.answer.slice(0, offset), mark, record.answer.slice(offset + choice.quote.length));
  }
  dialog.querySelector('header button').onclick = () => dialog.close();
  dialog.querySelector('footer button').onclick = () => copyAnswer(record.answer, message => {
    dialog.querySelector('[role=status]').textContent = message;
  });
  const listeners = new AbortController();
  window.addEventListener('storage', event => {
    if (event.key && !['orbit.agent-workspace.v1', 'orbit.turbo.conversations.v1'].includes(event.key)) return;
    if (find()?.answer !== record.answer) dialog.close();
  }, { signal: listeners.signal });
  dialog.onclose = () => { listeners.abort(); dialog.remove(); };
  app.append(dialog);
  dialog.showModal();
  const mark = body.querySelector('mark');
  if (mark) {
    const article = dialog.querySelector('article');
    const bottom = mark.getBoundingClientRect().bottom - article.getBoundingClientRect().top;
    if (bottom > article.clientHeight) article.scrollTop = bottom - article.clientHeight / 2;
  }
  return true;
}
