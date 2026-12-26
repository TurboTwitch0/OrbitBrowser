import {
  DATA_GROUPS, escapePrivacy as escape, setFeature, isPrivateSession,
  setPrivateSession, endPrivateSession, needsPrivacyReload, privacyFeatures, storageReport, quotaStatus, createBackup,
  validateBackup, restoreBackup, undoLastRestore, restoreStatus, clearStorage,
  MAX_WORKSPACE_BYTES, workspaceNeedsReload,
  trashEntries, restoreClear, deleteTrashEntry, clearCaches,
} from './privacy.js';
import './privacy.css';

const NOTICE_KEY = 'orbit.privacy.notice';

const button = (label, action, extra = '') => '<button type="button" class="pc-button ' + extra + '" ' + action + '>' + escape(label) + '</button>';

export function mountPrivacyCenter(root, { notify } = {}) {
  let pending = null;
  let selection = 0;
  root.closest('dialog')?.addEventListener('close', () => {
    selection++;
    pending = null;
  });
  let busy = false;
  let message = '';

  function render() {
    const report = storageReport();
    const trash = trashEntries();
    const prices = new Map(report.groups.map(group => [group.id, group]));
    const lastRestore = restoreStatus();
    root.innerHTML = '<div class="pc-shell">' +
      '<header class="pc-head"><div><p class="pc-eyebrow">Local data and network controls</p><h2 id="privacy-title">Privacy Center</h2>' +
      '<p class="pc-lead">Orbit keeps your workspace in this browser. You choose what stays and what may leave.</p></div>' +
      '<button type="button" class="pc-icon-button" data-privacy-close aria-label="Close Privacy Center">×</button></header>' +
      (message ? '<p class="pc-message" role="status" tabindex="-1">' + escape(message) + '</p>' : '') +
      (workspaceNeedsReload() || privacyFeatures().some(item => item.enabled && needsPrivacyReload(item.id))
        ? '<div class="pc-actions"><span class="pc-warning">Reload to use updated data and resume saving in this tab.</span>' +
          button('Reload now', 'data-reload', 'pc-quiet') + '</div>' : '') +

      '<section class="pc-section pc-private" aria-labelledby="pc-private-title">' +
      '<div class="pc-section-head"><h3 id="pc-private-title">Private session</h3><span class="pc-pill ' + (isPrivateSession() ? 'is-on' : '') + '">' +
      (isPrivateSession() ? 'On' : 'Off') + '</span></div>' +
      '<p>In a private session, new browsing history, prompts, chats, drafts, notes, boards and research stay in this tab. They are not saved to this browser. Existing saved data stays untouched.</p>' +
      '<p class="pc-note">A private session does not stop network requests. Search, Reader and hosted AI still contact their services when you use them. Turn those off below if you need them blocked.</p>' +
      button(isPrivateSession() ? 'End private session' : 'Start private session', 'data-private-toggle', isPrivateSession() ? '' : 'pc-primary') +
      '</section>' +

      '<section class="pc-section" aria-labelledby="pc-leave-title"><div class="pc-section-head"><h3 id="pc-leave-title">What can leave this device</h3></div>' +
      '<ul class="pc-list">' +
      '<li><strong>Search text</strong> goes to Orbit’s search service, then to Wikipedia, MDN, Crossref or Hacker News. No notes or chat history are sent.</li>' +
      '<li><strong>A public page address</strong> goes to the Reader service and then to that website when you open Reader View.</li>' +
      '<li><strong>Your chat message and up to four earlier messages</strong> go to the hosted AI service only after you connect with an access code.</li>' +
      '<li><strong>A stock ticker</strong> goes to a market data service. <strong>Model files</strong> download from a model host when you choose an on-device model.</li>' +
      '<li>Orbit has no analytics, advertising or tracking beacons.</li></ul>' +
      '<p class="pc-note">Your notes, research, highlights, memory and reading list never go to a hosted AI service unless you include them in a prompt.</p></section>' +

      '<section class="pc-section" aria-labelledby="pc-features-title"><div class="pc-section-head"><h3 id="pc-features-title">Choose what Orbit may keep or send</h3><span class="pc-muted">Saved now</span></div>' +
      '<div class="pc-switches">' + privacyFeatures().map(feature =>
        '<label class="pc-switch"><span><strong>' + escape(feature.label) + '</strong><small>' + escape(feature.detail) + '</small></span>' +
        '<input type="checkbox" data-feature="' + feature.id + '" ' + (feature.enabled ? 'checked' : '') + ' aria-label="Allow ' + escape(feature.label) + '"></label>').join('') +
      '</div><p class="pc-note">Turning a switch off blocks new saves or requests for that feature. Existing data stays until you clear it below.</p></section>' +

      '<section class="pc-section" aria-labelledby="pc-storage-title"><div class="pc-section-head"><h3 id="pc-storage-title">Saved in this browser</h3>' +
      '<span class="pc-total">' + escape(report.text) + '</span></div>' +
      '<div class="pc-groups">' + DATA_GROUPS.map(group => {
        const found = prices.get(group.id);
        const count = found?.count || 0;
        return '<div class="pc-group"><div><strong>' + escape(group.label) + '</strong><small>' + escape(group.detail) + '</small>' +
          '<span class="pc-muted">' + (count ? count + (count === 1 ? ' item · ' : ' items · ') + found.text : 'Nothing saved') + '</span></div>' +
          '<button type="button" class="pc-link" data-clear-group="' + group.id + '" ' + (count ? '' : 'disabled') + '>Clear</button></div>';
      }).join('') + '</div>' +
      '<div class="pc-danger-row">' + button('Clear all saved Orbit data', 'data-clear-all', 'pc-danger') +
      button('Clear cached files and models', 'data-clear-caches', 'pc-quiet') + '</div>' +
      '<p class="pc-note">Clear keeps an undo copy for up to 7 days. Session drafts stay in this tab only. Delete an undo copy to free its storage. Cache files include the offline app and downloaded models.</p></section>' +

      '<section class="pc-section" aria-labelledby="pc-quota-title"><div class="pc-section-head"><h3 id="pc-quota-title">Storage space</h3></div>' +
      '<div class="pc-meter" id="pc-quota-meter" role="status"><span>Checking browser storage…</span></div>' +
      '<div class="pc-meter-bar" aria-hidden="true"><i id="pc-quota-fill"></i></div></section>' +

      '<section class="pc-section" aria-labelledby="pc-backup-title"><div class="pc-section-head"><h3 id="pc-backup-title">Complete workspace backup</h3></div>' +
      '<p>The backup includes saved chats, notes, memory, settings, tabs, research, boards, highlights and study progress. Cached models, private activity and session drafts are excluded. This file is unencrypted. Keep it safe.</p>' +
      '<div class="pc-actions">' + button('Download backup', 'data-backup', 'pc-primary') +
      '<label class="pc-file">' + button('Choose backup file', 'data-pick-backup', 'pc-quiet') +
      '<input type="file" accept="application/json,.json" data-backup-file hidden></label></div>' +
      (isPrivateSession() ? '<p class="pc-warning">End the private session before restoring a backup. A restore writes saved data.</p>' : '') +
      (pending ? '<div class="pc-restore-preview"><strong>Ready to restore</strong><p>' + pending.count + ' items · ' + escape(pending.text) + ' · made ' +
        escape(new Date(pending.backup.createdAt).toLocaleString()) + '</p>' +
        '<p>This will replace ' + pending.replaced + ' saved records and add ' + (pending.changed - pending.replaced) +
          '. Records missing from the file stay as they are. Orbit reloads when the restore finishes.</p>' +
        (pending.warnings.length ? '<p class="pc-warning">' + pending.warnings.slice(0, 4).map(escape).join('<br>') + '</p>' : '') +
        '<div class="pc-actions">' + button('Restore this backup', 'data-confirm-restore', 'pc-primary') + button('Cancel', 'data-cancel-restore', 'pc-quiet') + '</div>' +
        '<p class="pc-note">Orbit first saves the records it will change. A new restore replaces the previous undo copy. Undo protects later edits.</p></div>' : '') +
      (lastRestore?.incomplete ? '<p class="pc-warning" role="alert">Recovery is incomplete. Free storage and reload before restoring another file.</p>' : '') +
      (lastRestore?.undoAvailable ? '<p class="pc-undo-line">Last restore can be undone. ' + button('Undo last restore', 'data-undo-restore', 'pc-link') + '</p>' : '') +
      '</section>' +

      '<section class="pc-section" aria-labelledby="pc-trash-title"><div class="pc-section-head"><h3 id="pc-trash-title">Recently cleared</h3><span class="pc-muted">7 days</span></div>' +
      (trash.length ? '<ul class="pc-trash">' + trash.map(entry => '<li><div><strong>' + escape(entry.label) + '</strong><small>' +
        entry.count + ' items · ' + escape(entry.text) + ' · expires ' + escape(new Date(entry.expires).toLocaleDateString()) + '</small></div>' +
        '<div class="pc-actions">' + button('Restore', 'data-restore-clear="' + escape(entry.id) + '"', 'pc-quiet') +
        button('Delete', 'data-delete-trash="' + escape(entry.id) + '"', 'pc-link pc-danger-text') + '</div></li>').join('') + '</ul>'
        : '<p class="pc-muted">Nothing has been cleared yet.</p>') +
      (isPrivateSession() ? '<p class="pc-note">End the private session to restore cleared data.</p>' : '') +
      '</section>' +
      '<footer class="pc-foot"><p>Last checked ' + escape(new Date().toLocaleString()) + '. Orbit never asks for passwords, card numbers or access tokens.</p>' +
      '<button type="button" class="pc-button pc-quiet" data-reload>Reload Orbit</button></footer></div>';

    updateQuota();
  }

  async function updateQuota() {
    const meter = root.querySelector('#pc-quota-meter');
    const fill = root.querySelector('#pc-quota-fill');
    if (!meter) return;
    const quota = await quotaStatus();
    if (!meter.isConnected) return;
    if (!quota.available) {
      meter.innerHTML = '<span>This browser does not report a storage limit. A save that fails shows a warning.</span>';
      return;
    }
    meter.innerHTML = '<span>' + escape(quota.text) + ' used</span><strong>' + quota.percent + '%</strong>';
    fill.style.width = Math.max(1, quota.percent) + '%';
    fill.dataset.level = quota.level;
    if (quota.level !== 'ok') meter.insertAdjacentHTML('beforeend', '<p class="pc-warning">' + (quota.level === 'critical'
      ? 'Storage is almost full. Remove a large item before saving new work.' : 'Storage is getting full. Consider exporting a backup, then clearing old chats or caches.') + '</p>');
  }

  function refresh(messageText = '') {
    message = messageText;
    render();
    if (messageText) root.querySelector('.pc-message')?.focus({ preventScroll: true });
  }

  function reloadWithNotice(text) {
    try { sessionStorage.setItem(NOTICE_KEY, text); } catch { /* optional */ }
    location.reload();
  }

  function clearSelected(keys, label) {
    if (isPrivateSession()) return refresh('End the private session before clearing saved data.');
    let result = clearStorage(keys, label);
    if (!result.ok && result.canDeletePermanently) {
      const allow = window.confirm(result.error + '\n\nDelete “' + label + '” permanently without an undo copy? Cancel to keep your data.');
      if (!allow) return refresh(result.error);
      result = clearStorage(keys, label, Date.now(), { permanent: true });
    }
    if (!result.ok) return refresh(result.error);
    const text = result.reversible ? 'Cleared ' + label + '. Use Recently cleared to restore it.' : 'Permanently deleted ' + label + '. There is no undo copy.';
    notify?.(text, 'success');
    refresh(text);
  }

  root.addEventListener('click', async event => {
    const target = event.target.closest('button, [data-clear-group]');
    if (!target || busy) return;
    if (target.dataset.privateToggle !== undefined) {
      if (isPrivateSession()) return endPrivateSession();
      if (!setPrivateSession(true)) return refresh('This browser could not start a private session. Private session is still off.');
      pending = null;
      refresh('Private session is on. Ending it reloads Orbit and discards unsaved activity in this tab.');
      root.querySelector('[data-private-toggle]')?.focus();
      return;
    }
    if (target.dataset.clearGroup) {
      const group = DATA_GROUPS.find(item => item.id === target.dataset.clearGroup);
      const report = storageReport();
      const keys = report.rows.filter(row => row.group === target.dataset.clearGroup).map(row => row.key);
      return clearSelected(keys, group?.label || 'Selected data');
    }
    if (target.dataset.clearAll !== undefined) {
      if (isPrivateSession()) { refresh('End the private session before clearing saved data.'); return; }
      const report = storageReport();
      if (!window.confirm('Clear saved Orbit data on this device, including notes, chats, research and settings? Privacy choices, existing recovery copies and cached files stay.')) return;
      return clearSelected(report.keys, 'All saved Orbit data');
    }
    if (target.dataset.clearCaches !== undefined) {
      if (!window.confirm('Clear cached app files and downloaded AI models? Your notes and chats stay.')) return;
      busy = true;
      const result = await clearCaches();
      busy = false;
      notify?.(result.ok ? 'Cleared ' + result.removed + ' cache' + (result.removed === 1 ? '' : 's') + '.' : result.error, result.ok ? 'success' : 'error');
      refresh(result.ok ? 'Cached files were cleared.' : result.error);
      return;
    }
    if (target.dataset.backup !== undefined) {
      const backup = createBackup();
      if (!backup.count) return refresh('No workspace records are saved in this browser yet.');
      const check = validateBackup(backup.json);
      const blob = new Blob([backup.json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'orbit-workspace-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      refresh(check.ok ? 'Requested download of ' + backup.count + ' records (' + backup.text + ').' :
        'Downloaded a recovery copy. Automatic restore is unavailable for this file. ' + check.error);
      return;
    }
    if (target.dataset.pickBackup !== undefined) {
      root.querySelector('[data-backup-file]')?.click();
      return;
    }
    if (target.dataset.confirmRestore !== undefined) {
      if (isPrivateSession() || !pending) { refresh('End the private session before restoring.'); return; }
      busy = true;
      const result = restoreBackup(pending.backup, new Date(), pending.revision);
      busy = false;
      if (!result.ok) { pending = null; refresh(result.error); return; }
      if (result.unchanged) { pending = null; return refresh('This backup already matches your saved data.'); }
      reloadWithNotice('Workspace restored from backup. Use Privacy Center to undo if needed.');
      return;
    }
    if (target.dataset.cancelRestore !== undefined) { pending = null; refresh('Restore cancelled.'); return; }
    if (target.dataset.undoRestore !== undefined) {
      const result = undoLastRestore();
      if (result.ok) reloadWithNotice('The previous workspace data was put back.');
      else refresh(result.error);
      return;
    }
    if (target.dataset.restoreClear) {
      if (isPrivateSession()) { refresh('End the private session before restoring data.'); return; }
      const result = restoreClear(target.dataset.restoreClear);
      refresh(result.ok ? ('Restored ' + result.restored + ' saved records. ' + result.error).trim() : result.error);
      return;
    }
    if (target.dataset.deleteTrash) {
      if (isPrivateSession()) return refresh('End the private session before deleting recovery copies.');
      if (!window.confirm('Permanently delete this undo copy? The current workspace stays as it is.')) return;
      refresh(deleteTrashEntry(target.dataset.deleteTrash) ? 'The undo copy was deleted.' : 'Orbit could not delete this recovery copy.');
      return;
    }
    if (target.dataset.reload !== undefined) { location.reload(); return; }
    const close = target.closest('[data-privacy-close]');
    if (close) root.closest('dialog')?.close();
  });

  root.addEventListener('change', async event => {
    const feature = event.target.closest('[data-feature]');
    if (feature) {
      const id = feature.dataset.feature;
      const ok = setFeature(id, feature.checked);
      if (!ok) refresh('Orbit could not save that privacy setting. The previous choice is still in effect.');
      else if (feature.checked && needsPrivacyReload(id)) refresh('Reload Orbit to resume saving. Unsaved activity from while saving was off will be discarded.');
      else refresh(feature.checked ? 'This feature may save or send data again.' : 'This feature is off. New saves or requests are blocked.');
      root.querySelector('[data-feature="' + id + '"]')?.focus();
      return;
    }
    const file = event.target.closest('[data-backup-file]');
    if (file?.files?.[0]) {
      const selected = file.files[0];
      const token = ++selection;
      file.value = '';
      pending = null;
      refresh('Checking the selected file…');
      if (selected.size > MAX_WORKSPACE_BYTES) { refresh('Keep the backup file under 32 MiB.'); return; }
      let text;
      try { text = await selected.text(); } catch { if (token === selection) refresh('That file could not be read.'); return; }
      if (selection !== token || !root.isConnected) return;
      const checked = validateBackup(text);
      if (!checked.ok) { pending = null; refresh(checked.error); return; }
      pending = checked;
      refresh('Backup checked. Review the details, then restore.');
      root.querySelector('[data-confirm-restore]')?.focus();
    }
  });

  render();
  return { refresh };
}
