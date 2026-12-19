import { dueQuestions, loadStudyProgress, studySummary, weakQuestions } from './study-progress.js';
import { fold } from './match.js';

// Local study coaching from real saved quiz results. No model or network call.
const DAY = 86400000;
const planCommands = [
  /^(?:what|which) (?:should|do) i (?:study|revise|review|learn|work on|practice)(?: next| today| now| first)?[?.!]*$/i,
  /^what (?:do|should) i (?:need|have|got) to (?:study|revise|review|learn|practice)(?: next| today)?[?.!]*$/i,
  /^what(?:'s|’s| is) (?:due(?: for review)?|next to (?:review|study|revise)|up for review)[?.!]*$/i,
  /^what are my (?:weakest|weak) (?:topics?|subjects?|areas?)[?.!]*$/i,
  /^what do i need to (?:revise|review|study)(?: next| today)?[?.!]*$/i,
];

function cleanSubject(value) {
  return String(value ?? '').replace(/[?.!]+$/, '').replace(/^(?:my|the)\s+/i, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function studyCoachRequest(text) {
  if (typeof text !== 'string' || text.length > 160) return null;
  const value = text.trim();
  if (planCommands.some(pattern => pattern.test(value))) return { mode: 'plan' };
  let match = /^how am i doing(?: (?:in|on|with|for) (.+?))?[?.!]*$/i.exec(value);
  if (match) return match[1] ? { mode: 'subject', subject: cleanSubject(match[1]) } : { mode: 'overview' };
  match = /^(?:show|tell me|give me|what(?:'s|’s| is)) (?:me )?(?:my )?(?:study |quiz |learning )?(?:progress|score|accuracy|results?|stats?)(?: (?:in|on|for|with) (.+?))?[?.!]*$/i.exec(value);
  if (match) return match[1] ? { mode: 'subject', subject: cleanSubject(match[1]) } : { mode: 'overview' };
  if (/^(?:what(?:'s|’s| is)|show|tell me)(?: me)?(?: my)? (?:study |day )?streak(?: so far)?[?.!]*$/i.test(value)) return { mode: 'streak' };
  if (/^how many (?:questions?|answers?|quizzes) (?:have|did) i (?:answer(?:ed)?|do|complete|finish)(?: so far)?[?.!]*$/i.test(value)) return { mode: 'overview' };
  if (/^when (?:is|will be) my next (?:review|quiz)[?.!]*$|^when should i (?:review|revise|study)(?: next| again)?[?.!]*$/i.test(value)) return { mode: 'next' };
  return null;
}

export function parseStudyCoach(text) {
  return Boolean(studyCoachRequest(text));
}

function emptyAnswer() {
  return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [],
    heading: 'What to study next', coach: { empty: true },
    text: 'No quiz answers are saved on this device yet. Ask “Quiz me on …” or “Make a multiple-choice exam on …” in Ask Turbo AI, then ask me again for a plan based on your real results.' };
}

function planAnswer(now) {
  const summary = studySummary(now);
  if (!summary.attempted) return emptyAnswer();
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
  return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [],
    heading: 'What to study next', coach: { due: summary.due, weak: summary.weak.length, subjects: subjects.length }, text: body };
}

function overviewAnswer(now) {
  const summary = studySummary(now);
  if (!summary.attempted) return emptyAnswer();
  const subjectLines = summary.subjects.slice(0, 5).map(row => {
    const notes = [row.due ? row.due + ' due' : '', row.weak ? row.weak + ' missed' : ''].filter(Boolean);
    return '• ' + row.subject + ' — ' + row.accuracy + '% correct across ' + row.attempts + (row.attempts === 1 ? ' answer' : ' answers') +
      (notes.length ? ' · ' + notes.join(' · ') : '');
  });
  const weakLines = summary.weak.slice(0, 3).map(item =>
    '– ' + item.question.replace(/^Fill in the blank · /, '').slice(0, 120) + ' (missed ' + item.wrong + (item.wrong === 1 ? ' time' : ' times') + ')');
  const text = [
    'Study progress on this device',
    '• ' + summary.accuracy + '% correct across ' + summary.attempted + (summary.attempted === 1 ? ' answer' : ' answers') + ' (' + summary.correct + ' correct)',
    '• Current streak: ' + summary.streak + (summary.streak === 1 ? ' day' : ' days') + ' · ' + summary.activeDays + (summary.activeDays === 1 ? ' active day' : ' active days'),
    '• ' + summary.due + (summary.due === 1 ? ' question due for review' : ' questions due for review') + ' · ' + summary.weak.length + (summary.weak.length === 1 ? ' weak topic' : ' weak topics'),
    '', subjectLines.join('\n'),
    weakLines.length ? '\nReview these first\n' + weakLines.join('\n') : '',
    summary.due ? '\nNext step: ask “Review my due questions” to start a quiz from saved progress.' : '\nNext step: ask “Quiz me on …” to keep practicing.',
  ].filter(Boolean).join('\n');
  return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: 'Your study progress', text };
}

function subjectAnswer(name, now) {
  const state = loadStudyProgress();
  const wanted = fold(name);
  const rows = Object.entries(state.subjects).map(([key, bucket]) => ({ key, bucket }));
  const found = rows.find(row => fold(row.bucket.subject) === wanted || row.key === wanted.replace(/[^a-z0-9]+/g, '-')) ||
    rows.find(row => fold(row.bucket.subject).includes(wanted) || wanted.includes(fold(row.bucket.subject)));
  if (!found) {
    return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: 'No saved progress for ' + name,
      text: 'No quiz results are saved for “' + name + '” on this device yet. Ask “Quiz me on ' + name + '” or “Make a multiple-choice exam on ' + name + '” to start.' };
  }
  const { bucket } = found;
  const weak = weakQuestions(bucket.subject, 3);
  const due = dueQuestions(bucket.subject, now);
  const accuracy = bucket.attempts ? Math.round(100 * bucket.correct / bucket.attempts) : 0;
  const text = [
    'Study progress for ' + bucket.subject + ' on this device',
    '• ' + accuracy + '% correct across ' + bucket.attempts + (bucket.attempts === 1 ? ' answer' : ' answers'),
    '• ' + due.length + (due.length === 1 ? ' question due for review' : ' questions due for review') + ' · ' + weak.length + (weak.length === 1 ? ' question missed' : ' questions missed'),
    weak.length ? '\nReview these first\n' + weak.map(item =>
      '– ' + item.question.replace(/^Fill in the blank · /, '').slice(0, 120) + ' (missed ' + item.wrong + (item.wrong === 1 ? ' time' : ' times') + ')').join('\n') : '',
    due.length ? '\nNext step: ask “Review my due questions” to practice what is due.' : weak.length
      ? '\nNext step: retry missed questions with “Review my missed questions”.'
      : '\nNext step: keep going with a fresh quiz on ' + bucket.subject + '.',
  ].filter(Boolean).join('\n');
  return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [],
    heading: bucket.subject + ' progress', coach: { subject: bucket.subject, due: due.length, weak: weak.length }, text };
}

function streakAnswer(now) {
  const summary = studySummary(now);
  const text = summary.attempted
    ? ['Study streak on this device',
        '• Current streak: ' + summary.streak + (summary.streak === 1 ? ' day' : ' days'),
        '• Active study days saved: ' + summary.activeDays,
        '• Answers saved: ' + summary.attempted + ' · ' + summary.accuracy + '% correct',
        summary.streak ? 'Keep it going with “Review my due questions” or a new quiz.' : 'Answer one quiz question today to start a streak.'].join('\n')
    : 'No quiz answers are saved on this device yet. Answer one quiz question today to start a streak.';
  return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: 'Study streak',
    coach: { streak: summary.streak, activeDays: summary.activeDays }, text };
}

function nextReviewAnswer(now) {
  const time = (now instanceof Date ? now : new Date(now)).getTime();
  const state = loadStudyProgress();
  const items = Object.entries(state.subjects).flatMap(([key, bucket]) =>
    Object.values(bucket.questions).filter(item => item.attempts > 0).map(item => ({ ...item, subject: bucket.subject, key })))
    .sort((a, b) => a.due - b.due || a.subject.localeCompare(b.subject));
  if (!items.length) return { ...emptyAnswer(), heading: 'No reviews scheduled' };
  const dueNow = items.filter(item => item.due <= time);
  if (dueNow.length) {
    const first = dueNow[0];
    return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: 'Review now',
      coach: { due: dueNow.length, subject: first.subject },
      text: 'You have ' + dueNow.length + (dueNow.length === 1 ? ' question' : ' questions') + ' due for review now' +
        (dueNow.length === 1 ? ' in ' + first.subject : '') + '. Ask “Review my due questions” to start a quiz from saved progress.' };
  }
  const next = items[0];
  const days = Math.max(1, Math.ceil((next.due - time) / DAY));
  return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: 'Next review',
    coach: { next: next.subject, days, scheduled: items.length },
    text: 'Next review: ' + next.subject + ' · in ' + days + (days === 1 ? ' day' : ' days') + '\n' +
      'Question: ' + next.question.replace(/^Fill in the blank · /, '').slice(0, 140) + '\n' +
      'Scheduled questions: ' + items.length + '. Ask “Review my due questions” when they are due.' };
}

export function studyCoachAnswer(text, { now = new Date() } = {}) {
  const request = studyCoachRequest(text);
  if (!request) return null;
  if (request.mode === 'plan') return planAnswer(now);
  if (request.mode === 'overview') return overviewAnswer(now);
  if (request.mode === 'subject') return subjectAnswer(request.subject, now);
  if (request.mode === 'streak') return streakAnswer(now);
  return nextReviewAnswer(now);
}
