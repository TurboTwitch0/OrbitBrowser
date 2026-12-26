import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GOALS_KEY, EXAMS_KEY, ACHIEVEMENTS_KEY, TEACH_KEY,
  learningSnapshot, masteryRows, weaknesses, adaptivePath, revisionRecommendations,
  suggestSchedule, flashcardDeck, gradeFlashcard, examPlan, saveGoals, goalProgress,
  saveExam, removeExam, countdowns, achievements, buildTeachLesson, checkTeachAnswer,
  activitySeries,
} from '../src/learning.js';
import { saveTeachSession, teachSummary } from '../src/learning.js';
import { clearStudyProgress, recordAttempt, subjectProgress } from '../src/study-progress.js';
import { learningCommand } from '../src/learning-commands.js';

const store = new Map();
function useStorage(t) {
  store.clear();
  globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: key => store.delete(key) };
  clearStudyProgress();
  t.after(() => { delete globalThis.localStorage; });
}

const NOW = new Date(2026, 11, 21, 12, 0, 0);
const SOURCE = { id: 's1', title: 'Cells', url: 'https://en.wikipedia.org/wiki/Cell', excerpt: 'The cell is the basic structural unit of life. Cells contain a nucleus that stores genetic material.' };

test('empty record produces honest empty learning data', (t) => {
  useStorage(t);
  const snap = learningSnapshot({ now: NOW });
  assert.equal(snap.attempted, 0);
  assert.equal(snap.subjects.length, 0);
  assert.match(snap.caveat, /No quiz answers are saved/);
  assert.equal(snap.goals.goals.set, false);
  assert.equal(snap.goals.today.percent, 0);
  assert.equal(snap.recommendations.length, 0);
  assert.equal(snap.weaknesses.length, 0);
  assert.ok(snap.achievements.every(item => !item.unlocked));
  assert.equal(adaptivePath('biology', { now: NOW }).steps[0].reason, 'No answers are recorded yet.');
  assert.equal(suggestSchedule({ minutes: 20, now: NOW }).ok, false);
  assert.equal(examPlan({ now: NOW }).ok, false);
  assert.equal(flashcardDeck({ now: NOW }).ok, false);
  assert.equal(store.get(ACHIEVEMENTS_KEY), undefined);
  for (const row of activitySeries({ now: NOW })) assert.equal(row.attempts, 0);
});

test('mastery, weaknesses and analytics use only recorded answers', (t) => {
  useStorage(t);
  const q = (n) => 'Fill in the blank · The cell part ' + n + ' ____ works.';
  for (let i = 0; i < 6; i += 1) recordAttempt({ subject: 'Biology', question: q(1), answer: 'The cell part one works.', correct: i < 4, now: NOW });
  recordAttempt({ subject: 'Biology', question: q(2), answer: 'The cell part two works.', correct: true, now: NOW });
  recordAttempt({ subject: 'History', question: 'Fill in the blank · Rome ____ founded.', answer: 'Rome was founded.', correct: true, now: NOW });
  const rows = masteryRows({ now: NOW });
  assert.equal(rows.length, 2);
  const biology = rows.find(row => row.subject === 'Biology');
  assert.equal(biology.attempts, 7);
  assert.equal(biology.correct, 5);
  assert.equal(biology.accuracy, Math.round(100 * 5 / 7));
  assert.equal(biology.weak, 1);
  assert.equal(biology.level.key, 'building');
  assert.match(biology.level.note, /7 answers/);
  const weak = weaknesses({ now: NOW });
  assert.equal(weak.length, 1);
  assert.equal(weak[0].wrong, 2);
  assert.equal(weak[0].subject, 'Biology');
  const recs = revisionRecommendations({ now: NOW });
  assert.equal(recs[0].subject, 'Biology');
  assert.match(recs[0].detail, /Based on 7 recorded answers/);
  // Correcting the missed question clears it from weakness detection.
  recordAttempt({ subject: 'Biology', question: q(1), answer: 'The cell part one works.', correct: true, now: NOW });
  assert.equal(weaknesses({ now: NOW }).length, 0);
  const path = adaptivePath('Biology', { now: NOW });
  assert.ok(path.steps.length > 0);
  assert.ok(path.steps.every(step => typeof step.reason === 'string' && step.reason.length > 0));
});

