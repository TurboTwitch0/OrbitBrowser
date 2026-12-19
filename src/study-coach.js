import { dueQuestions, loadStudyProgress, studySummary, weakQuestions } from './study-progress.js';

// Local study coaching from real saved quiz results. No model or network call.
const commands = [
  /^(?:what|which) (?:should|do) i (?:study|revise|review|learn|work on|practice)(?: next| today| now| first)?[?.!]*$/i,
  /^what (?:do|should) i (?:need|have|got) to (?:study|revise|review|learn|practice)(?: next| today)?[?.!]*$/i,
  /^what(?:'s|’s| is) (?:due(?: for review)?|next to (?:review|study|revise)|up for review)[?.!]*$/i,
  /^what are my (?:weakest|weak) (?:topics?|subjects?|areas?)[?.!]*$/i,
  /^what do i need to (?:revise|review|study)(?: next| today)?[?.!]*$/i,
];

export function parseStudyCoach(text) {
  return typeof text === 'string' && text.length <= 140 && commands.some(pattern => pattern.test(text.trim()));
}

export function studyCoachAnswer(text, { now = new Date() } = {}) {
  if (!parseStudyCoach(text)) return null;
  const summary = studySummary(now);
  const base = { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [] };
  if (!summary.attempted) {
    return { ...base, heading: 'What to study next', coach: { empty: true },
      text: 'No quiz answers are saved on this device yet. Ask “Quiz me on …” or “Make a multiple-choice exam on …” in Ask Turbo AI, then ask me again for a plan based on your real results.' };
  }
  const state = loadStudyProgress();
  const subjects = Object.entries(state.subjects).map(([, bucket]) => ({
    subject: bucket.subject, weak: weakQuestions(bucket.subject, 3), due: dueQuestions(bucket.subject, now),
    attempts: bucket.attempts, correct: bucket.correct,
  })).filter(row => row.attempts > 0)
    .sort((a, b) => (b.due.length * 2 + b.weak.length * 3) - (a.due.length * 2 + a.weak.length * 3) ||
      b.attempts - a.attempts || a.subject.localeCompare(b.subject));
  // The summary subjects and the state buckets use the same key, so there is
  // always at least one subject when attempts exist.
  const lines = subjects.slice(0, 3).map(row => {
    const accuracy = row.attempts ? Math.round(100 * row.correct / row.attempts) : 0;
    const notes = [row.due.length ? row.due.length + ' due for review' : '', row.weak.length ? row.weak.length + ' missed' : ''].filter(Boolean);
    return '• ' + row.subject + ' — ' + accuracy + '% correct' + (notes.length ? ' · ' + notes.join(' · ') : '');
  });
  const focus = [];
  for (const row of subjects.slice(0, 2)) {
    for (const item of row.weak.slice(0, 2)) focus.push({ subject: row.subject, item });
  }
  const focusLines = focus.slice(0, 3).map(row =>
    '– ' + row.item.question.replace(/^Fill in the blank · /, '').slice(0, 120) +
    ' (missed ' + row.item.wrong + (row.item.wrong === 1 ? ' time' : ' times') + ', ' + row.subject + ')');
  const top = subjects[0];
  const topic = top.subject.slice(0, 60);
  const nextStep = top.due.length
    ? 'Next step: review ' + top.due.length + ' due ' + (top.due.length === 1 ? 'question' : 'questions') + ' in ' + topic + ' by asking “Quiz me on ' + topic + '” or start them all with “Review my due questions”.'
    : top.weak.length ? 'Next step: retry the missed questions in ' + topic + ' with “Quiz me on ' + topic + '”.'
      : 'Next step: keep your streak with a fresh quiz on ' + topic + '.';
  const body = [
    'Study progress on this device', lines.join('\n'),
    focusLines.length ? '\nReview these first\n' + focusLines.join('\n') : '', '\n' + nextStep,
  ].filter(Boolean).join('\n');
  return { ...base, heading: 'What to study next',
    coach: { due: summary.due, weak: summary.weak.length, subjects: subjects.length }, text: body };
}
