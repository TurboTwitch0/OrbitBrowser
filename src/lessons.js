import { lessons } from './lesson-library.js';
import { fold } from './match.js';

const topics = new Map();
const names = new Map();
for (const [name, aliases, ...passages] of lessons) {
  const notes = passages.map(text => ({ text: text.replace(/\[|\]/g, '') }));
  const questions = passages.map((text, i) => ({
    question: 'Fill in the blank · ' + text.replace(/\[[^\]]+\]/, '____'),
    answer: notes[i].text, subject: name,
  }));
  const lesson = { name, notes, questions };
  names.set(name, lesson);
  topics.set(fold(name).replace(/^the /, ''), lesson);
  for (const alias of aliases) topics.set(topicOf(alias), lesson);
}

function topicOf(text) {
  return fold(text).replace(/[’]/g, "'").replace(/[.!?]+$/g, '')
    .replace(/[?!.] (?:answer|reply|explain) (?:in|with) (?:one|a single) (?:short |simple )?sentence$/, '')
    .replace(/^(?:(?:please|briefly|simply) |(?:can|could|would) you |in (?:one |a )(?:short |simple )?sentence,? |in simple (?:terms|words),? )+/, '')
    .replace(/^(?:offline lesson|built-in lesson|quick lesson) (?:on|about) /, '')
    .replace(/^(?:what(?:'s| is| are)|explain(?: to me)?|teach me(?: about)?|tell me about|help me understand|define|describe|give me a lesson on|quiz me on|test me on|make (?:a quiz|study notes) on|compare) /, '')
    .replace(/^(?:the |a |an )?(?:difference|differences|contrast) between /, '')
    .replace(/^(?:the |a |an )/, '')
    .replace(/[.?!,]? (?:include|give|show|use|with) (?:me )?(?:a |an |one )?(?:worked |simple |short |everyday |real[- ]world )?(?:example|base case)$/, '')
    .replace(/(?:,? (?:simply|briefly|step by step|like i(?:'m| am) (?:five|\d{1,2})(?: years? old)?|in (?:easy|simple|plain) (?:terms|words|english|language)|in one (?:short |simple )?sentence|for (?:beginners|children|a child|a beginner|kids)))+$/, '')
    .replace(/\bvs\./, 'vs').trim();
}

// Match whole requests. Mentioning a material in a story, or asking about
// another heat source such as a microwave, is not a conduction question.
export function lessonForQuestion(input) {
  if (typeof input !== 'string' || input.length > 230 || /[\n:;{}]/.test(input)) return null;
  const topic = topicOf(input);
  const contact = /^(?:why|how) (?:does|do) (?:a |an |the |my )?((?:metal |steel |silver |alumini?um |copper |iron )?(?:spoons?|forks?|ladles?|knives|knife|utensils?)) (?:get|feel|become) (?:warm|hot|warmer|hotter) (?:when (?:left |placed )?)?(?:in|touching) (?:a (?:cup|bowl) of )?(?:hot |warm |boiling )?(tea|soup|coffee|water|milk|chocolate|broth)$/.exec(topic);
  if (contact) {
    // Only these two closed vocabulary captures can enter a fact. Keep
    // the shared lesson and its quiz unchanged for the next question.
    const [, utensil, liquid] = contact;
    return { ...names.get('Thermal conduction'), contact: { utensil, liquid } };
  }
  return topics.get(topic) || null;
}

const follow = [
  ['example', /^(?:(?:give|show) me |can you give me )?(?:an? |one |another )?(?:worked |everyday |real[- ]world )?example(?: of (?:this|that|it))?$/i],
  ['detail', /^(?:why|how so|how (?:does (?:this|that|it)|do they) work|explain (?:it|that|this)(?: in more detail| step by step)?|go deeper|tell me more|what happens next|why does that happen|more)$/i],
  ['simple', /^(?:simplify (?:this|it|that)|make (?:it|that) (?:shorter|simpler)|explain (?:it|that) (?:simply|in (?:one sentence|simple terms))|in one sentence|shorter)$/i],
  ['quiz', /^(?:quiz me|test me|make a quiz|practice)(?: on (?:this|that|it|those|these|the lesson))?$/i],
  ['solution', /^(?:show|reveal|give me) (?:the )?(?:answers?|solutions?)$/i],
];

export function lessonReply(input, last, { offline = true, standalone = false } = {}) {
  if (typeof input !== 'string' || input.length > 230 || /[\n:;{}]/.test(input)) return null;
  const text = input.trim().replace(/[?!.]+$/, '');
  if (/^(?:(?:show|list|browse)(?: me)?(?: the | all | ))?(?:offline|built-in) lessons$|^what (?:can i (?:learn|study) offline|(?:offline|built-in) lessons (?:are available|do you have))$/i.test(text)) {
    return { label: 'Built-in lessons', heading: 'Learn offline', lesson: 'Directory', lessonPart: 'directory',
      kind: 'local', agent: 'study', quiet: true, sources: [],
      text: 'Pick a topic with “Offline lesson on …” and try “Quiz me on this” afterward.\n\n' +
        Array.from(names.keys()).sort().map(name => '• ' + name).join('\n') };
  }
  const prior = names.get(last?.lesson);
  let part = prior && follow.find(([, pattern]) => pattern.test(text))?.[0];
  if (!part && !offline && !/^(?:offline lesson|built-in lesson|quick lesson) (?:on|about) /i.test(text)) return null;
  const lesson = part ? prior : lessonForQuestion(text);
  if (!lesson) return null;
  const { name, notes, questions } = lesson;
  if (part === 'solution' && last.lessonPart !== 'quiz') return null;
  if (!part) {
    if (/^(?:quiz me|test me|make (?:a quiz|study notes))\b/i.test(text)) part = 'quiz';
    else if (/\b(?:one (?:short |simple )?sentence|briefly)\b/i.test(text)) part = 'simple';
    else part = 'lesson';
  }
  const base = { label: 'Built-in lesson', heading: standalone ? 'Built-in lesson · ' + name : name, lesson: name, lessonPart: part, agent: 'study',
    kind: 'local', quiet: true, sources: [] };
  const paragraphs = notes.map(note => note.text);
  if (lesson.contact) {
    const { utensil, liquid } = lesson.contact;
    paragraphs[0] = `In thermal conduction, heat moves by direct contact from the warmer ${liquid} to the cooler ${utensil}.`;
  }
  if (part === 'quiz') {
    const lines = questions.map((item, i) => (i + 1) + '. ' + item.question.replace(/^Fill in the blank · /, ''));
    if (standalone) return { ...base, heading: 'Quick quiz · ' + name,
      text: lines.join('\n\n') + '\n\nTry the blanks first. Type “Show answers” to check your work.' };
    return { ...base, kind: 'study', study: { subject: name, notes, questions, practice: /^quiz me|^test me/i.test(text) },
      text: [name, ...paragraphs, 'Practice', ...lines].join('\n\n') };
  }
  if (part === 'solution') return { ...base, heading: 'Answers · ' + name,
    text: paragraphs.map((p, i) => (i + 1) + '. ' + p).join('\n\n') };
  const answer = part === 'example' ? paragraphs[2] : part === 'simple' ? paragraphs[0].split(/(?<=[.?!]) /)[0] :
    part === 'detail' ? paragraphs.slice(1).join('\n\n') : paragraphs.join('\n\n');
  return { ...base, text: answer };
}

export function lessonFollowUps(result) {
  if (!result.lesson) return null;
  if (result.lessonPart === 'directory') {
    return ['Gravity', 'Recursion', 'Compound interest'].map(name => ({ question: 'Offline lesson on ' + name, workflow: 'study' }));
  }
  return [
    ['simple', 'In one sentence'],
    ['detail', 'How does it work?'],
    ['example', 'Give me an example'],
    ['quiz', 'Quiz me on this'],
  ].filter(([id]) => id !== result.lessonPart && !(result.lessonPart === 'lesson' && ['example', 'detail'].includes(id)))
    .map(([, question]) => ({ question, workflow: 'study' }));
}
