// Quizzes contain full sentences. Saved attempts can contain just the
// missing phrase (Practice), or the full sentence (older flashcard grades).
// Always rebuild a single, playable blank without modifying the stored data.
export function recallCard(item, { saved = false } = {}) {
  if (typeof item?.question !== 'string' || typeof item.answer !== 'string') return null;
  const phrase = item.question.replace(/^Fill in the blank · /, '');
  const [before, after, extra] = phrase.split('____');
  if (after === undefined || extra !== undefined || item.answer.includes('____')) return null;
  const full = item.answer.startsWith(before) && item.answer.endsWith(after)
    && item.answer.length > before.length + after.length;
  if (!full && !saved) return null;
  const missing = (full ? item.answer.slice(before.length, item.answer.length - after.length) : item.answer).trim();
  if (!missing || missing.length > 50) return null;
  return { ...item, before, after, missing, answer: before + missing + after };
}

export function practiceCards(questions) {
  return questions.map(item => recallCard(item)).filter(Boolean);
}
