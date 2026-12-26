import { matchingLessonSources } from './lesson-sources.js';
import {
  learningSnapshot, flashcardDeck, examPlan, adaptivePath, revisionRecommendations, suggestSchedule,
  saveGoals, goalProgress, countdowns, saveExam, removeExam, saveTeachSession, buildTeachLesson,
} from './learning.js';

// Local learning commands for Ask Turbo AI. They read saved quiz data on this
// device only and never call a model.

const clean = (value, limit = 120) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit);
const tidy = value => clean(value, 100).replace(/[?.!]+$/, '').trim();

function snapshotText(snapshot) {
  if (!snapshot.attempted) return 'No quiz answers are saved on this device yet. Start a quiz or Teach Me to create the first record.';
  const rows = snapshot.subjects.slice(0, 5).map(row =>
    '• ' + row.subject + ' — ' + row.accuracy + '% correct across ' + row.attempts + ' answers · ' + row.level.label);
  return [snapshot.caveat, '', ...rows,
    '', 'Due for review: ' + snapshot.due + ' · Missed questions: ' + snapshot.weakCount,
    'Streak: ' + snapshot.streak + ' days · Active days: ' + snapshot.activeDays].join('\n');
}

function learningResult(snapshot, extra = {}, heading = 'Learning dashboard') {
  return { kind: 'learning', label: 'Orbit Study', agent: 'study', private: true, sources: [],
    heading, learning: snapshot, text: snapshotText(snapshot), ...extra };
}

const dashboardPatterns = [
  /^(?:show|open|view|display|see)(?: me)?(?: my)? (?:learning|study) (?:dashboard|overview|home)[?.!]*$/i,
  /^(?:learning|study) (?:dashboard|overview)[?.!]*$/i,
  /^(?:show|open|view|display)(?: me)?(?: my)? (?:subject )?mastery(?: dashboard)?[?.!]*$/i,
  /^(?:show|tell me about|what are)(?: me)?(?: my)? (?:learning |study )?(?:progress|achievements|badges|goals)(?: dashboard)?[?.!]*$/i,
  /^(?:how am i doing|how is my study going)[?.!]*$/i,
  /^(?:what are|show) my (?:weak|weakest) (?:subjects?|areas?|topics?)[?.!]*$/i,
];

const flashcardPattern = /^(?:show|open|start|review|make|create|give me)?(?:\s+me)?(?:\s+(?:a|an))?\s*(?:round of\s+)?(?:my\s+)?flash\s?cards?(?:\s+deck)?(?:\s+(?:on|about|for|from)\s+(.+?))?[?.!]*$/i;
const examCountdownShow = /^(?:show|list|what are|when are)(?: me)?(?: my)? (?:exam )?countdowns?[?.!]*$|^(?:show|list)(?: me)?(?: my)? (?:upcoming )?exams?[?.!]*$/i;
const addExamPattern = /^(?:add|set|create)(?: an?)? (?:exam )?countdown(?: for| on)?\s+(.+?)\s+on\s+(\d{4}-\d{2}-\d{2})[?.!]*$/i;
const addExamShort = /^(?:add|set|create)(?: an?)? exam(?: countdown)?:?\s+(.+?)\s+(?:on|at)\s+(\d{4}-\d{2}-\d{2})[?.!]*$/i;
const goalPattern = /^set(?: my)? (daily|weekly) (?:study )?goal(?: to| at| of)?\s+(\d{1,4})(?: questions?)?[?.!]*$/i;
const examPattern = /^(?:(?:make|create|start|build|give me|take)(?:\s+me)?(?:\s+(?:a|an))?\s+)?(?:practice\s+|mock\s+)?exam(?:\s+(?:on|about|for)\s+(.+?))?(?:\s+(easy|standard|hard|challenge))?(?:\s+(?:with\s+)?(\d{1,2})\s+questions?)?[?.!]*$/i;
const pathPattern = /^(?:build|make|create|show|give me)(?: me)?(?: a| an)? (?:adaptive |learning )?(?:path|plan)(?: for| on| to learn)?\s+(.+?)[?.!]*$/i;
const revisionPattern = /^(?:make|build|give me|show|what should i (?:revise|review|study))(?: me)?(?: a| an)? (?:revision|study|learning) (?:plan|recommendations?|next steps?)(?: for (.+?))?[?.!]*$/i;
const schedulePattern = /^(?:make|build|plan|create|show|start)(?:\s+me)?(?:\s+(?:a|an))?(?:\s+(\d{1,3})\s*(?:minutes?|min))?\s+(?:study\s+)?schedule(?:\s+(?:for|with)\s+(\d{1,3})\s*(?:minutes?|min))?(?:\s+(?:over|across|for)\s+(\d{1,2})\s+days?)?[?.!]*$/i;
const minutesPattern = /^i have (\d{1,3}) ?(?:minutes?|min)(?: a day| today| each day)?(?: to (?:study|revise|review))?[?.!]*$/i;

