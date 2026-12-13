export async function copyAnswer(text, notify) {
  try {
    await navigator.clipboard.writeText(text);
    notify('Answer copied.');
    return;
  } catch {
    // Clipboard permissions differ between installed apps, private windows and ordinary tabs.
    const dialog = document.createElement('dialog');
    dialog.className = 'orbit-copy-dialog';
    dialog.innerHTML = '<form method="dialog"><label>Copy this answer<textarea readonly></textarea></label><button type="submit" class="utility-button">Done</button></form>';
    const field = dialog.querySelector('textarea');
    field.value = text;
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    document.body.append(dialog);
    dialog.showModal();
    field.select();
  }
}
