import { DATA_GROUPS, escapePrivacy as escape, formatBytes, planRestore } from './privacy.js';
import { icon } from './icons.js';

const count = n => n + (n === 1 ? ' record' : ' records');

function row(item) {
  const adding = item.change === 'add';
  return `<label class="pc-restore-row">
    <input type="checkbox" data-restore-item="${escape(item.key)}" data-change="${item.change}" checked>
    <span>${escape(item.label)}</span>
    <small>${formatBytes(item.bytes)}</small>
    <strong class="${adding ? 'pc-add' : 'pc-replace'}">${adding ? 'Add' : 'Replace'}</strong>
  </label>`;
}

// Review stays inside Privacy Center. Show local labels and sizes only.
// Do not render the contents of a note, chat or another untrusted record.
export function backupPreview(checked, prior) {
  const date = new Date(typeof checked.backup.createdAt === 'string' ? checked.backup.createdAt : '');
  const when = Number.isFinite(date.getTime()) ? date.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) + ' · ' : '';
  const groups = [...DATA_GROUPS, { id: 'other', label: 'Other Orbit data' }];
  const fields = groups.map(group => {
    const items = checked.items.filter(item => item.group === group.id && item.change !== 'same');
    if (!items.length) return '';
    return `<fieldset><legend>${escape(group.label)}</legend>${items.map(row).join('')}</fieldset>`;
  }).join('');
  const same = checked.items.filter(item => item.change === 'same');
  const missing = checked.changed > checked.replaced;
  return `<div class="pc-shell pc-review">
    <header class="pc-head">
      <div>
        <p class="pc-eyebrow">Device backup</p>
        <h2 id="privacy-title">${checked.changed ? 'Choose what to restore' : 'Already up to date'}</h2>
        <p class="pc-lead">${escape(when)}<span>${count(checked.count)} · ${escape(checked.text)}</span></p>
      </div>
      <button type="button" class="pc-icon-button" data-privacy-close aria-label="Close Privacy Center">×</button>
    </header>
    <div class="pc-review-body">
      ${checked.changed ? `<p id="pc-restore-info">Each selected record is restored in full. Replacing a collection overwrites its current contents. Unchecked items stay as they are.</p>
        <div class="pc-restore-tools">
          <button type="button" data-choose="all">Select all</button>
          ${missing && checked.replaced ? '<button type="button" data-choose="add">Missing only</button>' : ''}
          <button type="button" data-choose="none">Clear selection</button>
        </div>` : '<p id="pc-restore-info">The records in this file already match your saved data. Nothing needs to change.</p>'}
      ${checked.warnings.length ? '<p class="pc-warning">' + checked.warnings.slice(0, 4).map(escape).join('<br>') + '</p>' : ''}
      ${fields}
      ${same.length ? `<details class="pc-no-changes"><summary>${count(same.length)} unchanged</summary>
        <ul>${same.map(item => '<li>' + escape(item.label) + '</li>').join('')}</ul></details>` : ''}
      <button type="button" class="pc-button pc-quiet" data-pick-backup>${icon('folder', 15)} Choose another file</button>
      <input type="file" accept="application/json,.json" aria-label="Choose another backup" data-backup-file hidden>
    </div>
    <footer class="pc-review-footer">
      ${prior?.incomplete ? '<p class="pc-warning" role="alert">Finish recovering the interrupted restore before starting a new one.</p>' : ''}
      ${checked.changed ? `<p role="status" id="pc-restore-count"></p>
        <p id="pc-restore-undo">Orbit reloads after restoring. ${prior?.undoAvailable ? 'This replaces the previous undo copy.' : 'Undo is available in Privacy Center until you edit the restored data.'}</p>` : ''}
      <div class="pc-actions">
        <button type="button" class="pc-button pc-quiet" data-cancel-restore>${checked.changed ? 'Cancel' : 'Done'}</button>
        <button type="button" class="pc-button pc-primary" data-confirm-restore disabled
          aria-describedby="pc-restore-info${checked.changed ? ' pc-restore-count pc-restore-undo' : ''}">Restore selected</button>
      </div>
    </footer>
  </div>`;
}

export function updateRestoreSelection(root, checked, action) {
  const keys = [];
  for (const input of root.querySelectorAll('[data-restore-item]')) {
    if (action) input.checked = action === 'all' || action === input.dataset.change;
    if (input.checked) keys.push(input.dataset.restoreItem);
  }
  const plan = planRestore(checked, keys);
  const summary = root.querySelector('#pc-restore-count');
  if (summary) summary.textContent = plan.ok
    ? 'Add ' + plan.added + ' · Replace ' + plan.replaced + ' · ' + plan.text
    : 'No records selected';
  const button = root.querySelector('[data-confirm-restore]');
  button.disabled = !plan.ok || !plan.changed || Boolean(root.querySelector('.pc-review-footer [role="alert"]'));
  return plan;
}
