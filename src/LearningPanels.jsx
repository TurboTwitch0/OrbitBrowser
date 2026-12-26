import React, { useEffect, useId, useMemo, useState } from 'react';
import { Practice, practiceCards } from './Practice.jsx';
import { hasChoices } from './exam.js';
import {
  learningSnapshot, goalProgress, saveGoals, saveExam, removeExam, countdowns,
  adaptivePath, suggestSchedule, examPlan, flashcardDeck, gradeFlashcard,
  checkTeachAnswer, saveTeachSession, teachSummary, DIFFICULTIES,
} from './learning.js';
import './learning.css';

// Panels for the personalized learning features. They render only saved data
// and pass every action back to the dashboard as a normal question.

const pct = value => Math.max(0, Math.min(100, Math.round(value || 0)));
const dayName = value => new Date(String(value).slice(0, 10) + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function Follow({ command, children, onFollowUp, className = '' }) {
  if (typeof onFollowUp !== 'function' || !command) return null;
  return <button type="button" className={'or-learn-btn ' + className} onClick={() => onFollowUp({ question: command })}>{children}</button>;
}

function Section({ title, meta, children, className = '' }) {
  return <section className={'or-learn-section ' + className}>
    <div className="or-learn-head"><h3>{title}</h3>{meta && <span>{meta}</span>}</div>
    {children}
  </section>;
}

function GoalCard({ data, onRefresh }) {
  const goals = data.goals;
  const [daily, setDaily] = useState(goals.goals.daily || goals.suggestions.daily);
  const [weekly, setWeekly] = useState(goals.goals.weekly || goals.suggestions.weekly);
  const [message, setMessage] = useState('');
  function submit(event) {
    event.preventDefault();
    const saved = saveGoals({ daily: Number(daily), weekly: Number(weekly) });
    if (!saved.ok) { setMessage('This browser could not save the goal. Check site storage.'); return; }
    setMessage('Goal saved. Progress counts only real answers.');
    onRefresh();
  }
  return <Section title="Study goals" meta={goals.goals.set ? 'Saved on this device' : 'Not set yet'}>
    {goals.goals.set ? <div className="or-learn-goals">
      <div>
        <span>Daily</span>
        <strong>{goals.today.attempts} / {goals.today.target}</strong>
        <div className="or-learn-bar"><i style={{ width: pct(goals.today.percent) + '%' }} /></div>
        <small>{goals.today.met ? 'Met today.' : goals.today.target - goals.today.attempts + ' more answers today.'} · {goals.today.correct} correct</small>
      </div>
      <div>
        <span>This week</span>
        <strong>{goals.week.attempts} / {goals.week.target}</strong>
        <div className="or-learn-bar"><i style={{ width: pct(goals.week.percent) + '%' }} /></div>
        <small>{goals.week.met ? 'Weekly goal met.' : goals.week.target - goals.week.attempts + ' more answers this week.'} · {goals.week.correct} correct</small>
      </div>
    </div> : <p className="or-learn-muted">Set a target to track it. Suggestion: {goals.suggestions.daily} a day and {goals.suggestions.weekly} a week. {goals.suggestions.basis}</p>}
    <form className="or-learn-form" onSubmit={submit}>
      <label>Daily answers<input type="number" min="1" max="200" value={daily} onChange={event => setDaily(event.target.value)} /></label>
      <label>Weekly answers<input type="number" min="1" max="1000" value={weekly} onChange={event => setWeekly(event.target.value)} /></label>
      <button type="submit" className="or-learn-btn">{goals.goals.set ? 'Update goals' : 'Set goals'}</button>
    </form>
    {message && <p className="or-learn-status" role="status">{message}</p>}
  </Section>;
}

function CountdownCard({ data, onRefresh }) {
  const rows = data.exams;
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  function add(event) {
    event.preventDefault();
    const saved = saveExam({ title, date, subject });
    if (!saved.ok) { setMessage(saved.error); return; }
    setTitle(''); setDate(''); setSubject(''); setMessage('Countdown saved.');
    onRefresh();
  }
  return <Section title="Exam countdowns" meta={rows.length ? rows.length + (rows.length === 1 ? ' exam' : ' exams') : 'None saved'}>
    {rows.length ? <ul className="or-learn-exams">
      {rows.map(exam => <li key={exam.id} data-past={exam.passed ? 'true' : undefined}>
        <div><strong>{exam.title}</strong><small>{dayName(exam.date)}{exam.subject ? ' · ' + exam.subject : ''}</small></div>
        <span className="or-learn-days">{exam.passed ? 'Passed' : exam.daysLeft + (exam.daysLeft === 1 ? ' day' : ' days')}</span>
        {exam.pace && <p>{exam.pace} Based on {exam.workload.due} due and {exam.workload.weak} missed questions in {exam.subject || 'this subject'}.</p>}
        <button type="button" className="or-learn-link" onClick={() => { removeExam(exam.id); onRefresh(); }}>Remove</button>
      </li>)}
    </ul> : <p className="or-learn-muted">No exam dates are saved. Add one to see the real days left and the current workload.</p>}
    <form className="or-learn-form" onSubmit={add}>
      <label>Exam name<input value={title} maxLength={80} placeholder="Biology mock" onChange={event => setTitle(event.target.value)} /></label>
      <label>Date<input type="date" value={date} onChange={event => setDate(event.target.value)} /></label>
      <label>Subject<input value={subject} maxLength={80} placeholder="Biology" onChange={event => setSubject(event.target.value)} /></label>
      <button type="submit" className="or-learn-btn" disabled={!title.trim() || !date}>Add countdown</button>
    </form>
    {message && <p className="or-learn-status" role="status">{message}</p>}
  </Section>;
}

function ActivityChart({ series }) {
  const max = Math.max(1, ...series.map(row => row.attempts));
  return <div className="or-learn-chart" role="img" aria-label={'Answers on each of the last ' + series.length + ' days. Highest day: ' + max + '.'}>
    {series.map(row => <div key={row.day} className="or-learn-chart-day" title={row.label + ': ' + row.attempts + (row.attempts === 1 ? ' answer' : ' answers') + (row.accuracy !== null ? ', ' + row.accuracy + '% correct' : '')}>
      <span style={{ height: Math.max(2, Math.round(100 * row.attempts / max)) + '%' }} data-empty={row.attempts ? undefined : 'true'} />
      <small>{row.weekday}</small>
    </div>)}
  </div>;
}

function MasteryTable({ rows }) {
  if (!rows.length) return <p className="or-learn-muted">No subject has a recorded answer yet. Take a quiz or start Teach Me.</p>;
  return <div className="or-learn-table-wrap">
    <table className="or-learn-table">
      <thead><tr><th scope="col">Subject</th><th scope="col">Accuracy</th><th scope="col">Answers</th><th scope="col">Level</th><th scope="col">Due</th><th scope="col">Missed</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.subject}>
        <th scope="row">{row.subject}</th>
        <td><span className="or-learn-accuracy">{row.accuracy}%</span><span className="or-learn-bar"><i style={{ width: pct(row.accuracy) + '%' }} /></span></td>
        <td>{row.attempts}{row.trend.key !== 'unknown' && <small className={'or-learn-trend is-' + row.trend.key}>{row.trend.text}</small>}</td>
        <td><span className="or-learn-level" data-level={row.level.key}>{row.level.label}</span><small>{row.level.note}</small></td>
        <td>{row.due}</td>
        <td>{row.weak}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function PathCard({ path, onFollowUp, onBuild }) {
  const [subject, setSubject] = useState('');
  return <Section title="Adaptive learning path" meta={path ? path.subject : 'Choose a subject'}>
    {path ? <>
      <p className="or-learn-muted">Built from {path.attempts} recorded {path.attempts === 1 ? 'answer' : 'answers'} · {path.accuracy}% correct · {path.due} due · {path.weak} missed.</p>
      <ol className="or-learn-path">{path.steps.map((step, index) => <li key={index}>
        <div><strong>{step.title}</strong><span>{step.minutes} min</span></div>
        <p>{step.detail}</p>
        <small>{step.reason}</small>
        <Follow command={step.command} onFollowUp={onFollowUp}>{step.command}</Follow>
      </li>)}</ol>
      <p className="or-learn-caveat">{path.caveat}</p>
    </> : <p className="or-learn-muted">A path shows the next steps for one subject and names the evidence behind each step.</p>}
    <form className="or-learn-form" onSubmit={event => { event.preventDefault(); if (subject.trim()) onBuild(subject.trim()); }}>
      <label>Subject<input value={subject} maxLength={80} placeholder="Biology" onChange={event => setSubject(event.target.value)} /></label>
      <button type="submit" className="or-learn-btn" disabled={!subject.trim()}>Build path</button>
    </form>
  </Section>;
}

function ScheduleCard({ schedule, onSchedule, onFollowUp, notice }) {
  const [minutes, setMinutes] = useState(25);
  const [days, setDays] = useState(3);
  return <Section title="Study schedule" meta={schedule ? schedule.used + ' min planned' : 'From your available time'}>
    {schedule ? <>
      <p className="or-learn-muted">{schedule.estimate}</p>
      <div className="or-learn-schedule">{schedule.plan.map(day => <div key={day.day}>
        <strong>{day.label}<span>{day.minutes} min</span></strong>
        {day.blocks.length ? <ul>{day.blocks.map((block, index) => <li key={index}>
          <span>{block.minutes} min · {block.subject}</span>
          <Follow command={block.command} onFollowUp={onFollowUp}>{block.title}</Follow>
        </li>)}</ul> : <p className="or-learn-muted">No block fits the available time.</p>}
      </div>)}</div>
    </> : <p className="or-learn-muted">Times are a guide. The plan fills the minutes you give it with your due and missed questions.</p>}
    {notice && <p className="or-learn-status" role="status">{notice}</p>}
    <form className="or-learn-form" onSubmit={event => { event.preventDefault(); onSchedule(Number(minutes), Number(days)); }}>
      <label>Minutes a day<input type="number" min="5" max="480" value={minutes} onChange={event => setMinutes(event.target.value)} /></label>
      <label>Days<input type="number" min="1" max="14" value={days} onChange={event => setDays(event.target.value)} /></label>
      <button type="submit" className="or-learn-btn">Build schedule</button>
    </form>
  </Section>;
}

export function LearningResult({ result, onFollowUp, onOpenSource }) {
  const [data, setData] = useState(result.learning);
  const [notice, setNotice] = useState(result.notice || '');
  const [path, setPath] = useState(result.path || null);
  const [schedule, setSchedule] = useState(result.schedule || null);
  useEffect(() => {
    setData(result.learning);
    setNotice(result.notice || '');
    setPath(result.path || null);
    setSchedule(result.schedule || null);
  }, [result]);
  function refresh(extra = '') {
    setData(learningSnapshot());
    if (extra) setNotice(extra);
  }
  const goals = data.goals;
  return <div className="or-learn">
    <p className={'or-learn-caveat' + (data.attempted ? '' : ' is-empty')}>{data.caveat}</p>
    {notice && <p className="or-learn-status" role="status">{notice}</p>}
    <div className="or-learn-stats">
      <div><strong>{data.attempted}</strong><span>answers saved</span></div>
      <div><strong>{data.attempted ? data.accuracy + '%' : '—'}</strong><span>correct</span></div>
      <div><strong>{data.streak}</strong><span>day streak</span></div>
      <div><strong>{data.due}</strong><span>due for review</span></div>
      <div><strong>{data.weakCount}</strong><span>missed questions</span></div>
    </div>
    <div className="or-learn-quick" role="group" aria-label="Learning actions">
      <Follow command="Show my flashcards" onFollowUp={onFollowUp}>Flashcards</Follow>
      <Follow command="Practice exam" onFollowUp={onFollowUp}>Practice exam</Follow>
      <Follow command="Make a revision plan" onFollowUp={onFollowUp}>Revision plan</Follow>
      <Follow command="Quiz me on my notes" onFollowUp={onFollowUp}>Session from notes</Follow>
    </div>
    {path && <PathCard path={path} onFollowUp={onFollowUp} onBuild={subject => setPath(adaptivePath(subject))} />}
    <GoalCard data={data} onRefresh={() => refresh('')} />
    <CountdownCard data={data} onRefresh={() => refresh('')} />
    <Section title="Subject mastery" meta={data.subjects.length ? data.subjects.length + ' subjects with answers' : 'No data'}>
      <MasteryTable rows={data.subjects} />
    </Section>
    <Section title="Answers in the last 14 days" meta={data.attempted ? 'Real saved attempts' : 'No attempts yet'}>
      <ActivityChart series={data.series} />
      <div className="or-learn-chart-axis"><span>{data.series[0]?.label}</span><span>{data.series.at(-1)?.label}</span></div>
    </Section>
    <Section title="Revision recommendations" meta={data.recommendations.length ? data.recommendations.length + ' suggestions' : 'Nothing due'}>
      {data.recommendations.length ? <ul className="or-learn-recommendations">
        {data.recommendations.map(item => <li key={item.subject}>
          <div><strong>{item.title}</strong><small>{item.detail} · about {item.minutes} min</small></div>
          <Follow command={item.command} onFollowUp={onFollowUp}>Start</Follow>
        </li>)}
      </ul> : <p className="or-learn-muted">{data.attempted ? 'No questions are due and no subject is below 70% accuracy right now.' : 'Recommendations appear after your first quiz answers.'}</p>}
    </Section>
    <Section title="Weakness detection" meta={data.weaknesses.length ? data.weaknesses.length + ' questions missed' : 'No missed questions'}>
      {data.weaknesses.length ? <ul className="or-learn-weak">
        {data.weaknesses.slice(0, 6).map((item, index) => <li key={index}>
          <strong>{item.subject}</strong>
          <p>{item.question.replace(/^Fill in the blank · /, '')}</p>
          <small>Missed {item.wrong} {item.wrong === 1 ? 'time' : 'times'} · {item.accuracy}% correct on this question</small>
          {item.source && <button type="button" className="or-learn-link" onClick={() => onOpenSource?.(item.source)}>Read source</button>}
        </li>)}</ul> : <p className="or-learn-muted">A question is missed only while its latest answer is wrong. A later correct answer clears it.</p>}
    </Section>
    <Section title="Achievements" meta={data.achievements.filter(item => item.unlocked).length + ' of ' + data.achievements.length + ' earned'}>
      <ul className="or-learn-badges">{data.achievements.map(item => <li key={item.id} data-unlocked={item.unlocked ? 'true' : undefined}>
        <span aria-hidden="true">{item.unlocked ? '★' : '☆'}</span>
        <strong>{item.title}</strong>
        <small>{item.unlocked ? 'Earned ' + dayName(new Date(item.at).toISOString()) : item.detail}</small>
        {!item.unlocked && item.value > 0 && <small>{item.value} / {item.target}</small>}
      </li>)}</ul>
      <p className="or-learn-muted">Badges unlock from saved answers only. The date is the first time the record met the target.</p>
    </Section>
    <ScheduleCard schedule={schedule} notice={result.schedule ? '' : undefined}
      onSchedule={(minutes, days) => { const built = suggestSchedule({ minutes, days }); if (built.ok) setSchedule(built); else setNotice(built.error); }}
      onFollowUp={onFollowUp} />
    <Section title="Session from notes or an article" meta="Uses your saved material">
      <p className="or-learn-muted">A session builds real fill-in-the-blank questions from your notes. For an open article, attach it and ask “Make study notes on this page”.</p>
      <div className="or-learn-quick">
        <Follow command="Quiz me on my notes" onFollowUp={onFollowUp}>Quiz from my notes</Follow>
        <Follow command="Quiz me on my highlights" onFollowUp={onFollowUp}>Quiz from my highlights</Follow>
        <Follow command="Make study notes on this page" onFollowUp={onFollowUp}>Notes from this article</Follow>
      </div>
    </Section>
  </div>;
}

export function FlashcardsResult({ result }) {
  const deck = result.flashcards || {};
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [graded, setGraded] = useState(0);
  const [known, setKnown] = useState(0);
  const [again, setAgain] = useState(0);
  const [unsaved, setUnsaved] = useState(0);
  const card = deck.cards?.[index];
  const done = !card;
  function grade(correct) {
    if (!gradeFlashcard(card, correct).ok) setUnsaved(count => count + 1);
    setGraded(value => value + 1);
    if (correct) setKnown(value => value + 1);
    else setAgain(value => value + 1);
    setFlipped(false);
    setIndex(value => value + 1);
  }
  const warning = unsaved ? <p role="alert">{unsaved} {unsaved === 1 ? 'grade' : 'grades'} could not be saved. Check browser storage.</p> : null;
  if (done) return <section className="or-learn-flash-done" aria-label="Flashcard results">
    <small>Deck complete</small>
    <h3>{known} of {graded} marked known</h3>
    {warning || <p>Grades saved. A “Got it” card waits longer for review. “Again” keeps it due now.</p>}
    <button type="button" className="or-learn-btn" onClick={() => { setIndex(0); setGraded(0); setKnown(0); setAgain(0); setUnsaved(0); setFlipped(false); }}>Review the same cards</button>
  </section>;
  return <section className="or-learn-flash" aria-label="Flashcards">
    {warning}
    <header><small>{deck.subject} · card {index + 1} of {deck.cards.length}</small><span>{graded} graded{again ? ' · ' + again + ' again' : ''}</span></header>
    <button type="button" className="or-learn-flash-card" onClick={() => setFlipped(value => !value)} aria-expanded={flipped}>
      <small>{flipped ? 'Answer' : 'Question'}</small>
      <strong>{flipped ? card.answer : card.question.replace(/^Fill in the blank · /, '')}</strong>
      {flipped && card.context && card.context !== card.answer && <span>{card.context}</span>}
      <em>{flipped ? 'Tap to show the question' : 'Tap to show the answer'}</em>
    </button>
    {flipped && card.source && <a className="or-learn-link" href={card.source.url} target="_blank" rel="noopener noreferrer">Read source: {card.source.title}</a>}
    <div className="or-learn-flash-actions" role="group" aria-label="Grade this card">
      <button type="button" className="or-learn-btn is-again" onClick={() => grade(false)}>Again</button>
      <button type="button" className="or-learn-btn is-known" onClick={() => grade(true)}>Got it</button>
    </div>
    <p className="or-learn-muted">{deck.total > deck.cards.length ? 'Showing ' + deck.cards.length + ' of ' + deck.total + ' saved questions, due first.' : 'Every card comes from a question you answered before.'}</p>
  </section>;
}

export function ExamResult({ result, onOpenSource }) {
  const [plan, setPlan] = useState(result.exam);
  const [started, setStarted] = useState(false);
  const [difficulty, setDifficulty] = useState(result.exam?.difficulty || 'standard');
  const [count, setCount] = useState(result.exam?.count || 10);
  const [note, setNote] = useState('');
  useEffect(() => { setPlan(result.exam); setStarted(false); setDifficulty(result.exam?.difficulty || 'standard'); setCount(result.exam?.count || 10); }, [result]);
  if (!plan?.ok) return <p className="or-learn-muted">{plan?.error || 'No exam material is saved.'}</p>;
  const cards = practiceCards(plan.questions);
  const choice = plan.mode !== 'written' && hasChoices(cards);
  const counts = [...new Set([1, 5, 10, 20, 30, 50, count, Math.min(50, plan.available)])]
    .filter(value => value > 0 && value <= plan.available).sort((a, b) => a - b);
  function configure(nextDifficulty, nextCount) {
    const next = examPlan({ subject: plan.subject === 'All subjects' ? '' : plan.subject, difficulty: nextDifficulty, count: nextCount });
    if (!next.ok) { setNote(next.error); return; }
    setPlan(next); setDifficulty(next.difficulty); setCount(next.count); setNote('');
  }
  if (started && cards.length) return <Practice cards={cards} subject={plan.subject === 'All subjects' ? 'Practice exam' : plan.subject}
    startMultiple={plan.mode === 'multiple'} onRead={item => item.source && onOpenSource?.(item.source)} onExit={() => setStarted(false)} />;
  return <section className="or-learn-exam">
    <p className="or-learn-muted">{plan.count} of {plan.available} saved {plan.available === 1 ? 'question' : 'questions'} · {!choice ? 'typed answers' : plan.mode === 'multiple' ? 'multiple choice when available' : 'multiple choice and typed answers'}.</p>
    <div className="or-learn-form">
      <label>Difficulty<select value={difficulty} onChange={event => configure(event.target.value, count)}>
        {DIFFICULTIES.map(level => <option key={level} value={level}>{level[0].toUpperCase() + level.slice(1)}</option>)}
      </select></label>
      <label>Questions<select value={count} onChange={event => configure(difficulty, Number(event.target.value))}>
        {counts.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
    </div>
    {note && <p className="or-learn-status" role="status">{note}</p>}
    <button type="button" className="or-learn-btn or-learn-primary" onClick={() => setStarted(true)} disabled={!cards.length}>
      Start {plan.count}-question exam
    </button>
    <p className="or-learn-caveat">{plan.caveat}</p>
  </section>;
}

export function TeachResult({ result, onOpenSource, onFollowUp }) {
  const [lesson, setLesson] = useState(result.teach);
  const [reply, setReply] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [summary, setSummary] = useState('');
  const answerId = useId();
  const sourceList = useMemo(() => (result.sources || []).filter(source => source?.url), [result.sources]);
  if (!lesson) return null;
  const step = lesson.steps[lesson.index];
  function submit(event) {
    event.preventDefault();
    if (!reply.trim() || !step) return;
    const outcome = checkTeachAnswer(lesson, reply);
    setLesson(outcome.lesson);
    saveTeachSession(outcome.lesson);
    setFeedback({ correct: outcome.correct, message: outcome.message });
    setReply('');
    if (outcome.lesson.done) setSummary(teachSummary(outcome.lesson));
  }
  const warning = lesson.unsaved ? <p role="alert">{lesson.unsaved} {lesson.unsaved === 1 ? 'answer' : 'answers'} could not be saved. Check browser storage.</p> : null;
  if (lesson.done) return <section className="or-learn-teach" aria-label="Teach Me complete">
    <small>Teach Me · {lesson.subject}</small>
    <h3>Lesson complete</h3>
    <p>{summary || teachSummary(lesson)}</p>
    {feedback && <p className="or-learn-status" role="status">{feedback.message}</p>}
    {warning || <p className="or-learn-muted">Your checks are saved as quiz answers on this device.</p>}
    <Follow command={'Show my progress in ' + lesson.subject} onFollowUp={onFollowUp}>See progress</Follow>
  </section>;
  return <section className="or-learn-teach" aria-label="Teach Me lesson">
    <header><small>Teach Me · {lesson.subject}</small><span>Idea {lesson.index + 1} of {lesson.steps.length}</span></header>
    <div className="or-learn-progress"><i style={{ width: pct(100 * lesson.index / lesson.steps.length) + '%' }} /></div>
    <p className="or-learn-teach-text">{step.text}</p>
    {step.source && <button type="button" className="or-learn-link" onClick={() => onOpenSource?.(step.source)}>Read the passage</button>}
    <div className="or-learn-check">
      <label htmlFor={answerId}>Check your understanding · fill in the blank</label>
      <p>{step.check.question.replace(/^Fill in the blank · /, '')}</p>
      {feedback && <p className="or-learn-status" role="status" data-correct={String(feedback.correct)}>{feedback.message}</p>}
      <form onSubmit={submit}>
        <input id={answerId} value={reply} maxLength={80} autoComplete="off" spellCheck="false"
          placeholder="Your answer" onChange={event => setReply(event.target.value)} />
        <button type="submit" className="or-learn-btn" disabled={!reply.trim()}>Check answer</button>
      </form>
      {step.hint && <small className="or-learn-muted">Hint: starts with “{lesson.hint || step.check.answer[0]}”. Two tries show the answer.</small>}
    </div>
    {warning || <p className="or-learn-muted">Your answers guide future review sessions on this device.</p>}
    {sourceList.length > 0 && <div className="or-learn-teach-sources">
      {sourceList.map(source => <a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a>)}
    </div>}
  </section>;
}
