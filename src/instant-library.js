// A small offline glossary for frequent classroom and programming terms.
// The language is original. More words are available by explicit dictionary lookup.
export const glossary = new Map(Object.entries({
  algorithm: 'A finite series of steps for solving a problem or completing a task.',
  ai: 'Artificial intelligence is the ability of computer systems to perform tasks such as recognizing patterns, understanding language and making predictions.',
  api: 'An application programming interface defines how software can request data or actions from another program.',
  atom: 'The smallest unit of an element that retains its chemical identity.',
  browser: 'A program that retrieves web pages and displays them for you to use.',
  cache: 'Temporary storage that lets a program reuse previously fetched or computed data.',
  catalyst: 'A substance that speeds up a chemical reaction without being consumed overall.',
  cell: 'The smallest living unit of an organism.',
  chlorophyll: 'A green pigment that absorbs light energy for photosynthesis.',
  closure: 'A function together with the variables it can still access from its enclosing scope.',
  compiler: 'A program that translates code from one language to another, often into machine code.',
  css: 'Cascading Style Sheets is a language that controls the appearance and layout of web pages.',
  density: 'Mass per unit of volume.',
  derivative: 'The instantaneous rate of change of a function with respect to its input.',
  dna: 'Deoxyribonucleic acid, the molecule that stores genetic instructions in living cells.',
  ecosystem: 'A community of organisms and the physical environment they interact with.',
  empathy: 'The ability to understand or share another person’s feelings.',
  entropy: 'A measure of how many microscopic arrangements can produce the same observable state of a system.',
  ephemeral: 'Lasting for a very short time.',
  gravity: 'The attraction between objects with mass, described in relativity as the curvature of spacetime.',
  hypothesis: 'A proposed explanation that can be tested against evidence.',
  html: 'HyperText Markup Language defines the content and structure of web pages.',
  inertia: 'The tendency of an object to maintain its velocity unless a net force acts on it.',
  json: 'JavaScript Object Notation, a text format for sharing structured data.',
  latency: 'The delay between sending a request and receiving a response.',
  metaphor: 'A figure of speech that describes one thing as another to suggest a shared quality.',
  mitochondria: 'Structures inside many cells that convert energy from food into ATP.',
  momentum: 'In classical mechanics, an object’s mass multiplied by its velocity.',
  orbit: 'The curved path of an object moving around another object under the influence of gravity.',
  osmosis: 'The movement of a solvent across a selectively permeable membrane toward lower solvent chemical potential.',
  photosynthesis: 'The process by which plants, algae and some bacteria use light to make sugars from carbon dioxide and water.',
  recursion: 'Solving a problem by applying the same procedure to smaller versions of it until a base case is reached.',
  resilience: 'The ability to recover or adapt after a setback.',
  serendipity: 'Finding something valuable or pleasant by chance.',
  ubiquitous: 'Present or seemingly present everywhere.',
  velocity: 'The rate at which position changes, including the direction of motion.',
  argument: 'A value passed into a function when it is called.',
  array: 'An ordered collection of values, usually stored at numbered positions called indexes.',
  async: 'A keyword or pattern that lets a program start work and continue other work while waiting for a result.',
  boolean: 'A value that is either true or false.',
  class: 'A blueprint for creating objects that share the same data fields and methods.',
  database: 'An organized store of data that a program can read, change and query.',
  function: 'A named block of code that takes inputs, runs a task and can return a result.',
  framework: 'A reusable structure of code, rules and tools that helps build an application.',
  git: 'A version control system that records changes to files so you can compare, undo and share them.',
  http: 'The protocol browsers and servers use to request and send web pages and other resources.',
  integer: 'A whole number with no fractional part, such as -3, 0 or 12.',
  library: 'A collection of ready-made code that an application can call to do common tasks.',
  loop: 'A programming structure that repeats a block of code until a condition is met or the items end.',
  method: 'A function attached to an object or class that uses or changes that object.',
  null: 'A special value that means “no value” or “nothing here”.',
  object: 'A bundle of related data and behaviour stored under named properties.',
  oop: 'Object-oriented programming is a style that organises code around objects that hold data and methods.',
  parameter: 'A named input in a function definition that receives a value when the function is called.',
  pointer: 'A value that stores the memory address of another value.',
  promise: 'An object that represents work that may finish later, and lets code react to success or failure.',
  process: 'A running program with its own memory and resources.',
  queue: 'A data structure that removes items in the order they were added: first in, first out.',
  regex: 'A regular expression is a pattern used to find, check or replace text.',
  sql: 'Structured Query Language is a language for reading and changing data in relational databases.',
  stack: 'A data structure that removes the most recently added item first: last in, first out.',
  string: 'A sequence of characters used to store text.',
  thread: 'A single path of execution inside a process; many threads can share one process.',
  variable: 'A named place in a program that stores a value which can be read or changed.',
}));

