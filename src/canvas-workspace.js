// Canvas has two views: the visual board and the old tab overview. Each loads
// only when it is used, and the chosen view survives a reload.
const MODE_KEY = 'orbit.canvas-mode.v1';

function readMode() {
  try {
    return localStorage.getItem(MODE_KEY) === 'tabs' ? 'tabs' : 'board';
  } catch {
    return 'board';
  }
}

function writeMode(mode) {
  try { localStorage.setItem(MODE_KEY, mode); } catch { /* the current view still works */ }
}

export function mountCanvasWorkspace(container, options = {}) {
  let dispose;
  let canceled = false;
  let target = options.boardTarget;
  let mode = target ? 'board' : options.focusCard ? 'tabs' : readMode();

  function load(next) {
    dispose?.();
    dispose = undefined;
    mode = next;
    writeMode(next);
    if (next === 'tabs') {
      void import('./canvas.js').then(({ mountCanvas }) => {
        if (canceled) return;
        dispose = mountCanvas(container, { ...options, onSwitchBoard: () => load('board') });
      }).catch(() => {
        if (!canceled && options.notify) options.notify('The tab overview could not open. Try again.', 'error');
      });
      return;
    }
    void import('./CanvasBoard.jsx').then(({ openCanvasBoard }) => {
      if (canceled) return;
      dispose = openCanvasBoard(container, {
        onSwitchTabs: () => load('tabs'),
        onOpenNote: options.openNote,
        onOpenUrl: options.openUrl,
        notify: options.notify,
        initialTarget: target,
        onSearchBoards: options.searchBoards,
      });
      target = undefined;
    }).catch(() => {
      if (!canceled && options.notify) options.notify('Canvas could not open. Try again.', 'error');
    });
  }

  load(mode);
  return () => {
    canceled = true;
    dispose?.();
  };
}
