import React, { useEffect, useRef, useState } from 'react';
import { fold } from './match.js';
import { prioritizeCards, recordAttempt, subjectProgress } from './study-progress.js';
import { multipleChoice } from './exam.js';

export function practiceCards(questions) {
  return questions.flatMap(item => {
    const phrase = item.question.replace(/^Fill in the blank · /, '');
    const [before, after, extra] = phrase.split('____');
    if (after === undefined || extra !== undefined || !item.answer.startsWith(before) || !item.answer.endsWith(after)) return [];
    const missing = item.answer.slice(before.length, item.answer.length - after.length);
    if (!missing.trim() || missing.length > 50) return [];
    return [{ ...item, before, after, missing }];
  });
}

function normalize(value) {
  return fold(value).replace(/[.?!]$/, '').replace(/[‐‑–—]/g, '-').trim();
}

export function Practice({ cards, subject = 'General', onRead, onExit, startMultiple = false }) {
  const [round, setRound] = useState(() => multipleChoice(prioritizeCards(cards, subject)));
  const [index, setIndex] = useState(0);
  const [missed, setMissed] = useState([]);
  const [answer, setAnswer] = useState('');
  const [hint, setHint] = useState(false);
  const [checked, setChecked] = useState(null);
  const [reviewing, setReviewing] = useState(false);
  const [multiple, setMultiple] = useState(Boolean(startMultiple));
  // A review session can mix questions from several subjects. Each card carries
  // its own subject so the answer updates the right bucket and the summary adds
  // the buckets involved in this round.
  function roundProgress(items) {
    const keys = [...new Set(items.map(item => item.subject || subject))];
    if (keys.length <= 1) return subjectProgress(keys[0] || subject);
    const buckets = keys.map(key => subjectProgress(key));
    const attempts = buckets.reduce((sum, bucket) => sum + bucket.attempts, 0);
    const correct = buckets.reduce((sum, bucket) => sum + bucket.correct, 0);
    return { subject: 'Review', attempts, correct };
  }
  const [progress, setProgress] = useState(() => roundProgress(round));
  const input = useRef(null);
  const choiceList = useRef(null);
  const choiceActions = useRef(null);
  const card = round[index];
  const choiceMode = Boolean(card && multiple && card.choices?.length >= 3);
  // On small screens the choices push the feedback and Next button below the
  // fold. Bring the checked answer and its controls into view.
  useEffect(() => {
    if (checked !== null && choiceMode) choiceActions.current?.scrollIntoView({ block: 'nearest' });
  }, [checked, choiceMode]);
  function check(value) {
    if (checked !== null) return;
    const correct = normalize(value) === normalize(card.missing);
    setChecked(correct);
    if (!correct) setMissed(items => [...items, { ...card, picked: String(value ?? '').trim() }]);
    recordAttempt({ subject: card.subject || subject, question: card.question, answer: card.missing, correct,
      sourceId: card.sourceId, source: card.source, target: card.target });
    setProgress(roundProgress(round));
  }
  function focusFirst(nextIndex) {
    if (multiple && round[nextIndex]?.choices?.length >= 3) choiceList.current?.querySelector('button')?.focus({ preventScroll: true });
    else input.current?.focus({ preventScroll: true });
  }
  function advance() {
    setChecked(null);
    setAnswer('');
    setHint(false);
    const nextIndex = index + 1;
    if (nextIndex < round.length) requestAnimationFrame(() => focusFirst(nextIndex));
    setIndex(nextIndex);
  }
  function restart() {
    setReviewing(Boolean(missed.length));
    const next = multipleChoice(missed.length ? missed : cards);
    setRound(next);
    setIndex(0);
    setMissed([]);
    setChecked(null);
    setAnswer('');
    setHint(false);
    requestAnimationFrame(() => {
      if (multiple && next[0]?.choices?.length >= 3) choiceList.current?.querySelector('button')?.focus({ preventScroll: true });
      else input.current?.focus({ preventScroll: true });
    });
  }
  const savedLine = progress.attempts > 0
    ? 'Saved on this device · ' + Math.round(100 * progress.correct / progress.attempts) + '% correct across ' + progress.attempts + (progress.attempts === 1 ? ' answer' : ' answers')
    : '';
  if (!card) return <section className="or-drill or-drill-complete" aria-label="Quiz results">
    <small>{reviewing ? 'Review complete' : 'Round complete'}</small>
    <h3>{round.length - missed.length} of {round.length} correct</h3>
    <p>{missed.length ? 'Practice just the blanks you missed in this round.' : 'You recalled every missing answer in this round.'}</p>
    {savedLine && <p className="or-drill-progress">{savedLine}</p>}
    {missed.length > 0 && <div className="or-drill-review" aria-label="Answers to review">
      <ul>{missed.map((item, i) => <li key={(item.question || 'item') + ':' + i}>
        <span className="or-drill-review-q">{item.before}<strong>____</strong>{item.after}</span>
        <span className="or-drill-review-a">Correct: <strong>{item.missing}</strong>
          {item.picked ? ' · You chose: ' + item.picked : ' · You revealed the answer'}</span>
        {(item.sourceId || item.target) && <button type="button" onClick={() => onRead(item)}>Read passage ↗</button>}
      </li>)}</ul>
    </div>}
    <div className="or-drill-actions">
      <button type="button" className="or-primary" onClick={restart}>{missed.length ? 'Review missed questions' : 'Practice again'}</button>
      <button type="button" onClick={onExit}>Study notes</button>
    </div>
  </section>;
  const offersChoices = round.some(item => item.choices?.length >= 3);
  const useChoices = multiple && card.choices?.length >= 3;
  return <section className="or-drill" aria-label="Practice quiz">
    <header><small>{reviewing ? 'Review' : 'Recall'} · {index + 1} of {round.length}</small>
      <div className="or-drill-head">
        {offersChoices && checked === null && <button type="button" onClick={() => { setMultiple(value => !value); setAnswer(''); setHint(false); }}>
          {multiple ? 'Type answers' : 'Multiple choice'}
        </button>}
        <button type="button" onClick={onExit}>Study notes</button>
      </div></header>
    {savedLine && <p className="or-drill-progress">{savedLine}</p>}
    <progress aria-label="Quiz progress" max={round.length} value={index + Number(checked !== null)} />
    <p className="or-drill-question" aria-live="polite">{card.before}
      <strong>{checked === null ? '____' : card.missing}</strong>{card.after}</p>
    {useChoices ? <div className="or-drill-choices" role="group" aria-label="Answer choices" ref={choiceList}>
      {card.choices.map(option => <button type="button" key={option} disabled={checked !== null}
        data-choice={option} data-picked={checked !== null && normalize(answer) === normalize(option) ? 'true' : undefined}
        data-correct={checked !== null ? String(normalize(option) === normalize(card.missing)) : undefined}
        onClick={() => { setAnswer(option); check(option); }}>{option}</button>)}
    </div> : <form onSubmit={event => {
      event.preventDefault();
      if (checked !== null) advance();
      else if (answer.trim()) check(answer);
    }}>
      <div className="or-drill-row">
        <input ref={input} aria-label="Missing word or number" placeholder="Missing word or number" value={answer}
          maxLength={72} readOnly={checked !== null} autoCapitalize="off" autoComplete="off" spellCheck="false"
          onChange={event => setAnswer(event.target.value)} />
        <button className="or-primary" type="submit" disabled={checked === null && !answer.trim()}>
          {checked === null ? 'Check' : index + 1 === round.length ? 'See score' : 'Next'}
        </button>
      </div>
      {checked === null ? <div className="or-drill-actions">
        {hint ? <span role="status">Starts with {card.missing[0]} · {card.missing.length} characters</span> :
          <button type="button" onClick={() => setHint(true)}>Hint</button>}
        <button type="button" onClick={() => check('')}>Show answer</button>
      </div> : <div className="or-drill-actions">
        <span role="status" data-correct={checked}>{checked ? 'Correct' : 'Added to review'} · {card.missing}</span>
        {(card.sourceId || card.target) && <button type="button" onClick={() => onRead(card)}>Read passage ↗</button>}
      </div>}
    </form>}
    {checked !== null && card.answer && card.answer !== card.missing && <p className="or-drill-context">
      <small>From the passage</small>{card.answer}</p>}
    {useChoices && <div className="or-drill-actions" ref={choiceActions}>
      {checked === null ? <>
        {hint ? <span role="status">Starts with {card.missing[0]} · {card.missing.length} characters</span> :
          <button type="button" onClick={() => setHint(true)}>Hint</button>}
        <button type="button" onClick={() => check('')}>Show answer</button>
      </> : <>
        <span role="status" data-correct={checked}>{checked ? 'Correct' : 'Added to review'} · {card.missing}</span>
        {(card.sourceId || card.target) && <button type="button" onClick={() => onRead(card)}>Read passage ↗</button>}
        <button type="button" className="or-primary" onClick={advance}>{index + 1 === round.length ? 'See score' : 'Next'}</button>
      </>}
    </div>}
  </section>;
}
