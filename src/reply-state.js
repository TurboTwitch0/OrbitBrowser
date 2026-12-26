import { spokenText } from './plain-text.js';

// A turn may be useful to display while still being unsuitable as the
// answer to a later "explain that" or "save that to Notes" command.
export function replyState(result) {
  if (!result || result.kind === 'unavailable' || result.error || !result.text?.trim?.()) return 'unavailable';
  if (result.clarify || result.kind === 'clarify') return 'clarify';
  if (result.limitation) return 'limited';
  if (result.partial || result.coordinator?.failed) return 'partial';
  if (result.fallback) return 'fallback';
  return 'complete';
}

export function previousAnswer(turns) {
  return turns.findLast(turn => replyState(turn?.result) === 'complete');
}

export function replyAnnouncement(result) {
  const status = replyState(result);
  const label = {
    unavailable: 'Answer unavailable.',
    clarify: 'More information needed.',
    limited: result?.verified === 'uncertain' ? 'Claim unverified.' : result?.fresh ? 'Live information unavailable.' : 'Answer limited.',
    partial: 'Partial results.',
    fallback: 'On-device reply. No public sources verified.',
    complete: 'Answer ready.',
  }[status];
  const text = spokenText(result?.text) || spokenText(result?.heading);
  return text ? label + ' ' + text : label;
}
