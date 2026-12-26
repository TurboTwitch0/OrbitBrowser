import { fold } from './match.js';

// Do not carry an unrelated article into a new topic. Broad school subjects
// can reuse a more specific reading within that subject, e.g. Cells → Biology.
const subjects = new Map([
  ['biology', /\b(?:biolog\w*|cells?|photosynthesis|organisms?|respiration|genetics|ecosystems?|plants?|evolution|animal\w*|dna|mitochondria)\b/],
  ['chemistry', /\b(?:chemistry|chemical|elements?|periodic table|acids?|molecules?|atoms?|ionic bonds?)\b/],
  ['physics', /\b(?:physics|inertia|motion|velocity|gravity|momentum|acceleration|circuits?|optics|thermodynamics|mechanics)\b/],
  ['astronomy', /\b(?:astronomy|solar system|earth|moon|mars|jupiter|saturn|venus|galax\w*|stars?|planet\w*|black holes?|nebula\w*)\b/],
  ['mathematics', /\b(?:math\w*|geometry|statistics|median|probability|algebra|equations?|calcul\w*|fractions?|trigonometry)\b/],
  ['programming', /\b(?:programming|algorithms?|recursion|javascript|typescript|python|css|html|sql|computer science)\b/],
]);
const subject = value => fold(value).replace(/^(?:the|a|an) /, '').replace(/ \([^()]*\)$/, '').replace(/^maths?$/, 'mathematics');

export function refersToLesson(topic) {
  return /^(?:(?:about )?(?:this|it|that|these|those)(?: (?:topic|lesson|sources?|answer|passages?))?|(?:the )?(?:(?:last|previous) )?(?:sources?|answer|topic|article|passage))$/i.test(topic);
}

export function matchingLessonSources(topic, sources) {
  if (!topic || !Array.isArray(sources)) return [];
  const target = subject(topic);
  const related = subjects.get(target);
  return sources.filter(item => {
    if (refersToLesson(topic)) return true;
    const title = subject(item?.title);
    return title === target || title === target + 's' || target === title + 's' || related?.test(title);
  });
}
