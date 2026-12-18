import './ambient.css';

/**
 * The scene sits outside the workspace render tree so its animations can keep
 * running as users switch tabs. Input writes at most once per animation frame.
 */
export function mountAmbient(target = document.body) {
  const scene = document.createElement('div');
  scene.className = 'orbit-ambient';
  scene.dataset.ambientTheme = 'home';
  scene.setAttribute('aria-hidden', 'true');
  scene.innerHTML = `
    <div class="orbit-ambient-track">
      <i class="orbit-ambient-orb"></i>
      <i class="orbit-ambient-orb"></i>
      <i class="orbit-ambient-orb"></i>
    </div>
    <div class="orbit-ambient-grain"></div>`;
  target.prepend(scene);

  const track = scene.firstElementChild;
  const root = target.querySelector('#orbit-root') || target;
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  const listeners = new AbortController();
  const passive = { passive: true, signal: listeners.signal };
  let mode = 'system';
  let mood = 'space';
  let frame = 0;
  let x = 0;
  let y = 0;
  let pointer;
  let previousIndex;

  function paint() {
    frame = 0;
    track.style.setProperty('--parallax-x', `${x.toFixed(1)}px`);
    track.style.setProperty('--parallax-y', `${y.toFixed(1)}px`);
    if (pointer) {
      root.style.setProperty('--cursor-x', pointer.x + 'px');
      root.style.setProperty('--cursor-y', pointer.y + 'px');
    }
    root.toggleAttribute('data-cursor-glow', Boolean(pointer));
  }

  function resetPointer() {
    if (frame) cancelAnimationFrame(frame);
    pointer = null;
    x = 0;
    y = 0;
    paint();
  }

  function enabled() {
    return mode !== 'off' && !motionPreference.matches && !document.hidden;
  }

  function move({ clientX, clientY, pointerType }) {
    if (!enabled() || pointerType === 'touch') return;
    pointer = { x: clientX, y: clientY };
    x = Math.max(-1, Math.min(1, clientX / window.innerWidth * 2 - 1)) * 24;
    y = Math.max(-1, Math.min(1, clientY / window.innerHeight * 2 - 1)) * 18;
    if (!frame) frame = requestAnimationFrame(paint);
  }

  function syncMotion() {
    scene.toggleAttribute('data-ambient-paused', document.hidden);
    if (!enabled()) resetPointer();
  }

  window.addEventListener('pointerdown', move, passive);
  window.addEventListener('pointermove', move, passive);
  window.addEventListener('pointerout', event => {
    if (!event.relatedTarget) resetPointer();
  }, passive);
  document.addEventListener('pointerleave', resetPointer, passive);
  window.addEventListener('pointercancel', resetPointer, passive);
  window.addEventListener('blur', resetPointer, passive);
  document.addEventListener('visibilitychange', syncMotion, passive);
  motionPreference.addEventListener('change', syncMotion, passive);

  function setMode(value) {
    mode = value === 'off' ? 'off' : 'system';
    document.documentElement.dataset.orbitMotion = mode;
    syncMotion();
  }

  function setTheme(spaceId) {
    scene.dataset.ambientTheme = spaceId;
    scene.dataset.ambientMood = mood;
    // The list is replaced on navigation, so pass forward its last position.
    const list = target.querySelector('.space-list');
    if (!list) return;
    const buttons = [...list.querySelectorAll('[data-space]')];
    const index = buttons.findIndex(button => button.dataset.space === spaceId);
    if (index < 0) return;
    const fallbackColors = { home: '#ff8556', study: '#a99af8', workshop: '#72d8c6' };
    const color = buttons[index].style.getPropertyValue('--space-color') || fallbackColors[spaceId] || '#ff8556';
    list.style.setProperty('--selected-index', index);
    list.style.setProperty('--previous-index', previousIndex ?? index);
    list.style.setProperty('--active-space-color', color);
    list.toggleAttribute('data-space-slide', previousIndex !== undefined && previousIndex !== index);
    previousIndex = index;
  }

  function setMood(value) {
    mood = ['aurora', 'sunset', 'calm'].includes(value) ? value : 'space';
    scene.dataset.ambientMood = mood;
  }

  function dispose() {
    resetPointer();
    root.style.removeProperty('--cursor-x');
    root.style.removeProperty('--cursor-y');
    listeners.abort();
    scene.remove();
    delete document.documentElement.dataset.orbitMotion;
  }

  setMode(mode);
  return { setTheme, setMode, setMood, dispose };
}