test('goals and countdowns reflect saved data and real days left', (t) => {
  useStorage(t);
  assert.equal(saveGoals({ daily: 3 }).ok, false);
  assert.equal(saveGoals({ daily: 3, weekly: 10 }, { now: NOW }).ok, true);
  for (let i = 0; i < 4; i += 1) recordAttempt({ subject: 'Biology', question: 'Q' + i + ' ____ end.', answer: 'Q' + i + ' end.', correct: i < 3, now: NOW });
  const goal = goalProgress({ now: NOW });
  assert.equal(goal.today.attempts, 4);
  assert.equal(goal.today.target, 3);
  assert.equal(goal.today.met, true);
  assert.equal(goal.today.percent, 100);
  assert.equal(goal.week.attempts, 4);
  assert.equal(goal.week.percent, 40);
  assert.equal(goal.week.met, false);
  const bad = saveExam({ title: 'Biology', date: 'not-a-date' });
  assert.equal(bad.ok, false);
  const saved = saveExam({ title: 'Biology mock', date: '2026-12-31', subject: 'Biology' }, { now: NOW });
  assert.equal(saved.ok, true);
  const rows = countdowns({ now: NOW });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].daysLeft, 10);
  assert.equal(rows[0].workload.weak, 1);
  assert.match(rows[0].pace, /questions per day/);
  saveExam({ title: 'Past exam', date: '2026-12-01' }, { now: NOW });
  assert.equal(countdowns({ now: NOW }).find(row => row.title === 'Past exam').passed, true);
  removeExam(saved.exam.id);
  assert.equal(countdowns({ now: NOW }).length, 1);
  assert.ok(store.get(EXAMS_KEY));
  assert.ok(store.get(GOALS_KEY));
});

test('schedule fits the available time and comes from real workload', (t) => {
  useStorage(t);
  for (const subject of ['Biology', 'History']) {
    for (let i = 0; i < 4; i += 1) recordAttempt({ subject, question: subject + ' Q' + i + ' ____ end.', answer: subject + ' Q' + i + ' end.', correct: false, now: NOW });
  }
  const built = suggestSchedule({ minutes: 20, days: 3, now: NOW });
  assert.equal(built.ok, true);
  assert.ok(built.plan.every(day => day.minutes <= 20));
  assert.ok(built.plan[0].blocks.length > 0);
  assert.ok(built.plan.flatMap(day => day.blocks).every(block => block.command && block.subject));
  assert.equal(built.plan.length, 3);
});

test('flashcards come from saved questions and grading saves real attempts', (t) => {
  useStorage(t);
  recordAttempt({ subject: 'Biology', question: 'Fill in the blank · The ____ stores DNA.', answer: 'The nucleus stores DNA.', correct: false, now: NOW });
  recordAttempt({ subject: 'History', question: 'Fill in the blank · Rome was ____ in 753 BC.', answer: 'Rome was founded in 753 BC.', correct: true, now: NOW });
  const deck = flashcardDeck({ now: NOW });
  assert.equal(deck.ok, true);
  assert.equal(deck.cards.length, 2);
  assert.equal(deck.cards[0].subject, 'Biology', 'missed card comes first');
  assert.equal(deck.cards[0].answer, 'nucleus');
  assert.equal(deck.cards[1].answer, 'founded');
  gradeFlashcard(deck.cards[0], true, { now: NOW });
  const biology = subjectProgress('Biology');
  const item = Object.values(biology.questions)[0];
  assert.equal(item.attempts, 2);
  assert.equal(item.correct, 1);
  assert.ok(item.due > NOW.getTime(), 'correct grade schedules the next review later');
  assert.equal(flashcardDeck({ subject: 'Chemistry', now: NOW }).ok, false);
});

test('exam plans use configurable difficulty and only saved material', (t) => {
  useStorage(t);
  assert.equal(examPlan({ subject: 'Biology', now: NOW }).ok, false);
  for (let i = 0; i < 7; i += 1) recordAttempt({ subject: 'Biology', question: 'Fill in the blank · Cell part ' + i + ' is ____.', answer: 'Cell part ' + i + ' is here.', correct: true, now: NOW });
  const easy = examPlan({ subject: 'Biology', difficulty: 'easy', count: 5, now: NOW });
  assert.equal(easy.ok, true);
  assert.equal(easy.mode, 'multiple');
  assert.equal(easy.count, 5);
  assert.equal(examPlan({ subject: 'Biology', difficulty: 'challenge', count: 10, now: NOW }).mode, 'written');
  assert.equal(examPlan({ difficulty: 'standard', count: 99, now: NOW }).count, 7);
  assert.ok(easy.questions.every(item => item.subject === 'Biology' && item.question && item.answer));
});

test('achievements unlock only when evidence exists and keep the real date', (t) => {
  useStorage(t);
  const empty = achievements({ now: NOW });
  assert.ok(empty.every(item => !item.unlocked));
  recordAttempt({ subject: 'Biology', question: 'Fill in the blank · A ____ is alive.', answer: 'A cell is alive.', correct: true, now: NOW });
  const after = achievements({ now: NOW });
  const first = after.find(item => item.id === 'first-answer');
  assert.equal(first.unlocked, true);
  assert.equal(first.at, NOW.getTime());
  assert.equal(after.find(item => item.id === 'ten-answers').unlocked, false);
  assert.equal(after.find(item => item.id === 'ten-answers').value, 1);
  const later = new Date(NOW.getTime() + 86400000);
  assert.equal(achievements({ now: later }).find(item => item.id === 'first-answer').at, NOW.getTime());
});

