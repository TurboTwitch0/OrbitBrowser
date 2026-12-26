// Turn incomplete or ambiguous requests into one useful clarification question.
// It never invents missing context: it names exactly what is needed to continue.

const make = text => ({
  kind: 'local', label: 'Turbo AI', agent: 'general', private: true, clarify: true,
  heading: 'One quick question', sources: [], text,
});

const rules = [
  [/^(?:and|so|then)[?.!]*$/i, 'What would you like to know more about? Ask a full question, or say “tell me more” about the last topic.'],
  [/^(?:solve|calculate|compute|work (?:this|it) out)[.!?]*$/i, 'What equation should I solve? Give me a full equation, for example “Solve 2x + 3 = 11”.'],
  [/(?:^|\b)(?:translate|translation)(?:\s+(?:this|that|it))?[.!?]*$/i, 'What text should I translate, and into which language? Paste the text and add the language, for example “Translate hello into Spanish”.'],
  [/^(?:compare|contrast)(?:\s+(?:them|those|these|it|that|both))?[.!?]*$/i, 'Which two things should I compare? Name both, for example “Compare Earth and Mars”.'],
  [/^(?:summari[sz]e|summary)(?:\s+(?:this|that|the|my)?\s*(?:page|tab|article|text|source|website|it))?[.!?]*$/i, 'Open a page in Reader or paste the text you want summarized, then ask again. You can also write “Summarize this:” followed by the passage.'],
  [/^(?:what(?:'s| is) the )?latest(?: news| updates?| info(?:rmation)?)?[?.!]*$/i, 'Latest about what? Give me the topic, such as “latest AI news” or “latest research on Mars”.'],
  [/^(?:fix|debug|check|review)\s+(?:my|this|the)?\s*(?:code|program|script|function|error)(?:\s+please)?[.!?]*$/i, 'Paste the code or the full error message, and tell me what you expected it to do. I can explain many common errors on this device.'],
  [/^(?:quiz|test|practice)(?:\s+(?:me|us))?[?.!]*$/i, 'Quiz you on what? Name a topic, or save some notes first and ask “Quiz me on my notes”.'],
  [/^what does (?:this|that|it) mean[?.!]*$/i, 'Which word or sentence should I explain? Paste it or type the word after “define”.'],
  [/^help me (?:decide|choose)[?.!]*$/i, 'What are you choosing between? List the options and what matters most to you.'],
  [/^(?:make|create|build|give me|set up)(?:\s+me)?(?:\s+a)?\s+plan[?.!]*$/i, 'I can make a plan. What is it for, and how much time do you have? Try “Make a 20-minute study plan” or “Make a plan for my project”.'],
  [/^explain(?: (?:it|that|this))?[?.!]*$/i, 'What would you like me to explain? Give me a topic or question, for example “Explain photosynthesis in simple words”.'],
  [/^is (?:it|that|this) true[?.!]*$/i, 'Which claim should I check? Give me the statement or question, such as “Is the Moon made of cheese?”.'],
  [/^(?:who|what) is (?:that|this|he|she|it)[?.!]*$/i, 'Who or what do you mean? Give me a name or topic so I can look it up.'],
  [/^(?:how do i|how to|how can i) fix (?:this|it)[?.!]*$/i, 'What problem or error are you seeing? Paste the message and tell me what step causes it.'],
  [/^(?:(?:can|could|would) you\s+)?help me with (?:my )?homework[?.!]*$/i, 'Sure. What subject and question are you working on? Paste the question and tell me what you have tried.'],
  [/^(?:write|draft) something[?.!]*$/i, 'What would you like me to write? Tell me the topic, the kind of text, and how long it should be.'],
  [/^what(?:'s| is) the best (?:one|option|choice)[?.!]*$/i, 'Which options are you comparing, and what matters most? List them and I can help you weigh them.'],
];

const fragments = /^(?:huh|what|why|how|who|where|when|me|this|that)[?.!]*$/i;

export function clarificationFor(question, { previous, pageScope, source } = {}) {
  const text = String(question || '').trim();
  if (!text || /^[?.!]+$/.test(text)) return make('Type a question and I’ll help. You can ask about a topic, solve a problem, or ask me to explain something.');
  if (/^(?:asdf|sdfg|dfgh|fghj|ghjk|hjkl|qwer|zxcv)[a-z]*$/i.test(text) || /^[bcdfghjklmnpqrstvwxyz]{5,}$/i.test(text)) {
    return make('I didn’t understand that. Try a full question, such as “What is photosynthesis?” or “Explain gravity simply”.');
  }
  const hasPrevious = Boolean(previous?.result);
  if (!pageScope && !source && (!hasPrevious || previous.result.calculation) &&
      /^(?:and )?(?:how (?:big|small|deep|wide|heavy|old|large|far|tall|fast|long) (?:is|was|are|were)|where (?:is|was|are|were)|when (?:was|is|were)) (?:it|that|this|they|he|she)(?: (?:built|made|born|created|located|discovered))?[?.!]*$/i.test(text)) {
    return make('Which subject do you mean? Name the person, place or object so I can check the right one.');
  }
  if (!hasPrevious && /^convert(?:\s+(?:it|that|this))?[?.!]*$/i.test(text)) {
    return make('What value and unit should I convert? For example “Convert 5 km to miles”.');
  }
  if (!hasPrevious && /^(?:what about|how about) the (?:other|first|second|third|last) (?:one|option|source|article)[?.!]*$/i.test(text)) {
    return make('Which options or topics are you comparing? Name at least two, for example “Compare Earth and Mars”.');
  }
  if (!hasPrevious && /^which (?:one|option|choice) is (?:better|best|cheaper|faster)[?.!]*$/i.test(text)) {
    return make('Which options are you comparing, and what matters most? List them and I can help you weigh them.');
  }
  if (!hasPrevious && /^explain (?:the )?(?:first|second|third|last) (?:one|source|article|option)[?.!]*$/i.test(text)) {
    return make('Which list or topic should I use? Name the source or ask a full question first.');
  }
  if (!hasPrevious && /^(?:do|try|run) (?:that|it|this)[?.!]*$/i.test(text)) {
    return make('What should I do? Tell me the task, such as “Summarize this text” or “Solve 2x + 3 = 11”.');
  }
  if (!hasPrevious && /^how (?:much|many)[?.!]*$/i.test(text)) {
    return make('How much or how many of what? Give me the item and any numbers you already have.');
  }
  for (const [pattern, answer] of rules) {
    if (pageScope || source) {
      if (!/summari[sz]e/.test(pattern.source)) continue;
    }
    if (hasPrevious && /^(?:compare|contrast) (?:them|those|these|both)[?.!]*$/i.test(text) &&
        (previous.result.sources?.length >= 2 || previous.result.references?.length >= 2)) continue;
    if (hasPrevious && /^(?:explain|summari[sz]e) (?:it|that|this)[?.!]*$/i.test(text)) continue;
    if (pattern.test(text)) return make(answer);
  }
  if (!hasPrevious && /^(?:more|tell me more|go on|continue|expand (?:on )?(?:that|it))[?.!]*$/i.test(text)) {
    return make('More about what? Give me a topic first, then I can go deeper.');
  }
  if (fragments.test(text) && !hasPrevious) {
    return make('What would you like to ask? Give me a full question or a topic.');
  }
  return null;
}

export function incompleteFollowup(question, previous) {
  if (!previous?.result) return null;
  const text = String(question || '').trim();
  if (/^(?:and|so|then)[?.!]*$/i.test(text)) {
    return make('What would you like to know more about? Ask a full question, or say “tell me more” about the last topic.');
  }
  return null;
}
