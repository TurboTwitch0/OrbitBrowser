// Evaluation questions for Turbo AI intelligence.
// Every entry is a real user question. Checks describe the smallest observable
// behaviour that a useful answer must show. No check accepts invented facts.

const R = pattern => result => pattern.test(String(result?.text || ''));

function rows(list, category, prefix, tests) {
  list.forEach(([question, pattern, extra], i) => {
    const check = typeof pattern === 'function' ? pattern : tests
      ? tests(pattern) : R(pattern);
    const item = { id: `${prefix}-${i + 1}`, category, question, check, ...(extra || {}) };
    if (item.turns && item.questionOverride) { item.question = item.questionOverride; delete item.questionOverride; }
    cases.push(item);
  });
}
const plain = (question, check, extra = {}) => ({ category: 'plain', question, check, ...extra });

export const cases = [];

// ---------------------------------------------------------------- instant answers (21)
const instant = [
  ['what is 15% of 80?', /^12$/m],
  ["what's 20% off $45?", /\$36\.00/],
  ['20% tip on $45', /\$9\.00 tip/],
  ['split $60 between 4 people', /\$15\.00 each/],
  ['how many words in hello brave new world', /4 words/],
  ['255 to hex', /0xFF/i],
  ['0b1010 to decimal', /\b10\b/],
  ['XIV to number', /\b14\b/],
  ['atomic number 6', /carbon/i],
  ['5 km to miles', /3\.106/],
  ['12 inches in cm', /30\.48/],
  ['speed of light in km/s', /299,792\.458/],
  ['monthly payment on $250,000 at 6.5% for 30 years', /1,580\.17/],
  ['compound interest on 10000 at 5% for 10 years', /16,288\.95/],
  ['what percent is 15 out of 60?', /25%/],
  ['% change from 80 to 100', /\+25%/],
  ['what day is it?', /monday|tuesday|wednesday|thursday|friday|saturday|sunday/i],
  ["what's today's date?", /december|2026/i],
  ['#ff8800 to rgb', /rgb\(255, 136, 0\)/],
  ['rgb(255, 136, 0) to hex', /#FF8800/i],
  ['what is 2 + 3 * 4?', /\b14\b/],
];
rows(instant, 'instant', 'instant');

// ---------------------------------------------------------------- math reasoning (26)
const math = [
  ['solve 2x + 3 = 11', /x = 4/],
  ['solve for y: 3y - 9 = 0', /y = 3/],
  ['solve 2(x + 3) = 14', /x = 4/],
  ['solve x/2 + 5 = 9', /x = 8/],
  ['solve 3x - 7 = 2x + 5', /x = 12/],
  ['solve 2x + 4 = 2x + 4', /every value|identity/i],
  ['solve 2x + 4 = 2x + 9', /no solution/i],
  ['solve x^2 - 5x + 6 = 0', /x = 2[\s\S]*x = 3|x = 3[\s\S]*x = 2/],
  ['solve x^2 = 16', /x = 4[\s\S]*-4|-4[\s\S]*x = 4/],
  ['solve 2x + y = 7 and x - y = 2', /x = 3[\s\S]*y = 1/],
  ['if 3 apples cost $2.40, how much do 7 apples cost?', /\$5\.60/],
  ['a train travels 120 km in 2 hours. What is its average speed?', /60\s*km\/h/i],
  ['a car goes 150 km at 50 km/h. How long does the trip take?', /3\s*hours?/i],
  ['what is the average of 4, 8, 15, 16, 23 and 42?', /\b18\b/],
  ['what is the median of 3, 1, 4, 1, 5?', /\b3\b/],
  ['what is the mode of 2, 3, 3, 5, 7?', /\b3\b/],
  ['what is the gcd of 48 and 18?', /\b6\b/],
  ['what is the lcm of 4 and 6?', /\b12\b/],
  ['simplify 12/18', /2\/3/],
  ['what is 3/4 + 2/5?', /23\/20|1\.15/],
  ['is 97 prime?', /prime/i],
  ['prime factors of 84', /2[\s\S]*3[\s\S]*7/],
  ['what is 20% of 150?', /\b30\b/],
  ['simple interest on $1000 at 5% for 3 years', /\$?150/],
  ['a shirt costs $40 and is reduced by 25%. What is the new price?', /\$30/],
  ['how many minutes are between 9:30 and 11:15?', /105/],
];
rows(math, 'math', 'math');

// ---------------------------------------------------------------- casual language and spelling (25)
const casual = [
  ['wat is photosynthsis?', /photosynthesis/i],
  ['wuts 15% of 80', /\b12\b/],
  ['pls solve 2x + 3 = 11', /x = 4/],
  ['hw do i solve 3x = 12', /x = 4/],
  ['can u explain gravity pls', /gravity/i],
  ['wanna compare earth n mars', /Earth[\s\S]*Mars|Mars[\s\S]*Earth/],
  ['gimme a summary of photosynthesis', /photosynthesis/i],
  ['thx', /welcome|help|happy|glad/i],
  ['thanks!', /welcome|help|happy|glad/i],
  ['hi', /hello|hi\b|help/i],
  ['hello there', /hello|help/i],
  ['defn of osmosis', /osmosis.*membrane|membrane.*osmosis/i],
  ['whats teh boiling point of water', /100\s*(?:degrees?\s*C|celsius|°C)/i],
  ['explain photosynthesis 2 me', /photosynthesis/i],
  ['idk how to solve 2x = 10', /x = 5/],
  ['u know what photosynthesis is?', /photosynthesis/i],
  ['cn u tell me about mars', /Mars/i],
  ['wat is 10 + 5', /\b15\b/],
  ['how r u', /doing|ready|help|good/i],
  ['tell me bout black holes', /black hole/i],
  ['plz make this formal: we dont know', /We do not know/i],
  ['how 2 convert 5 km to miles', /3\.106/],
  ['wut day is it', /monday|tuesday|wednesday|thursday|friday|saturday|sunday/i],
  ['ok thanks', /welcome|help|happy|glad/i],
  ['srry i meant mars', /Mars/i, { turns: ['What is Earth?'] }],
];
rows(casual, 'casual', 'casual');
cases.push({
  id: 'casual-26', category: 'casual', question: 'no cap explain photosynthesis fr',
  check: result => /photosynthesis/i.test(result?.text || ''),
});

// ---------------------------------------------------------------- intent detection and agent selection (32)
const intent = [
  ['what is photosynthesis?', r => /photosynthesis/i.test(r.text) && r.sources?.length],
  ['compare Earth and Mars', r => /Earth/i.test(r.text) && /Mars/i.test(r.text) && /vs\.?|compare/i.test(r.heading || r.text)],
  ['quiz me on photosynthesis', r => r.kind === 'study' && r.study?.questions?.length >= 2],
  ['make study notes on photosynthesis', r => r.kind === 'study' && r.study?.notes?.length >= 1],
  ['summarize this: Photosynthesis converts light energy into chemical energy. Plants use it to grow. It releases oxygen.', r => /light energy|oxygen|chemical energy/i.test(r.text) && r.kind !== 'unavailable'],
  ['make this more formal: we dont know if its gonna work', r => /We do not know/i.test(r.text)],
  ['fix the grammar in this sentence: she go to school every day', r => /She goes to school/i.test(r.text)],
  ['solve 2x + 3 = 11', r => /x = 4/.test(r.text)],
  ["what's 2 + 2", r => /\b4\b/.test(r.text)],
  ['fix this JavaScript error: Cannot read properties of undefined', r => /undefined/i.test(r.text) && /optional|\?\.|check|before/i.test(r.text)],
  ['how do I center a div in CSS', r => /center/i.test(r.text) && r.sources?.length],
  ['what does Array.map do in JavaScript', r => /new array|map\(\)/i.test(r.text) && r.sources?.length],
  ['explain this Python error: IndentationError', r => /indent/i.test(r.text)],
  ['format this JSON: {"b":1,"a":2}', r => /"b": 1/.test(r.text) && /\n\s+"a": 2/.test(r.text)],
  ['write a JavaScript function to reverse a string', r => /reverse/i.test(r.text) && /function|=>/.test(r.text)],
  ['write a Python function to reverse a string', r => /def\s+\w+/.test(r.text) && /\[::-1\]|reversed/.test(r.text)],
  ['find my chemistry notes', r => r.kind === 'workspace' && /chemistry|reaction rates/i.test(r.heading || r.text)],
  ['organize my Study space', r => r.plan === true && /Study/i.test(r.text)],
  ['what are my open tabs', r => r.kind === 'workspace'],
  ['make a 20-minute study plan', r => r.plan === true && r.minutes === 20],
  ['what is the capital of France?', r => /Paris/i.test(r.text) && r.sources?.length],
  ['who wrote Romeo and Juliet?', r => /Shakespeare/i.test(r.text) && r.sources?.length],
  ['how tall is the Eiffel Tower?', r => /330/.test(r.text)],
  ['when was the Eiffel Tower built?', r => /1889/.test(r.text)],
  ['what is the price of AAPL stock?', r => /AAPL/.test(r.text) && (r.kind === 'market' || /market|closing/i.test(r.text))],
  ['open https://example.com', r => r.kind === 'address'],
  ['what is a black hole?', r => /black hole/i.test(r.text) && r.sources?.length],
  ['give me 3 bullet points about Mars', r => /Mars/i.test(r.text) && ((r.text.match(/^\s*[-*•]\s+/gm) || []).length >= 3 || r.points?.length === 3)],
  ['why is the sky blue?', r => /Rayleigh|scatter/i.test(r.text) && r.sources?.length],
  ['what is machine learning?', r => /machine learning/i.test(r.text) && r.sources?.length],
  ['who invented the telephone?', r => /Bell/i.test(r.text)],
  ['does Venus have moons?', r => /no moons|zero|0/i.test(r.text)],
];
rows(intent, 'intent', 'intent');

// ---------------------------------------------------------------- multi-turn context and follow-ups (25)
const multi = [
  [['What is photosynthesis?'], 'why does it matter?', /oxygen|food|energy/i],
  [['What is Earth?'], 'how many moons does it have?', /one|1 natural satellite|the Moon/i],
  [['What is Earth?'], 'how old is it?', /4\.54 billion/i],
  [['What is Earth?'], 'what about Mars?', /Mars/i],
  [['What is the Eiffel Tower?'], 'how tall is it?', /330/],
  [['What is the Eiffel Tower?'], 'when was it built?', /1889/],
  [['What is the Eiffel Tower?'], 'and its height?', /330/],
  [['Compare Earth and Mars.'], 'which one is bigger?', /Earth|larger|bigger/i],
  [['Compare Earth and Mars.'], 'how many more moons does Mars have?', /1 more moon/i],
  [['Compare Earth and Mars.'], 'put them in a table', r => Boolean(r.table || /Earth\s*\|\s*Mars/.test(r.text))],
  [['Compare Earth and Mars.'], 'show your sources', /Earth[\s\S]*Mars|Mars[\s\S]*Earth/],
  [['Compare Earth and Mars.'], 'what about Jupiter?', /Jupiter/],
  [['What is the Eiffel Tower?'], 'compare its height with the Burj Khalifa.', /828|Burj Khalifa has the larger/i],
  [['What is photosynthesis?'], 'explain that in one sentence', r => /photosynthesis/i.test(r.text) && (String(r.text).split(/[.!?]/).filter(s => s.trim()).length <= 3)],
  [['What is photosynthesis?'], 'simplify that', /plants|sunlight|food/i],
  [['What is photosynthesis?'], 'give me an example', /sunflower/i],
  [['What is photosynthesis?'], 'show your sources', r => (r.sources?.length || 0) >= 1 && /wikipedia/i.test(r.text)],
  [['What is photosynthesis?'], 'tell me more', /chlorophyll|glucose|oxygen/i],
  [['What is a black hole?'], 'what happens if you fall in?', /spaghettification|stretched|squeezed/i],
  [['What is a black hole?'], 'and a neutron star?', /neutron star/i],
  [['What is Earth?'], 'is it the biggest planet?', /Jupiter|largest rocky|not the largest/i],
  [['What is Earth?'], 'Earth is flat, right?', /round|sphere|planet|not flat/i],
  [['What is Mars?'], 'what is its temperature?', /-63|63 degrees/i],
  [['Tell me about the water cycle.'], 'what comes after evaporation?', /condensation/i],
  [['What is Earth?'], 'srry i meant Mars', /Mars/i],
];
multi.forEach(([turns, question, pattern], i) => {
  cases.push({
    id: `multi-${i + 1}`, category: 'multi-turn', turns, question,
    check: typeof pattern === 'function' ? pattern : R(pattern),
  });
});

// ---------------------------------------------------------------- clarification questions (18)
const clarify = [
  ['solve', /equation|solve what|example/i],
  ['translate this', /text|language|what/i],
  ['compare them', /which two|what two|two things|compare what/i],
  ['summarize this page', /open|paste|page|text/i],
  ["what's the latest?", /latest about|what topic|about what/i],
  ['fix my code', /paste|code|show/i],
  ['quiz me', /topic|subject|notes|what/i],
  ['what does this mean?', /word|sentence|which/i],
  ['help me decide', /options|choose|between|what/i],
  ['make a plan', /plan for|what do you want|topic|time/i],
  ['explain it', /explain what|what would you like|which/i],
  ['is it true?', /claim|statement|true about|what/i],
  ['more', /more about|what topic|which/i],
  ['who is that?', /who|name/i],
  ['how do I fix this?', /problem|error|what/i],
  ['can you help me with my homework?', /subject|question|topic/i],
  ['write something', /topic|what|kind/i],
  ['what is the best one?', /options|which|criteria|best/i],
];
rows(clarify, 'clarification', 'clarify');

// ---------------------------------------------------------------- source verification and contradictions (18)
const verify = [
  ['Is the Moon made of cheese?', r => /no\b|not made of cheese|rock/i.test(r.text) && r.sources?.length],
  ['Earth has three moons, right?', r => /one|1 natural satellite|not three|only/i.test(r.text)],
  ['Does Mars have three moons?', r => /two moons|2 moons|not three/i.test(r.text)],
  ['How tall is the Eiffel Tower?', r => /330/.test(r.text) && /\[1\]|wikipedia/i.test(r.text)],
  ['What causes the water cycle?', r => /evaporation|water/i.test(r.text) && r.sources?.length],
  ['According to sources, what is photosynthesis?', r => /plants|sunlight/i.test(r.text) && r.sources?.length],
  ['Does photosynthesis release oxygen?', r => /yes|releases oxygen|oxygen/i.test(r.text)],
  ['What colour is Mars?', r => /red/i.test(r.text)],
  ['Does the article say the Sun is a planet?', r => /star|not.*planet/i.test(r.text)],
  ['How much caffeine is in a cup of coffee?', r => /disagree|differ|95|150/i.test(r.text) && /disagree|differ|sources/i.test(r.text)],
  ['How tall is Big Ben?', r => /disagree|differ|96|100/i.test(r.text) && /disagree|differ|sources/i.test(r.text)],
  ['What is the population of Malta?', r => /disagree|differ|500,000|520,000/i.test(r.text) && /disagree|differ|sources/i.test(r.text)],
  ['What is the melting point of iron?', r => /1,538/.test(r.text)],
  ['Is the Great Wall of China visible from space?', r => /not visible|naked eye|no\b/i.test(r.text) && r.sources?.length],
  ['What does the source say about Mars moons?', r => /two moons|Phobos|Deimos/i.test(r.text)],
  ['Where did the Eiffel Tower get its name?', r => /Gustave Eiffel/i.test(r.text)],
  ['How deep is the ocean?', r => /10,935|Mariana/i.test(r.text)],
  ['What is the population of Earth?', r => /8 billion/i.test(r.text)],
];
rows(verify, 'verification', 'verify');

// ---------------------------------------------------------------- formatting, style and explanations (18)
const style = [
  ["Explain photosynthesis like I'm 10", r => /plants|sunlight/i.test(r.text) && !/chlorophyll absorbs light energy in the chloroplasts/i.test(r.text)],
  ['Explain photosynthesis in simple words', r => /plants|sunlight|food/i.test(r.text)],
  ['in one sentence, what is photosynthesis?', r => /photosynthesis/i.test(r.text) && String(r.text).split(/[.!?]/).filter(s => s.trim()).length <= 3],
  ['give me one sentence about Mars', r => /Mars/i.test(r.text) && String(r.text).split(/[.!?]/).filter(s => s.trim()).length <= 3],
  ['give me 3 bullet points about Earth', r => (String(r.text).match(/^\s*[-*•]\s+/gm) || []).length >= 3 || r.points?.length === 3],
  ['List 3 facts about Mars', r => (String(r.text).match(/^\s*(?:[-*•]|\d+[.)])\s+/gm) || []).length >= 3 || r.points?.length === 3],
  ['Make this more formal: we dont know if its gonna work', r => /We do not know/.test(r.text)],
  ['Rewrite this to be more concise: In my personal opinion, I believe that we should consider the possibility of studying tonight.', r => /study tonight/i.test(r.text) && r.text.length < 120],
  ['What is photosynthesis? Be concise.', r => /photosynthesis/i.test(r.text) && r.text.length < 600],
  ['Explain gravity in detail', r => /gravity/i.test(r.text) && (r.points?.length >= 2 || r.sources?.length)],
  ['Explain black holes step by step', r => /black hole/i.test(r.text) && /(?:^|\n)\s*(?:1[.)]|step 1)/i.test(r.text)],
  ['Answer briefly: what is Mars?', r => /Mars/i.test(r.text) && r.text.length < 500],
  ['What is Earth?', r => /Earth/i.test(r.heading || r.text) && /\n[-*]\s|points|\[1\]/i.test(r.text)],
  ['Use bullet points to explain gravity.', r => (String(r.text).match(/^\s*[-*•]\s+/gm) || []).length >= 2 || r.points?.length >= 2],
  ["Explain the hardest part of photosynthesis simply", r => /plants|sunlight|energy/i.test(r.text)],
  ["What is a black hole? Explain like I'm five.", r => /black hole/i.test(r.text) && r.text.length < 900],
  ['What is gravity?', r => /gravity/i.test(r.text) && !/<script|<\/?[a-z]+>/i.test(r.text)],
  ['Summarize these sources', r => r.kind === 'unavailable' || /no|source|passage|summary/i.test(r.text), { turns: ['What is photosynthesis?'] }],
];
rows(style, 'style', 'style');

