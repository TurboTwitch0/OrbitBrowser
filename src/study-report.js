import { isWeakItem, loadStudyProgress, reviewForecast, studySummary } from './study-progress.js';

// Weekly study report built only from saved local quiz results. It compares
// this week with the week before. It never invents activity.
const DAY = 86400000;

function dayKey(date) {
  const value = date instanceof Date ? date : new Date(date);
  return [value.getFullYear(), value.getMonth() + 1, value.getDate()].map(part => String(part).padStart(2, '0')).join('-');
}

function addDays(date, offset) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + offset);
}

function rowFor(daily, key) {
  const row = daily[key];
  if (!row || typeof row !== 'object') return { attempts: 0, correct: 0 };
  const attempts = Number.isFinite(row.attempts) && row.attempts > 0 ? Math.floor(row.attempts) : 0;
  const correct = Number.isFinite(row.correct) ? Math.min(Math.max(Math.floor(row.correct), 0), attempts) : 0;
  return { attempts, correct };
}

function accuracyOf(attempts, correct) {
  return attempts ? Math.round(100 * correct / attempts) : 0;
}

function weekWindow(daily, now, endOffset) {
  const days = [];
  for (let offset = 6 + endOffset; offset >= endOffset; offset -= 1) {
    const date = addDays(now, -offset);
    const key = dayKey(date);
    const row = rowFor(daily, key);
    days.push({ key, label: date.toLocaleDateString('en-US', { weekday: 'short' }),
      date, attempts: row.attempts, correct: row.correct, accuracy: accuracyOf(row.attempts, row.correct) });
  }
  const attempts = days.reduce((sum, day) => sum + day.attempts, 0);
  const correct = days.reduce((sum, day) => sum + day.correct, 0);
  return { days, attempts, correct, accuracy: accuracyOf(attempts, correct), activeDays: days.filter(day => day.attempts > 0).length };
}

// Only the days inside the requested window count toward a subject's totals.
function subjectWindow(state, windowResult) {
  const keys = new Set(windowResult.days.map(day => day.key));
  const rows = [];
  for (const bucket of Object.values(state.subjects)) {
    const daily = bucket.daily && typeof bucket.daily === 'object' ? bucket.daily : {};
    let attempts = 0;
    let correct = 0;
    for (const key of keys) {
      const row = daily[key];
      if (!row || typeof row !== 'object') continue;
      const count = Number.isFinite(row.attempts) && row.attempts > 0 ? Math.floor(row.attempts) : 0;
      if (!count) continue;
      attempts += count;
      correct += Number.isFinite(row.correct) ? Math.min(Math.max(Math.floor(row.correct), 0), count) : 0;
    }
    if (!attempts) continue;
    rows.push({ subject: bucket.subject, attempts, correct, accuracy: accuracyOf(attempts, correct),
      weak: Object.values(bucket.questions || {}).filter(isWeakItem).length });
  }
  return rows;
}

/** Real numbers for this week and the week before, from saved quiz answers. */
export function studyWeek(now = new Date(), { range = 'week' } = {}) {
  const date = now instanceof Date ? now : new Date(now);
  const state = loadStudyProgress();
  const daily = state.daily && typeof state.daily === 'object' ? state.daily : {};
  const endOffset = range === 'last' ? 7 : 0;
  const current = weekWindow(daily, date, endOffset);
  const previous = weekWindow(daily, date, endOffset + 7);
  const summary = studySummary(date);
  const subjects = subjectWindow(state, current);
  const byAccuracy = [...subjects].sort((a, b) => b.accuracy - a.accuracy || b.attempts - a.attempts || a.subject.localeCompare(b.subject));
  const best = byAccuracy[0] || null;
  const focus = [...subjects].sort((a, b) => a.accuracy - b.accuracy || b.attempts - a.attempts || a.subject.localeCompare(b.subject))[0] || null;
  const busiest = [...current.days].sort((a, b) => b.attempts - a.attempts)[0] || null;
  const forecast = reviewForecast(date);
  const first = current.days[0]?.date;
  const last = current.days[current.days.length - 1]?.date;
  const span = first && last
    ? first.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' – ' + last.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
    : '';
  return {
    ...current, previous, span,
    change: current.attempts && previous.attempts ? current.accuracy - previous.accuracy : null,
    streak: summary.streak, totalAttempts: summary.attempted,
    best: best ? { subject: best.subject, accuracy: best.accuracy, attempts: best.attempts } : null,
    focus: focus ? { subject: focus.subject, accuracy: focus.accuracy, attempts: focus.attempts, weak: focus.weak } : null,
    busiest: busiest && busiest.attempts ? { label: busiest.label, attempts: busiest.attempts, accuracy: busiest.accuracy } : null,
    due: forecast.dueNow.length, scheduled: forecast.total,
  };
}