test('Teach Me explains progressively, checks understanding and adapts', (t) => {
  useStorage(t);
  const built = buildTeachLesson({ subject: 'Cell biology', sources: [{ ...SOURCE, excerpt: SOURCE.excerpt + ' Mitochondria release energy for the cell through respiration.' }], now: NOW });
  assert.equal(built.ok, true);
  let lesson = built.lesson;
  assert.equal(lesson.steps.length, 3);
  assert.equal(lesson.done, false);
  assert.equal(lesson.index, 0);
  assert.ok(lesson.steps.every(step => step.check.question.includes('____')));
  assert.ok(lesson.steps.every(step => step.source.url === SOURCE.url));
  saveTeachSession(lesson);
  assert.ok(store.get(TEACH_KEY));
  const first = lesson.steps[0];
  // Wrong first try: a hint, the step stays, and a real wrong answer is saved.
  const wrong = checkTeachAnswer(lesson, 'banana', { now: NOW });
  assert.equal(wrong.correct, false);
  assert.equal(wrong.lesson.index, 0);
  assert.match(wrong.message, /hint/i);
  assert.equal(subjectProgress('Cell biology').attempts, 1);
  // Second wrong try reveals the answer and moves on.
  const second = checkTeachAnswer(wrong.lesson, 'banana', { now: NOW });
  assert.equal(second.revealed, true);
  assert.equal(second.lesson.index, 1);
  assert.match(second.message, /The answer is/);
  // Correct answer moves forward and records a correct attempt.
  lesson = second.lesson;
  const check = checkTeachAnswer(lesson, lesson.steps[1].check.answer, { now: NOW });
  assert.equal(check.correct, true);
  assert.equal(check.lesson.index, 2);
  const last = checkTeachAnswer(check.lesson, check.lesson.steps[2].check.answer, { now: NOW });
  assert.equal(last.lesson.done, true);
  const progress = subjectProgress('Cell biology');
  assert.equal(progress.attempts, 4);
  assert.equal(progress.correct, 2);
  assert.match(teachSummary(last.lesson), /4 checks with 2 correct/);
  assert.equal(buildTeachLesson({ subject: 'Nothing', sources: [] }).ok, false);
});

test('learning commands create real panels and honest errors', (t) => {
  useStorage(t);
  const empty = learningCommand('Show my learning dashboard', { now: NOW });
  assert.equal(empty.kind, 'learning');
  assert.equal(empty.learning.attempted, 0);
  const noCards = learningCommand('Show my flashcards', { now: NOW });
  assert.equal(noCards.kind, 'local');
  assert.match(noCards.text, /Take a quiz first/);
  const noExam = learningCommand('Practice exam on biology hard 5 questions', { now: NOW });
  assert.equal(noExam.kind, 'local');
  for (let i = 0; i < 6; i += 1) recordAttempt({ subject: 'Biology', question: 'Fill in the blank · Organelle ' + i + ' is ____.', answer: 'Organelle ' + i + ' is here.', correct: i < 4, now: NOW });
  assert.equal(learningCommand('Show my flashcards on biology', { now: NOW }).kind, 'flashcards');
  const exam = learningCommand('Practice exam on biology hard 5 questions', { now: NOW });
  assert.equal(exam.kind, 'exam');
  assert.equal(exam.exam.difficulty, 'challenge');
  assert.equal(exam.exam.count, 5);
  const flash = learningCommand('Start a 20 minute study schedule over 2 days', { now: NOW });
  assert.equal(flash.kind, 'learning');
  assert.equal(flash.schedule.plan.length, 2);
  assert.ok(flash.schedule.plan.every(day => day.minutes <= 20));
  assert.equal(learningCommand('Set daily goal to 8 questions', { now: NOW }).kind, 'learning');
  assert.equal(goalProgress({ now: NOW }).goals.daily, 8);
  const addExam = learningCommand('Add exam countdown for Biology on 2026-12-30', { now: NOW });
  assert.equal(addExam.kind, 'learning');
  assert.equal(addExam.learning.exams[0].daysLeft, 9);
  const path = learningCommand('Build a learning path for Biology', { now: NOW });
  assert.equal(path.kind, 'learning');
  assert.equal(path.path.subject, 'Biology');
  assert.ok(path.path.steps.length > 0);
  const teach = learningCommand('Teach me Biology', { now: NOW, previousSources: [SOURCE] });
  assert.equal(teach.kind, 'teach');
  assert.ok(teach.teach.steps.length >= 2);
  assert.equal(learningCommand('What is the capital of France?', { now: NOW }), null);
});