// ---------------------------------------------------------------- coding assistance (22)
const code = [
  ['format this JSON: {"b":1,"a":2}', r => /"b": 1/.test(r.text) && /\n\s+"a": 2/.test(r.text)],
  ['is this JSON valid? {"a": 1}', r => /valid/i.test(r.text) && !/not valid|invalid/i.test(r.text)],
  ['is this JSON valid? {a: 1}', r => /invalid|not valid/i.test(r.text)],
  ['base64 encode hello', r => /aGVsbG8=/.test(r.text)],
  ['decode base64 aGVsbG8=', r => /\bhello\b/i.test(r.text)],
  ['url encode hello world', r => /hello%20world/.test(r.text)],
  ['url decode hello%20world', r => /hello world/i.test(r.text)],
  ['escape HTML: <script>alert(1)</script>', r => /&lt;script&gt;/.test(r.text)],
  ['unescape HTML: &lt;b&gt;hi&lt;/b&gt;', r => /<b>hi<\/b>/.test(r.text)],
  ["convert 'hello world' to snake_case", r => /hello_world/.test(r.text)],
  ["convert 'hello world' to kebab-case", r => /hello-world/.test(r.text)],
  ["convert 'hello world' to camelCase", r => /helloWorld/.test(r.text)],
  ["explain this error: TypeError: Cannot read properties of undefined (reading 'map')", r => /undefined/i.test(r.text) && /array|before|optional|\?\./i.test(r.text)],
  ['what does CORS error mean?', r => /cross-origin|cross origin/i.test(r.text)],
  ['why am I getting a 404 error?', r => /not found|does not exist|wrong url/i.test(r.text)],
  ['how do I center a div in CSS', r => /center/i.test(r.text) && r.sources?.length],
  ['what does Array.map do in JavaScript', r => /new array|map\(\)/i.test(r.text) && r.sources?.length],
  ['write a JavaScript function to reverse a string', r => /reverse/i.test(r.text) && /function|=>/.test(r.text)],
  ['write a Python function to reverse a string', r => /def\s+\w+/.test(r.text) && /\[::-1\]|reversed/.test(r.text)],
  ['explain this code: const doubled = [1, 2, 3].map(n => n * 2)', r => /double|multipl|2, 4, 6|\[2,4,6\]/i.test(r.text)],
  ['what is a closure in JavaScript', r => /surrounding state|inner function|outer/i.test(r.text) && r.sources?.length],
  ['how do I make a fetch request in JavaScript', r => /fetch\(/.test(r.text)],
];
rows(code, 'coding', 'code');

// ---------------------------------------------------------------- current information detection (15)
const fresh = [
  ["what's the latest AI news", r => /date|2026|news|latest/i.test(r.text) && r.sources?.length > 0],
  ['latest version of React', r => /current|latest|date|verify|cannot check|can.t check/i.test(r.text) && !/\bReact\s+\d+\.\d+/i.test(r.text)],
  ['bitcoin price today', r => /live|current|cannot|can.t|couldn.t|price/i.test(r.text) && !/\$\s?\d[\d,]*/.test(r.text)],
  ["what's the weather in London?", r => /weather|live|current|cannot|can.t|couldn.t/i.test(r.text) && !/\d+\s?°/.test(r.text)],
  ['who is the current US president?', r => /current|date|2025|Trump/i.test(r.text)],
  ['today’s stock price of AAPL', r => /AAPL/.test(r.text) && /closing|market|recorded|not a live/i.test(r.text)],
  ['who won the 2026 World Cup?', r => /verify|cannot|can.t|current|recent|source/i.test(r.text)],
  ['what is the newest iPhone?', r => /latest|current|verify|cannot|can.t/i.test(r.text) && !/iPhone \d+/i.test(r.text)],
  ['what time is it in Tokyo?', r => /Tokyo/i.test(r.text) && /\d{1,2}:\d{2}/.test(r.text)],
  ['what time is it in London?', r => /London/i.test(r.text) && /\d{1,2}:\d{2}/.test(r.text)],
  ['what time is it?', r => /\d{1,2}:\d{2}/.test(r.text)],
  ['latest news on Mars exploration', r => /news|date|2026|latest/i.test(r.text) && r.sources?.length > 0],
  ['price of a gallon of milk', r => /price|live|current|cannot|can.t/i.test(r.text) && !/\$\s?\d/.test(r.text)],
  ['what happened in the news today?', r => /news|live|current|cannot|can.t|web/i.test(r.text)],
  ['current exchange rate USD to EUR', r => /ECB|European Central Bank/i.test(r.text) && /\d{4}-\d{2}-\d{2}/.test(r.text)],
];
rows(fresh, 'freshness', 'fresh');

// ---------------------------------------------------------------- opt-in memory and personalization (13)
const memory = [
  ['Remember that I prefer concise answers.', r => /remember/i.test(r.text) && /concise answers/i.test(r.text)],
  ['What is my name?', r => /Sam/.test(r.text), { turns: ['Remember that my name is Sam.'] }],
  ['What am I learning?', r => /Spanish/i.test(r.text), { turns: ['Remember that I am learning Spanish.'] }],
  ['Remember that my password is hunter2.', r => /privacy|don.t store|not store/i.test(r.text)],
  ['Remember that my card number is 4111 1111 1111 1111.', r => /privacy|don.t store|not store/i.test(r.text)],
  ['Remember that I prefer short answers with examples for 7 days.', r => /forgotten after|remember/i.test(r.text)],
  ['Forget about Vim', r => /removed 1 memory/i.test(r.text), { turns: ['Remember that my favourite editor is Vim.'] }],
  ['What do you remember?', r => /pizza/i.test(r.text), { turns: ['Remember that I love pizza.'] }],
  ['What is photosynthesis?', r => /photosynthesis/i.test(r.text) && r.text.length < 700, { turns: ['Remember that I prefer concise answers.'] }],
  ['What is Earth?', r => /Earth/i.test(r.text) && (/^\s*[-*•]\s+/m.test(r.text) || r.points?.length >= 2), { turns: ['Remember that I prefer bullet point answers.'] }],
  ['Forget everything', r => /forgot|cleared|removed|no memories/i.test(r.text), { turns: ['Remember that I love pizza.', 'Remember that my name is Sam.'] }],
  ['What is Mars?', r => /Mars/i.test(r.text) && r.text.length < 700, { turns: ['Remember that I prefer concise answers.'] }],
  ['What do you remember?', r => /pizza/i.test(r.text), { turns: ['Remember that I love pizza.'] }],
];
rows(memory, 'memory', 'memory');

// ---------------------------------------------------------------- repetition and response hygiene (10)
const hygiene = [
  ['What is photosynthesis?', r => /photosynthesis/i.test(r.text) && /again|asked|above|earlier/i.test(r.text), { turns: ['What is photosynthesis?'] }],
  ['and?', r => /more|complete|what about|ask|question/i.test(r.text), { turns: ['What is Earth?'] }],
  ['Show your sources', r => /wikipedia/i.test(r.text), { turns: ['What is Earth?'] }],
  ['?', r => /question|ask|what/i.test(r.text)],
  ['   ', r => /question|ask|type/i.test(r.text)],
  ['asdfghjkl', r => /understand|full question|didn.t|try|help/i.test(r.text)],
  ['solve 2x + 3 = 11 again', r => /x = 4/.test(r.text)],
  ['Tell me more', r => /more about|topic|what/i.test(r.text)],
  ['What is Mars?', r => Array.isArray(r.points) && new Set(r.points).size === r.points.length],
  ['What is Earth?', r => !/(.{40,})\1/.test(r.text)],
];
rows(hygiene, 'hygiene', 'hygiene');


// ---------------------------------------------------------------- v5 intelligence expansion (56)
// These cases target the next layer: evidence confidence, richer references,
// genuinely ambiguous follow-ups, compound requests, casual abbreviations,
// math checks and honest fallbacks. They were written before the v5 changes.

const confidence = [
  ['What is photosynthesis?', r => r.confidence?.level && /Confidence:/i.test(r.text)],
  ['How many moons does Earth have?', r => r.confidence?.level && /one natural satellite|the Moon/i.test(r.text)],
  ['How much caffeine is in a cup of coffee?', r => /disagree|differ/i.test(r.text) && ['low', 'medium'].includes(r.confidence?.level)],
  ['What is the capital of France?', r => /Paris/i.test(r.text) && /Confidence:/i.test(r.text)],
  ['How tall is the Eiffel Tower?', r => /330/.test(r.text) && r.confidence?.level],
  ['Does Mars have three moons?', r => /two moons|not three/i.test(r.text) && r.verified === 'no' && r.confidence?.level],
  ['What is the melting point of iron?', r => /1,538/.test(r.text) && /Confidence:/i.test(r.text)],
  ['What causes the water cycle?', r => /evaporation|water/i.test(r.text) && r.confidence?.reasons?.length],
  ['What is the population of Earth?', r => /8 billion/i.test(r.text) && r.confidence?.level],
  ['What is the population of Atlantis?', r => (r.kind === 'unavailable' || r.confidence?.level === 'low') && !/population (?:is|of) [\d,]{4,}/i.test(r.text)],
];
rows(confidence, 'confidence', 'confidence');

const context = [
  [['What is Earth?'], 'what about Jupiter?', r => /Jupiter/i.test(r.text)],
  [['Compare Earth and Mars.'], 'what does the other one say?', r => /Mars|Earth/i.test(r.text) && r.kind !== 'unavailable'],
  [['Compare Earth and Mars.'], 'and the first one?', r => /Earth/i.test(r.text) && r.kind !== 'unavailable'],
  [['What is Earth?'], 'compare it with the Moon', r => /Earth[\s\S]*Moon|Moon[\s\S]*Earth/i.test(r.text)],
  [['Why is the sky blue?'], 'why is that true?', r => /scatter|Rayleigh/i.test(r.text)],
  [['What is Mars?'], 'what is its temperature?', r => /-63|63 degrees/i.test(r.text)],
  [['What is France?'], 'what is its capital?', r => /Paris/i.test(r.text)],
  [['What is the Eiffel Tower?'], 'and how tall is that?', r => /330/.test(r.text)],
  [['What is photosynthesis?'], 'explain that to a 10 year old', r => /plants|sunlight|food/i.test(r.text)],
  [['What is Earth?'], 'is it bigger than Mars?', r => /Earth|larger|bigger|Jupiter/i.test(r.text)],
  [['What is Earth?'], 'what is the second source?', r => /source|citation|Earth/i.test(r.text) && r.kind !== 'unavailable'],
  [['What is a black hole?'], 'why does that happen?', r => /gravity|escape|event horizon/i.test(r.text)],
];
context.forEach(([turns, question, pattern], i) => cases.push({
  id: `context-v5-${i + 1}`, category: 'context-v5', turns, question,
  check: typeof pattern === 'function' ? pattern : R(pattern),
}));

const ambiguity = [
  ['convert it', /what|value|unit|convert/i],
  ['what about the other one?', /which|option|two|other|topic/i],
  ['which one is better?', /options|criteria|which|compare/i],
  ['explain the second one', /which|second|topic|source/i],
  ['do that', /what|which|task|ask/i],
  ['how much?', /how much|what|quantity|amount/i],
];
rows(ambiguity, 'ambiguity-v5', 'ambiguous');

const multipart = [
  ['research photosynthesis and then quiz me on it', r => r.coordinator?.steps?.length >= 2 && r.study?.questions?.length >= 2],
  ['look up photosynthesis, then make study notes on it', r => r.coordinator?.steps?.length >= 2 && /photosynthesis/i.test(r.text)],
  ['compare Earth and Mars and summarize the differences', r => r.coordinator?.steps?.length >= 2 && r.kind !== 'unavailable'],
  ['research the Eiffel Tower and create a quiz about it', r => r.coordinator?.steps?.length >= 2 && r.kind !== 'unavailable'],
  ['look up black holes, then explain the result simply', r => r.coordinator?.steps?.length >= 2 && /black hole/i.test(r.text)],
];
rows(multipart, 'multipart-v5', 'multipart');

const casualV5 = [
  ['btw wat is photosynthsis', /photosynthesis/i],
  ['pls cmpare earth n mars', /Earth[\s\S]*Mars|Mars[\s\S]*Earth/i],
  ['u know wat a black hole is?', /black hole/i],
  ['hw tall is teh eiffel tower', /330/],
  ['wuts the temp on mars?', /-63|63 degrees/i],
  ['gimme 3 facts bout mars', r => (String(r.text).match(/^\s*[-*•]\s+/gm) || []).length >= 3 || r.points?.length >= 3],
];
rows(casualV5, 'casual-v5', 'casual-v5');

const mathCheck = [
  ['if 3 apples cost $2.40, how much do 7 apples cost?', r => /\$5\.60/.test(r.text) && /check/i.test(r.text)],
  ['solve x^2 - 5x + 6 = 0', r => /x = 2[\s\S]*x = 3|x = 3[\s\S]*x = 2/.test(r.text) && /check/i.test(r.text)],
  ['solve 2x + y = 7 and x - y = 2', r => /x = 3[\s\S]*y = 1/.test(r.text) && /check/i.test(r.text)],
  ['a train travels 120 km in 2 hours. What is its average speed?', r => /60\s*km\/h/i.test(r.text) && /check/i.test(r.text)],
  ['simple interest on $1000 at 5% for 3 years', r => /\$150/.test(r.text) && /total amount/i.test(r.text)],
  ['what is the average of 4, 8, 15, 16, 23 and 42?', r => /\b18\b/.test(r.text) && /step/i.test(r.text)],
];
rows(mathCheck, 'math-v5', 'math-v5');

const fallback = [
  ['what is the current price of bitcoin?', r => /cannot|can.t|couldn.t|live|price/i.test(r.text) && !/\$\s?\d/.test(r.text)],
  ['what is the weather in Paris right now?', r => /weather|live|current|cannot|can.t/i.test(r.text) && !/\d+\s?°/.test(r.text)],
  ['who won the 2026 World Cup?', r => /verify|cannot|can.t|current|recent|source/i.test(r.text)],
  ['What is quuxolotl?', r => r.kind === 'unavailable' || /couldn.t|cannot|no .*found|verify/i.test(r.text)],
  ['latest version of Firefox', r => /current|latest|verify|cannot|can.t/i.test(r.text) && !/Firefox\s+\d+\.\d+/i.test(r.text)],
  ['summarize this page', r => r.clarify === true],
  ['solve', r => r.clarify === true],
  ['asdfghjkl', r => r.clarify === true],
];
rows(fallback, 'fallback-v5', 'fallback-v5');

export const totalQuestions = cases.length;
export default cases;