const reportCommands = [
  /^(?:how|what) (?:was|is) my (?:study|learning) (?:week|week going)(?: so far)?[?.!]*$/i,
  /^(?:show|give|tell) me (?:my )?(?:study |learning )?week(?:ly)?(?: report| summary| stats)?[?.!]*$/i,
  /^(?:show|tell me|give me|see) (?:me )?(?:my )?(?:weekly |week(?:ly)? )?(?:study |learning )?report(?: for (?:this|last) week)?[?.!]*$/i,
  /^(?:how|what) did i (?:study|learn|do|answer) (?:this|last) week[?.!]*$/i,
  /^how many (?:questions|answers|quizzes) did i (?:study|answer|do|complete) (?:this|last) week[?.!]*$/i,
  /^(?:show|tell me) (?:me )?(?:my )?(?:study )?(?:activity|stats|statistics) (?:for )?(?:this|last) week[?.!]*$/i,
];

export function studyReportRequest(text) {
  if (typeof text !== 'string' || text.length > 160) return null;
  const value = text.trim();
  if (!reportCommands.some(pattern => pattern.test(value))) return null;
  return { range: /\blast week\b/i.test(value) ? 'last' : 'week' };
}

function points(value) {
  if (!value) return '';
  return value > 0 ? ' (' + value + ' points up on the week before)' : ' (' + Math.abs(value) + ' points down on the week before)';
}

function emptyReport(now, range) {
  const forecast = reviewForecast(now);
  const when = range === 'last' ? 'last week' : 'this week';
  return {
    kind: 'local', label: 'Study', agent: 'study', private: true, sources: [],
    heading: 'No study activity ' + when, report: { attempts: 0, range, due: forecast.dueNow.length },
    text: 'No quiz answers are saved for ' + when + ' on this device.' +
      (forecast.dueNow.length ? '\nYou have ' + forecast.dueNow.length + (forecast.dueNow.length === 1 ? ' question' : ' questions') +
        ' due for review now. Ask “Review my due questions” to start.' : '\nAsk “Quiz me on …” to start tracking your week.'),
  };
}

export function studyReportAnswer(text, { now = new Date() } = {}) {
  const request = studyReportRequest(text);
  if (!request) return null;
  const date = now instanceof Date ? now : new Date(now);
  const week = studyWeek(date, { range: request.range });
  if (!week.attempts) return emptyReport(date, request.range);
  const when = request.range === 'last' ? 'Last week' : 'This week';
  const lines = [
    '• ' + week.attempts + (week.attempts === 1 ? ' answer' : ' answers') + ' · ' + week.accuracy + '% correct' + points(week.change),
    '• Studied on ' + week.activeDays + ' of 7 days' + (week.streak ? ' · current streak ' + week.streak + (week.streak === 1 ? ' day' : ' days') : ''),
  ];
  if (week.busiest) {
    lines.push('• Best day: ' + week.busiest.label + ' — ' + week.busiest.attempts +
      (week.busiest.attempts === 1 ? ' answer' : ' answers') + ' at ' + week.busiest.accuracy + '%');
  }
  if (week.best) lines.push('• Strongest subject: ' + week.best.subject + ' — ' + week.best.accuracy + '% across ' + week.best.attempts + (week.best.attempts === 1 ? ' answer' : ' answers'));
  if (week.focus) lines.push('• Focus next: ' + week.focus.subject + ' — ' + week.focus.accuracy + '% across ' + week.focus.attempts + (week.focus.attempts === 1 ? ' answer' : ' answers'));
  lines.push('• Reviews: ' + week.due + (week.due === 1 ? ' due now' : ' due now') + ' · ' + week.scheduled + ' scheduled in total');
  const step = week.due ? 'Next step: ask “Review my due questions” to clear what is due now.'
    : week.focus ? 'Next step: ask “Quiz me on ' + week.focus.subject + '” to lift your weakest subject.'
      : 'Next step: ask “Quiz me on …” to keep the week going.';
  lines.push('', step);
  return {
    kind: 'local', label: 'Study', agent: 'study', private: true, sources: [],
    heading: when + ' in study' + (week.span ? ' · ' + week.span : ''),
    report: { attempts: week.attempts, accuracy: week.accuracy, change: week.change, activeDays: week.activeDays, range: request.range,
      due: week.due, subject: week.focus?.subject || week.best?.subject || '' },
    text: lines.join('\n'),
  };
}