function parseExam(question) {
  const match = examPattern.exec(question);
  if (!match) return null;
  // "Exam on biology" is a request; "exam countdown" belongs to the countdown commands.
  const subject = tidy(match[1]);
  const difficulty = (match[2] || '').toLowerCase();
  const count = Number(match[3]) || 10;
  return { subject, difficulty: difficulty === 'hard' ? 'challenge' : difficulty || 'standard', count };
}

export function learningCommand(text, { now = new Date(), previousSources = [] } = {}) {
  if (typeof text !== 'string') return null;
  const question = text.trim();
  if (!question || question.length > 200) return null;

  // Teach Me uses passages from an earlier result when they exist. A topic
  // without passages goes to the Teach workflow, which looks it up first.
  const teach = /^teach me(?: about| on)?\s+(.+?)[?.!]*$/i.exec(question);
  if (teach) {
    const subject = tidy(teach[1]);
    const sources = matchingLessonSources(subject, previousSources)
      .filter(source => typeof source?.excerpt === 'string' && source.excerpt.length >= 60)
      .slice(0, 3)
      .map(source => ({ title: clean(source.title, 160), url: source.url, excerpt: source.excerpt }));
    if (!sources.length) return null;
    const built = buildTeachLesson({ subject, sources, now });
    if (!built.ok) return { kind: 'local', label: 'Orbit Study', agent: 'study', private: true, sources: [],
      heading: 'Teach Me · ' + subject, text: built.error };
    saveTeachSession(built.lesson);
    return { kind: 'teach', label: 'Orbit Teacher', agent: 'study', private: true, sources,
      heading: 'Teach Me · ' + subject, teach: built.lesson,
      text: built.lesson.intro + ' Each check helps schedule your review on this device.' };
  }

  if (dashboardPatterns.some(pattern => pattern.test(question))) {
    return learningResult(learningSnapshot({ now }));
  }

  const flash = flashcardPattern.exec(question);
  if (flash && /flash/i.test(question)) {
    const subject = tidy(flash[1]);
    const deck = flashcardDeck({ subject, now });
    if (!deck.ok) return { kind: 'local', label: 'Orbit Study', agent: 'study', private: true, sources: [],
      heading: 'Flashcards', text: deck.error };
    return { kind: 'flashcards', label: 'Orbit Study', agent: 'study', private: true, sources: [],
      heading: 'Flashcards · ' + deck.subject, flashcards: deck,
      text: deck.cards.length + ' cards from your saved questions, ordered by the review schedule. Grade each card: “Got it” saves a correct answer and pushes the next review later.' };
  }

  const counts = examCountdownShow.test(question);
  const addExam = addExamShort.exec(question) || addExamPattern.exec(question);
  if (addExam) {
    const date = /(\d{4}-\d{2}-\d{2})/.exec(question)?.[1] || '';
    const title = tidy(addExam[1]).replace(/\s+(?:on|at)$/i, '');
    const saved = saveExam({ title, date, subject: title }, { now });
    if (!saved.ok) return { kind: 'local', label: 'Orbit Study', agent: 'study', private: true, sources: [],
      heading: 'Exam countdown', text: saved.error };
    return learningResult(learningSnapshot({ now }), { notice: 'Saved the countdown for ' + saved.exam.title + '.' }, 'Exam countdowns');
  }
  if (counts) {
    const rows = countdowns({ now });
    const snapshot = learningSnapshot({ now });
    if (!rows.length) {
      return learningResult(snapshot, { notice: 'No exam countdowns are saved. Add one with “Add exam countdown for Biology on 2027-03-15".' }, 'Exam countdowns');
    }
    return learningResult(snapshot, {}, 'Exam countdowns');
  }

  const goal = goalPattern.exec(question);
  if (goal) {
    const current = goalProgress({ now });
    const daily = goal[1].toLowerCase() === 'daily' ? Number(goal[2]) : current.goals.daily || current.suggestions.daily;
    const weekly = goal[1].toLowerCase() === 'weekly' ? Number(goal[2]) : current.goals.weekly || current.suggestions.weekly;
    const saved = saveGoals({ daily, weekly }, { now });
    if (!saved.ok) return { kind: 'local', label: 'Orbit Study', agent: 'study', private: true, sources: [],
      heading: 'Study goals', text: 'This browser could not save the goal. Check site storage and try again.' };
    return learningResult(learningSnapshot({ now }), { notice: 'Saved the ' + goal[1].toLowerCase() + ' goal: ' + goal[2] + ' questions.' }, 'Study goals');
  }

  const exam = parseExam(question);
  if (exam) {
    const plan = examPlan({ subject: exam.subject, difficulty: exam.difficulty, count: exam.count, now });
    if (!plan.ok) return { kind: 'local', label: 'Orbit Study', agent: 'study', private: true, sources: [],
      heading: 'Practice exam', text: plan.error };
    return { kind: 'exam', label: 'Orbit Study', agent: 'study', private: true, sources: [],
      heading: 'Practice exam · ' + plan.subject, exam: plan,
      text: plan.count + ' questions at the ' + plan.difficulty + ' level from your saved material. Change the difficulty or count before you start.' };
  }

  const path = pathPattern.exec(question);
  if (path && /(?:path|learning|adaptive)/i.test(question)) {
    const subject = tidy(path[1]);
    const built = adaptivePath(subject, { now });
    if (!built.ok) return { kind: 'local', label: 'Orbit Study', agent: 'study', private: true, sources: [],
      heading: 'Learning path', text: built.error };
    return learningResult(learningSnapshot({ now }), { path: built }, 'Learning path · ' + built.subject);
  }

  if (revisionPattern.test(question)) {
    const subjectMatch = /(?:for|on)\s+(.+?)[?.!]*$/i.exec(question);
    const subject = subjectMatch ? tidy(subjectMatch[1]) : '';
    const recommendations = revisionRecommendations({ now, subject, limit: 6 });
    const snapshot = learningSnapshot({ now });
    return learningResult(snapshot, { recommendations },
      subject ? 'Revision plan · ' + subject : 'Revision plan');
  }

  const schedule = schedulePattern.exec(question);
  const minutes = schedule ? Number(schedule[1] || schedule[2]) || 25 : minutesPattern.exec(question) ? Number(minutesPattern.exec(question)[1]) : 0;
  if (schedule || minutes) {
    const days = schedule && schedule[3] ? Number(schedule[3]) : 3;
    const built = suggestSchedule({ minutes: minutes || 25, days, now });
    const snapshot = learningSnapshot({ now });
    if (!built.ok) return learningResult(snapshot, { notice: built.error }, 'Study schedule');
    return learningResult(snapshot, { schedule: built }, 'Study schedule');
  }

  return null;
}

/** True when a command changes saved learning data, so the dashboard can refresh. */
export function learningCommandChanges(question) {
  return Boolean(goalPattern.test(String(question || '')) || addExamShort.test(String(question || '')) || addExamPattern.test(String(question || '')));
}

export { removeExam };
