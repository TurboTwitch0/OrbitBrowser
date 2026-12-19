import { dueQuestions, loadStudyProgress, reviewForecast, studySummary, weakQuestions } from './study-progress.js';
import { fold } from './match.js';
import { read } from './state.js';

// Local study coaching from real saved quiz results. No model or network call.
const DAY = 86400000;
const timeCommands = [
  /^how long (?:will|would|does|do|should) (?:my |the |a )?(?:review|revision|study|quiz|practice)(?: session| time| block)? take(?: today)?[?.!]*$/i,
  /^how long should i (?:study|revise|review)(?: today| now| for)?[?.!]*$/i,
  /^how (?:much|many) (?:time|minutes) (?:do|will|should) (?:i|my (?:reviews?|study|revision)) (?:need|spend|take|have|allocate)(?: for| on)?(?: my)?(?: review| revision| study| reviews| studying| revising| reviewing)?(?: today)?[?.!]*$/i,
  /^(?:estimate|show|tell me) (?:my )?(?:study|review|revision) time(?: for today)?[?.!]*$/i,
];
const planCommands = [
  /^(?:what|which) (?:should|do) i (?:study|revise|review|learn|work on|practice)(?: next| today| now| first)?[?.!]*$/i,
  /^what (?:do|should) i (?:need|have|got) to (?:study|revise|review|learn|practice)(?: next| today)?[?.!]*$/i,
  /^what(?:'s|’s| is) (?:due(?: for review)?|next to (?:review|study|revise)|up for review)[?.!]*$/i,
  /^what are my (?:weakest|weak) (?:topics?|subjects?|areas?)[?.!]*$/i,
  /^what do i need to (?:revise|review|study)(?: next| today)?[?.!]*$/i,
  /^how should i (?:study|revise|review)(?: today| now)?[?.!]*$/i,
  /^plan my (?:study|revision) (?:session|time|day|today)[?.!]*$/i,
  /^(?:make|create) (?:me )?(?:a )?study plan(?: for today)?[?.!]*$/i,
];

function cleanSubject(value) {
  return String(value ?? '').replace(/[?.!]+$/, '').replace(/^(?:my|the)\s+/i, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export function studyCoachRequest(text) {
  if (typeof text !== 'string' || text.length > 160) return null;
  const value = text.trim();
  if (planCommands.some(pattern => pattern.test(value))) return { mode: 'plan' };
  if (timeCommands.some(pattern => pattern.test(value))) return { mode: 'time' };
  let match = /^how am i doing(?: (?:in|on|with|for) (.+?))?[?.!]*$/i.exec(value);
  if (match) return match[1] ? { mode: 'subject', subject: cleanSubject(match[1]) } : { mode: 'overview' };
  match = /^(?:show|tell me|give me|what(?:'s|’s| is)) (?:me )?(?:my )?(?:study |quiz |learning )?(?:progress|score|accuracy|results?|stats?)(?: (?:in|on|for|with) (.+?))?[?.!]*$/i.exec(value);
  if (match) return match[1] ? { mode: 'subject', subject: cleanSubject(match[1]) } : { mode: 'overview' };
  if (/^(?:what(?:'s|’s| is)|show|tell me)(?: me)?(?: my)? (?:study |day )?streak(?: so far)?[?.!]*$/i.test(value)) return { mode: 'streak' };
  if (/^how many (?:questions?|answers?|quizzes) (?:have|did) i (?:answer(?:ed)?|do|complete|finish)(?: so far)?[?.!]*$/i.test(value)) return { mode: 'overview' };
  if (/^when (?:is|will be) my next (?:review|quiz)[?.!]*$|^when should i (?:review|revise|study)(?: next| again)?[?.!]*$/i.test(value)
    || /^how long (?:until|till|before) my next (?:review|quiz)[?.!]*$/i.test(value)) return { mode: 'next' };
  if (/^(?:show|tell me|what(?:'s|’s| is)) (?:me )?(?:my )?(?:review |study )?(?:schedule|forecast)(?: for (?:the )?(?:next|coming) week)?[?.!]*$/i.test(value)
    || /^(?:what|which) (?:reviews?|questions?) (?:are )?(?:coming up|scheduled)(?: (?:this|next) week| soon)?[?.!]*$/i.test(value)
    || /^(?:what|which) (?:is|are) due (?:this|next) week[?.!]*$/i.test(value)
    || /^(?:show|list) (?:my )?(?:upcoming|scheduled) reviews?[?.!]*$/i.test(value)) return { mode: 'schedule' };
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

function todayPlans(now) {
  const state = read('orbit.pages', {});
  const plans = state && typeof state.planDays === 'object' && state.planDays ? state.planDays : {};
  const date = now instanceof Date ? now : new Date(now);
  const key = [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');
  return Object.entries(plans).filter(([day, plan]) => day === key && plan && typeof plan.title === 'string' && plan.title.trim())
    .map(([, plan]) => ({ title: String(plan.title).trim().slice(0, 100), subject: String(plan.subject ?? '').trim().slice(0, 80),
      start: String(plan.start ?? '').slice(0, 5), end: String(plan.end ?? '').slice(0, 5), done: plan.done === true }))
    .sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

function planLine(plan) {
  const time = plan.start && plan.end ? plan.start + '–' + plan.end + ' · ' : '';
  return '• ' + time + plan.title + (plan.subject ? ' (' + plan.subject + ')' : '') + (plan.done ? ' ✓' : '');
}

function planAnswer(now) {
  const summary = studySummary(now);
  const plans = todayPlans(now);
  if (!summary.attempted) {
    if (!plans.length) return emptyAnswer();
    const topic = plans.find(plan => plan.subject)?.subject || plans[0].title;
    return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: 'Today’s study plan',
      coach: { empty: true, plans: plans.length },
      text: ['You have ' + plans.length + (plans.length === 1 ? ' plan' : ' plans') + ' today:', plans.map(planLine).join('\n'), '',
        'No quiz answers are saved yet. After your session, ask “Quiz me on ' + topic + '” to save results. Then ask me what to study next.'].join('\n') };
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
    plans.length ? '\nToday’s plan\n' + plans.map(planLine).join('\n') : '',
    focusLines.length ? '\nReview these first\n' + focusLines.join('\n') : '', '\n' + nextStep,
  ].filter(Boolean).join('\n');
  return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [],
    heading: 'What to study next', coach: { due: summary.due, weak: summary.weak.length, subjects: subjects.length, plans: plans.length }, text: body };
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
    '• ' + summary.accuracy + '% correct across ' + summary.attempted + (summary.attempted === 1 ? ' answer' : ' answers') + ' (' + summary.correct + ' correct)',
    '• Current streak: ' + summary.streak + (summary.streak === 1 ? ' day' : ' days') + ' · ' + summary.activeDays + (summary.activeDays === 1 ? ' active day' : ' active days'),
    '• ' + summary.due + (summary.due === 1 ? ' question due for review' : ' questions due for review') + ' · ' + summary.weak.length + (summary.weak.length === 1 ? ' weak topic' : ' weak topics'),
    '', subjectLines.join('\n'),
    weakLines.length ? '\nReview these first\n' + weakLines.join('\n') : '',
    summary.due ? '\nNext step: ask “Review my due questions” to start a quiz from saved progress.' : '\nNext step: ask “Quiz me on …” to keep practicing.',
  ].filter(Boolean).join('\n');
  return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: 'Your study progress',
    coach: { subjects: summary.subjects.length, due: summary.due, weak: summary.weak.length }, text };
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
    ? ['• Current streak: ' + summary.streak + (summary.streak === 1 ? ' day' : ' days'),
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

function parseMinutes(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value || '');
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
}

function timeAnswer(now) {
  const plans = todayPlans(now);
  const forecast = reviewForecast(now);
  if (!plans.length && !forecast.total) {
    return { ...emptyAnswer(), heading: 'No study time to plan',
      text: 'No planner sessions today and no saved quiz questions yet. Add a session in the planner or ask “Quiz me on …” to start.' };
  }
  const planMinutes = plans.reduce((sum, plan) => {
    const start = parseMinutes(plan.start);
    const end = parseMinutes(plan.end);
    return start !== null && end !== null && end > start ? sum + (end - start) : sum;
  }, 0);
  const lines = [];
  if (plans.length) {
    const done = plans.filter(plan => plan.done).length;
    const duration = planMinutes ? ' · about ' + planMinutes + ' min' : '';
    lines.push('• Today’s plan: ' + plans.length + (plans.length === 1 ? ' session' : ' sessions') +
      (done ? ' (' + done + ' done)' : '') + duration);
    lines.push(plans.map(plan => '– ' + planLine(plan).slice(2)).join('\n'));
  }
  if (!forecast.total) {
    lines.push('• No saved quiz reviews yet. After a session, ask “Quiz me on …” to start review tracking.');
    return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: 'Study time',
      coach: { plans: plans.length, planMinutes, empty: true }, text: lines.join('\n') };
  }
  const { dueNow, days, next, later } = forecast;
  const in7 = dueNow.length + days.reduce((sum, day) => sum + day.items.length, 0);
  lines.push('• Review load: ' + dueNow.length + (dueNow.length === 1 ? ' question' : ' questions') + ' due now · ' +
    in7 + ' within 7 days' + (later.length ? ' · ' + later.length + ' later' : '') + '.');
  if (in7) lines.push('• Estimated review time: about ' + in7 + ' min for the next 7 days — a rough guide at about 1 minute per question.');
  if (dueNow.length) {
    const subject = dueNow[0].subject;
    lines.push('• Start now: ask “Review my due questions” for ' + dueNow.length + ' due ' + (dueNow.length === 1 ? 'question' : 'questions') +
      ' (about ' + dueNow.length + ' min' + (dueNow.length === 1 ? ', ' + subject : '') + ').');
  } else if (days.length) {
    const first = days[0];
    lines.push('• Next review: ' + first.label + ' — ' + first.items[0].subject + ' (' + first.items.length +
      (first.items.length === 1 ? ' question' : ' questions') + ').');
  } else if (next) {
    const wait = Math.max(1, Math.ceil((next.due - (now instanceof Date ? now : new Date(now)).getTime()) / DAY));
    lines.push('• Next review: in ' + wait + (wait === 1 ? ' day' : ' days') + ' — ' + next.subject + '.');
  }
  return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: 'Study time',
    coach: { plans: plans.length, planMinutes, due: dueNow.length, scheduled: in7, subjects: forecast.subjects },
    text: lines.join('\n') };
}

function scheduleAnswer(now) {
  const forecast = reviewForecast(now);
  if (!forecast.total) return { ...emptyAnswer(), heading: 'No reviews scheduled' };
  const { dueNow, days, later, next } = forecast;
  const lines = [];
  if (dueNow.length) {
    lines.push('• Due now — ' + dueNow.length + (dueNow.length === 1 ? ' question' : ' questions') + ': ' +
      dueNow.slice(0, 2).map(item => item.question.replace(/^Fill in the blank · /, '').slice(0, 100) + ' (' + item.subject + ')').join('; '));
  }
  for (const day of days) {
    lines.push('• ' + day.label + ' — ' + day.items.length + (day.items.length === 1 ? ' question' : ' questions') + ': ' +
      day.items.slice(0, 2).map(item => item.question.replace(/^Fill in the blank · /, '').slice(0, 100) + ' (' + item.subject + ')').join('; '));
  }
  if (later.length) lines.push('• Later than 7 days — ' + later.length + (later.length === 1 ? ' question' : ' questions'));
  const step = dueNow.length ? 'Next step: ask “Review my due questions” to clear what is due now.'
    : next ? 'Next step: ask “When is my next review?” for the first scheduled date.'
      : 'Next step: ask “Quiz me on …” to add more questions.';
  const text = [lines.join('\n'), '', step].join('\n');
  return { kind: 'local', label: 'Study', agent: 'study', private: true, sources: [], heading: 'Review schedule',
    coach: { due: dueNow.length, scheduled: forecast.total, subjects: forecast.subjects }, text };
}

export function studyCoachAnswer(text, { now = new Date() } = {}) {
  const request = studyCoachRequest(text);
  if (!request) return null;
  if (request.mode === 'plan') return planAnswer(now);
  if (request.mode === 'time') return timeAnswer(now);
  if (request.mode === 'overview') return overviewAnswer(now);
  if (request.mode === 'subject') return subjectAnswer(request.subject, now);
  if (request.mode === 'streak') return streakAnswer(now);
  if (request.mode === 'schedule') return scheduleAnswer(now);
  return nextReviewAnswer(now);
}
