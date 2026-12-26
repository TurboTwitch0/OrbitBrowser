import {
  DATA_GROUPS, escapePrivacy as escape, setFeature, isPrivateSession,
  setPrivateSession, endPrivateSession, needsPrivacyReload, privacyFeatures, storageReport, quotaStatus, createBackup,
  validateBackup, restoreBackup, undoLastRestore, recoverInterruptedWrites, clearStorage,
  trashEntries, restoreClear, deleteTrashEntry, clearCaches,
} from './privacy.js';
import './privacy.css';

const NOTICE_KEY = 'orbit.privacy.notice';

const button = (label, action, extra = '') => '<button type="button" class="pc-button ' + extra + '" ' + action + '>' + escape(label) + '</button>';

export function mountPrivacyCenter(root, { notify } = {}) {
  let pending = null;
  let busy = false;
  let message = '';

  function render() {
    const report = storageReport();
    const trash = trashEntries();
    const prices = new Map(report.groups.map(group => [group.id, group]));
    const lastRestore = recoverInterruptedWrites();
    root.innerHTML = '<div class="pc-shell">' +
      '<header class="pc-head"><div><p class="pc-eyebrow">Local data and network controls</p><h2 id="privacy-title">Privacy Center</h2>' +
      '<p class="pc-lead">Orbit keeps your workspace in this browser. You choose what stays and what may leave.</p></div>' +
      '<button type="button" class="pc-icon-button" data-privacy-close aria-label="Close Privacy Center">×</button></header>' +
      (message ? '<p class="pc-message" role="status">' + escape(message) + '</p>' : '') +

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
      '<p class="pc-note">Cleared data is kept for 7 days in a private undo list on this device. Cache files hold app assets and downloaded models, not your notes.</p></section>' +

      '<section class="pc-section" aria-labelledby="pc-quota-title"><div class="pc-section-head"><h3 id="pc-quota-title">Storage space</h3></div>' +
      '<div class="pc-meter" id="pc-quota-meter" role="status"><span>Checking browser storage…</span></div>' +
      '<div class="pc-meter-bar" aria-hidden="true"><i id="pc-quota-fill"></i></div></section>' +

      '<section class="pc-section" aria-labelledby="pc-backup-title"><div class="pc-section-head"><h3 id="pc-backup-title">Complete workspace backup</h3></div>' +
      '<p>The backup includes settings, tabs, notes, research, boards, highlights and study progress. It does not include cached AI models or private session data. It is not encrypted, so keep the file safe.</p>' +
      '<div class="pc-actions">' + button('Download backup', 'data-backup', 'pc-primary') +
      '<label class="pc-file">' + button('Choose backup file', 'data-pick-backup', 'pc-quiet') +
      '<input type="file" accept="application/json,.json" data-backup-file hidden></label></div>' +
      (isPrivateSession() ? '<p class="pc-warning">End the private session before restoring a backup. A restore writes saved data.</p>' : '') +
      (pending ? '<div class="pc-restore-preview"><strong>Ready to restore</strong><p>' + pending.count + ' items · ' + escape(pending.text) + ' · made ' +
        escape(new Date(pending.backup.createdAt).toLocaleString()) + '</p>' +
        (pending.warnings.length ? '<p class="pc-warning">' + pending.warnings.slice(0, 4).map(escape).join('<br>') + '</p>' : '') +
        '<div class="pc-actions">' + button('Restore this backup', 'data-confirm-restore', 'pc-primary') + button('Cancel', 'data-cancel-restore', 'pc-quiet') + '</div>' +
        '<p class="pc-note">Orbit saves the current workspace first. You can undo the restore for as long as Orbit keeps the recovery record.</p></div>' : '') +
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

    root.querySelector('[data-privacy-close]')?.addEventListener('click', () => root.closest('dialog')?.close());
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
    if (messageText) message = messageText;
    render();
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
      const result = clearStorage(keys, group?.label || 'Cleared data');
      notify?.(result.ok ? (result.reversible ? 'Cleared. You can restore it from Recently cleared within 7 days.' : 'Cleared. It was too large for the undo list.')
        : result.error, result.ok ? 'success' : 'error');
      refresh(result.ok ? (result.reversible ? 'Cleared ' + (group?.label || 'data') + '. You can undo this below.' : 'Cleared. It was too large for the undo list.') : result.error);
      return;
    }
    if (target.dataset.clearAll !== undefined) {
      if (isPrivateSession()) { refresh('End the private session before clearing saved data.'); return; }
      const report = storageReport();
      if (!window.confirm('Clear all saved Orbit data on this device? This includes notes, chats, research and settings. A copy stays in Recently cleared for 7 days.')) return;
      const result = clearStorage(report.keys, 'All Orbit data');
      notify?.(result.ok ? 'All saved Orbit data was cleared. Undo is available for 7 days.' : result.error, result.ok ? 'success' : 'error');
      refresh(result.ok ? 'All saved Orbit data was cleared. Use Recently cleared to undo.' : result.error);
      return;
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
      const blob = new Blob([backup.json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'orbit-workspace-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      refresh('Backup downloaded: ' + backup.count + ' items, ' + backup.text + '.');
      return;
    }
    if (target.dataset.pickBackup !== undefined) {
      root.querySelector('[data-backup-file]')?.click();
      return;
    }
    if (target.dataset.confirmRestore !== undefined) {
      if (isPrivateSession() || !pending) { refresh('End the private session before restoring.'); return; }
      busy = true;
      const result = restoreBackup(pending.backup);
      busy = false;
      if (!result.ok) { pending = null; refresh(result.error); return; }
      try { sessionStorage.setItem(NOTICE_KEY, 'Workspace restored from backup. Use Privacy Center to undo if needed.'); } catch { /* optional */ }
      location.reload();
      return;
    }
    if (target.dataset.cancelRestore !== undefined) { pending = null; refresh('Restore cancelled.'); return; }
    if (target.dataset.undoRestore !== undefined) {
      const result = undoLastRestore();
      notify?.(result.ok ? 'The previous workspace data was put back.' : result.error, result.ok ? 'success' : 'error');
      refresh(result.ok ? 'Last restore undone.' : result.error);
      return;
    }
    if (target.dataset.restoreClear) {
      if (isPrivateSession()) { refresh('End the private session before restoring data.'); return; }
      const result = restoreClear(target.dataset.restoreClear);
      notify?.(result.ok ? 'Restored ' + result.restored + ' saved items.' : result.error, result.ok ? 'success' : 'error');
      refresh(result.ok ? 'Saved items restored.' : result.error);
      return;
    }
    if (target.dataset.deleteTrash) {
      deleteTrashEntry(target.dataset.deleteTrash);
      refresh('The undo copy was deleted.');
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
      file.value = '';
      if (selected.size > 8 * 1024 * 1024) { refresh('Keep the backup file under 8 MB.'); return; }
      let text;
      try { text = await selected.text(); } catch { refresh('That file could not be read.'); return; }
      const checked = validateBackup(text);
      if (!checked.ok) { pending = null; refresh(checked.error); return; }
      pending = checked;
      refresh('Backup checked. Review the details, then restore.');
    }
  });

  render();
  return { refresh };
}