test('real missing-word attempts and full-sentence grades both create playable exams and flashcards', async t => {
  useStorage(t);
  const { practiceCards } = await import('../src/recall-card.js');
  const { toQuestion } = await import('../src/review-session.js');
  const one = { subject: 'Evaporation', question: 'Fill in the blank · At the ____ of a liquid.', answer: 'surface' };
  const two = { subject: 'Evaporation', question: 'Fill in the blank · Water becomes ____.', answer: 'Water becomes vapor.' };
  for (const item of [one, two]) assert.ok(recordAttempt(item).saved);
  const plan = examPlan({ subject: 'Evaporation' });
  assert.equal(plan.ok, true);
  assert.deepEqual(practiceCards(plan.questions).map(card => card.missing).sort(), ['surface', 'vapor']);
  assert.equal(toQuestion(one).answer, 'At the surface of a liquid.');
  assert.equal(toQuestion(two).answer, 'Water becomes vapor.');
  assert.equal(toQuestion({ question: '____ and ____', answer: 'a' }), null);
  const deck = flashcardDeck({ subject: 'Evaporation' });
  for (const card of deck.cards) {
    assert.ok(card.context.endsWith('.'));
    assert.ok(gradeFlashcard(card, true).ok);
  }
  assert.equal(subjectProgress('Evaporation').attempts, 4);
  assert.deepEqual(practiceCards(examPlan({}).questions).map(card => card.missing).sort(), ['surface', 'vapor']);
});

test('teaching grades complete answers and reports write failures for each learning mode', t => {
  useStorage(t);
  const { lesson } = buildTeachLesson({ subject: 'Cells', sources: [SOURCE] });
  const step = lesson.steps[0];
  const answer = step.check.answer;
  assert.equal(checkTeachAnswer(lesson, 'not ' + answer).correct, false);
  assert.equal(checkTeachAnswer(lesson, 'pre' + answer + 'x').correct, false);
  assert.equal(checkTeachAnswer(lesson, 'The answer is "' + answer.toUpperCase() + '".').correct, true);
  const { attempts } = subjectProgress('Cells');
  globalThis.localStorage.setItem = () => { throw new Error('Quota exceeded'); };
  assert.equal(checkTeachAnswer(lesson, answer).lesson.unsaved, 1);
  assert.equal(gradeFlashcard(flashcardDeck({}).cards[0], true).ok, false);
  assert.equal(recordAttempt({ subject: 'Cells', question: step.check.question, answer, correct: true }).saved, false);
  assert.equal(subjectProgress('Cells').attempts, attempts);
});

test('study progress isolates non-Latin names and inherited keys, and preserves unreadable records', t => {
  useStorage(t);
  const attempt = { question: 'Fill in the blank · Plants make ____.', answer: 'sugars', correct: true };
  const key = 'orbit.study-progress.v1';
  for (const subject of ['constructor', '数学', '天文', 'General']) {
    assert.equal(subjectProgress(subject).attempts, 0, subject);
    assert.ok(recordAttempt({ ...attempt, subject }).saved);
    assert.equal(subjectProgress(subject).attempts, 1);
  }
  assert.equal(learningSnapshot().attempted, 4);
  const saved = store.get(key);
  assert.equal(Object.hasOwn(Object.prototype, 'questions'), false);
  for (const bad of ['{unreadable', '{"version":5,"subjects":{}}', JSON.stringify({ version: 1, subjects: { bad: { questions: [] } } })]) {
    store.set(key, bad);
    assert.equal(recordAttempt(attempt).saved, false);
    assert.equal(store.get(key), bad);
  }
  store.set(key, saved);
  globalThis.localStorage.getItem = () => { throw new Error('No read access'); };
  assert.equal(recordAttempt(attempt).saved, false);
  assert.equal(store.get(key), saved);
});

test('old sets longer than eighty subjects survive adding the next answer', t => {
  useStorage(t);
  const subjects = Object.fromEntries(Array.from({ length: 92 }, (_, i) => ['topic-' + i,
    { subject: 'Topic ' + i, attempts: 1, correct: 1, questions: { old: { question: 'In ____', answer: 'orbit', attempts: 1 } } }]));
  store.set('orbit.study-progress.v1', JSON.stringify({ version: 1, subjects, attempts: 92, correct: 92 }));
  assert.ok(recordAttempt({ subject: 'Topic 91', question: 'A ____', answer: 'star' }).saved);
  assert.equal(subjectProgress('Topic 91').attempts, 2);
  assert.equal(subjectProgress('Topic 0').attempts, 1);
  assert.equal(Object.keys(JSON.parse(store.get('orbit.study-progress.v1')).subjects).length, 92);
});
