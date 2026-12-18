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

export const normalizeAccent = id => ACCENTS.some(item => item.id === id) ? id : 'ember';
export const normalizeMood = id => AMBIENT_MOODS.some(item => item.id === id) ? id : 'space';

export function applyAccent(id, root = document.documentElement) {
  const accent = normalizeAccent(id);
  if (accent === 'ember') root.removeAttribute('data-orbit-accent');
  else root.setAttribute('data-orbit-accent', accent);
  return accent;
}
