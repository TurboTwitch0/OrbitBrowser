export const ACCENTS = [
  { id: 'ember', label: 'Ember (default)' },
  { id: 'ocean', label: 'Ocean' },
  { id: 'forest', label: 'Forest' },
  { id: 'violet', label: 'Violet' },
  { id: 'rose', label: 'Rose' },
];

export const AMBIENT_MOODS = [
  { id: 'space', label: 'Match each space' },
  { id: 'aurora', label: 'Aurora' },
  { id: 'sunset', label: 'Sunset' },
  { id: 'calm', label: 'Calm' },
];

export const CONTRASTS = [
  { id: 'standard', label: 'Standard' },
  { id: 'high', label: 'High contrast' },
];

export const normalizeAccent = id => ACCENTS.some(item => item.id === id) ? id : 'ember';
export const normalizeMood = id => AMBIENT_MOODS.some(item => item.id === id) ? id : 'space';
export const normalizeContrast = id => id === 'high' ? 'high' : 'standard';

export function applyContrast(id, root = document.documentElement) {
  const contrast = normalizeContrast(id);
  if (contrast === 'high') root.setAttribute('data-orbit-contrast', 'high');
  else root.removeAttribute('data-orbit-contrast');
  return contrast;
}

export function applyAccent(id, root = document.documentElement) {
  const accent = normalizeAccent(id);
  if (accent === 'ember') root.removeAttribute('data-orbit-accent');
  else root.setAttribute('data-orbit-accent', accent);
  return accent;
}