// Terms that also make sense as a direct “what is a …” question without
// changing ordinary “what is photosynthesis?” searches.
const programmingTerms = new Set(['argument', 'array', 'async', 'boolean', 'class', 'closure', 'database', 'function', 'framework', 'git', 'http', 'integer', 'library', 'loop', 'method', 'null', 'object', 'oop', 'parameter', 'pointer', 'promise', 'process', 'queue', 'regex', 'sql', 'stack', 'string', 'thread', 'variable', 'recursion', 'api', 'json', 'html', 'css']);
export const isProgrammingTerm = word => programmingTerms.has(word);

const mdn = 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/';
const python = 'https://docs.python.org/3/tutorial/';
const git = 'https://git-scm.com/docs/';
const snippets = [
  [/^(?:git status|(?:git )?(?:show|check) git status)$/, 'git status', 'Show changed and untracked files', git + 'git-status'],
  [/^git (?:list |show )?(?:local )?branch(?:es)?$/, 'git branch --list', 'List local branches', git + 'git-branch'],
  [/^git (?:current branch|branch --show-current)$/, 'git branch --show-current', 'Show the current branch', git + 'git-branch'],
  [/^git (?:log|history)(?: --oneline)?$/, 'git log --oneline -10', 'Read the latest ten commits', git + 'git-log'],
  [/^git diff$/, 'git diff', 'Show unstaged changes', git + 'git-diff'],
  [/^(?:npm (?:run|scripts|list scripts)|list npm scripts)$/, 'npm run', 'List available package scripts', 'https://docs.npmjs.com/cli/commands/npm-run'],
  [/^(?:node(?:\.js)? (?:--version|version|-v)|check node version)$/, 'node --version', 'Print the installed Node.js version', 'https://nodejs.org/api/cli.html'],
  [/^(?:ls|list files|shell list files|linux list files)$/, 'ls -la', 'List files with details, including hidden files', 'https://www.gnu.org/software/coreutils/manual/html_node/ls-invocation.html'],
  [/^(?:pwd|(?:show |print )?(?:current|working) directory)$/, 'pwd', 'Show the current directory', 'https://www.gnu.org/software/coreutils/manual/html_node/pwd-invocation.html'],
  [/^(?:python|py) (?:for loop|loop|range)$/, 'for i in range(5): print(i)', 'Print the numbers 0 through 4', python + 'controlflow.html'],
  [/^(?:python|py) (?:sort(?: list)?|sorted)$/, 'sorted([3, 1, 2])', 'Return a new list in ascending order', python + 'datastructures.html'],
  [/^(?:python|py) (?:reverse(?: list|string)?)$/, 'items[::-1]', 'Return a reversed copy of a list or string', python + 'introduction.html'],
  [/^(?:python|py) (?:list comprehension|square numbers)$/, '[n ** 2 for n in range(5)]', 'Build a list of squares', python + 'datastructures.html'],
  [/^(?:python|py) (?:print|hello world)$/, 'print("Hello, world!")', 'Write a line to the console', python + 'inputoutput.html'],
  [/^(?:js|javascript) (?:array[. ])?map(?:\(\))?$/, '[1, 2, 3].map(n => n * 2)', 'Double each number in an array', mdn + 'Array/map'],
  [/^(?:js|javascript) (?:array[. ])?filter(?:\(\))?$/, 'items.filter(n => n > 0)', 'Keep positive values', mdn + 'Array/filter'],
  [/^(?:js|javascript) (?:array[. ])?(?:sort|sort array)$/, '[...items].sort((a, b) => a - b)', 'Sort a copy in numeric order', mdn + 'Array/sort'],
  [/^(?:js|javascript) (?:array[. ])?(?:reduce|sum|sum array)$/, 'items.reduce((a, b) => a + b, 0)', 'Calculate the sum of an array', mdn + 'Array/reduce'],
  [/^(?:js|javascript) (?:remove duplicates|unique array)$/, '[...new Set(items)]', 'Remove duplicate values', mdn + 'Set'],
  [/^(?:js|javascript) (?:for loop|loop)$/, 'for (const item of items) console.log(item)', 'Print each item in order', 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Statements/for...of'],
  [/^(?:js|javascript) (?:fetch|fetch json)$/, "const data = await (await fetch('/data.json')).json()", 'Read a JSON file from the same site', 'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch'],
  [/^(?:js|javascript) (?:hello world|print|console.log)$/, 'console.log("Hello, world!")', 'Write a line to the console', 'https://developer.mozilla.org/en-US/docs/Web/API/console/log_static'],
  [/^css (?:center|center div|center a div|center flex)$/, 'display: grid; place-items: center;', 'Center child elements in a grid container', 'https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/place-items'],
  [/^sql (?:select|select all)$/, 'SELECT * FROM items LIMIT 10;', 'Read up to ten rows from a table', 'https://www.postgresql.org/docs/current/sql-select.html'],
];

export function snippetFor(query) {
  const term = query.toLowerCase().replace(/^(?:(?:show me |give me )?(?:a )?(?:code|snippet|command|example)(?: for)?[: ]+|how (?:do i|to) )/, '')
    .replace(/\s+(?:example|snippet|command|syntax)$/, '');
  const match = snippets.find(([pattern]) => pattern.test(term));
  if (!match) return null;
  const [, value, detail, url] = match;
  return { kind: 'snippet', label: 'Code', value, detail, url };
}
