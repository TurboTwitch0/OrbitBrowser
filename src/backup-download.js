import { createBackup, validateBackup } from './privacy.js';

// Keep the URL alive while the browser hands the file to its download manager.
export function downloadText(name, text, type = 'application/json') {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([text], { type }));
  try {
    link.href = url;
    link.download = name;
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

export function downloadWorkspaceBackup() {
  let backup;
  try {
    backup = createBackup();
  } catch {
    return 'Could not read all saved data. Check browser storage and try again. No file was created.';
  }
  if (!backup.count) return 'No workspace records are saved in this browser yet.';
  const check = validateBackup(backup.json);
  const kind = check.ok ? 'backup' : 'recovery';
  const date = backup.createdAt.slice(0, 10);
  try {
    downloadText('orbit-workspace-' + kind + '-' + date + '.json', backup.json);
  } catch {
    return 'Could not start the download. Check browser download permissions and try again.';
  }
  const size = backup.count + (backup.count === 1 ? ' item' : ' items') + ' · ' + backup.text;
  if (!check.ok) {
    return 'Recovery copy requested (' + size + '). Automatic restore is unavailable. ' + check.error + ' Nothing was uploaded.';
  }
  return 'Full backup requested (' + size + '). Nothing was uploaded.';
}
