// Narrow transformations for text the user actually supplied. No source
// lookup, invented tasks, or side effects on the user's notes.
const prefix = /^(?:(?:can|could|would) you\s+)?(?:please\s+)?/i;
const imperativeVerbs = new Set(('accept acknowledge add adjust advise allow answer approve arrange ask attach avoid be book bring buy call cancel change ' +
  'check choose clean clear close collect come complete confirm contact copy correct cover create cut delete deliver describe discuss do ' +
  'download draft drop email ensure explain fill find finish fix follow forward get give go grant hand help hold include invite join keep ' +
  'leave let look mail make meet move open order pass pay pick place post prepare print process provide put read record refund remember ' +
  'remind remove reply report request reschedule respond return review revise run save schedule send share show sign speak start stop ' +
  'submit take tell text transfer try turn update upload use verify wait walk wash watch work write').split(' '));

export function politeRequest(input) {
  const line = input.replace(/^(?:["“])(.+?)["”]$/u, '$1').trim().replace(/[?.!]+$/, '');
  if (!line || line.length > 450 || /[.?!]\s+(?=[A-Z])|[\r\n]/.test(line)) return null;
  let command = line.replace(/^(?:please |kindly )?(?:(?:would|could|will|can) you |(?:i (?:need|want)|i'd like) you to )?(?:please |kindly )?/i, '')
    .replace(/,? please$/i, '').replace(/^(?:don't|don’t) /i, 'not ').replace(/^do not /i, 'not ');
  const verb = /^(?:not )?([a-z]+)\b/i.exec(command)?.[1]?.toLowerCase();
  if (!verb || !imperativeVerbs.has(verb)) return null;
  command = command[0].toLowerCase() + command.slice(1);
  return 'Could you please ' + command + '?';
}

const listAction = /^(?:(?:turn|change|convert|make|put|format|organize|organise) (?:this|that|these|the following|it)(?: (?:list|items|steps|text|tasks|points))? (?:in|into|as) (?:a )?(checklist|(?:numbered|bulleted|bullet) list|bullet points)|(?:create|make|build) (?:a )?(checklist|numbered list|bullet points)(?: (?:of|from)(?: this| these| the following)?)?|(?:sort|alphabetize|alphabetise|order|deduplicate|dedupe|remove duplicates from)(?: (?:these|this|the|my|following|list|names|words|items|lines|numbers|in|ascending|descending|alphabetical|alphabetically|numerically|order|and|remove|duplicates)){0,12})$/i;

function listLines(content) {
  const separator = content.includes('\n') ? /\n/ : content.includes(';') ? /;/ : /,/;
  if (!content.includes('\n') && /["“”]/.test(content) && separator.test(content)) return null;
  return content.split(separator).map(part => part.trim().replace(/^(?:[-*•]|\d+[.)])\s+/, '')).filter(Boolean);
}

export function listReply(input) {
  if (typeof input !== 'string' || input.length > 6000) return null;
  const parts = /^([^:\n]{1,160})\s*(?::|\n)([\s\S]*)$/.exec(input.trim().replace(prefix, ''));
  if (!parts) return null;
  const action = parts[1].trim().toLowerCase();
  const match = listAction.exec(action);
  if (!match) return null;
  const type = match[1] || match[2];
  const base = { kind: 'local', label: type ? 'Organizer' : 'Writer', agent: 'writer', private: true, sources: [] };
  const clarify = text => ({ ...base, clarify: true, text, heading: 'List input' });
  const content = parts[2].trim();
  if (!content) return clarify('Add the items after the command, one per line.');
  let items = listLines(content);
  if (!items) return clarify('Put each item on a separate line so I can preserve its punctuation and quotation marks.');
  if (items.length > 150) return clarify('Use at most 150 items per list.');
  if (!items.length) return clarify('Add at least one item for your list.');
  if (type) {
    const tasks = type === 'checklist';
    const numbered = type === 'numbered list';
    const lines = items.map((item, i) => {
      const start = tasks ? (/^\[[xX ]\] /.test(item) ? '- ' : '- [ ] ') : numbered ? (i + 1) + '. ' : '- ';
      return start + item;
    });
    return { ...base, heading: tasks ? 'Checklist' : 'List', text: lines.join('\n'), list: items };
  }
  if (/\b(?:duplicates|deduplicate|dedupe)\b/.test(action)) items = [...new Set(items)];
  const sort = /^(?:sort|alphabetize|alphabetise|order)/.test(action);
  if (sort) {
    const numeric = /\b(?:numbers|numerically)\b/.test(action);
    if (numeric && items.some(item => !/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(item) || Math.abs(Number(item)) > Number.MAX_SAFE_INTEGER)) {
      return clarify('Use one ordinary decimal number per item, without thousands separators.');
    }
    const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
    const direction = action.includes('descending') ? -1 : 1;
    items.sort((a, b) => direction * (numeric ? Number(a) - Number(b) : collator.compare(a, b)));
  }
  return { ...base, heading: sort ? 'Sorted list' : 'Unique items', text: items.join('\n'), list: items };
}

export function writingIntent(input) {
  const action = String(input || '').trim().replace(prefix, '').split(/[:\n“"]/)[0];
  if (/\b(?:code|program|python|function|javascript|sql|query|translate|spanish|french)\b/i.test(action)) return false;
  return /^(?:make|rephrase|rewrite|revise|fix|edit|polish|correct|change|turn|proofread|shorten|tighten|trim|improve)\b/i.test(action)
    && /\b(?:polite(?:ly)?|formal|professionally?|professional|less formal|casual|grammar|spelling|shorter|concise|clearer|proofread|rephrase|rewrite|shorten|polish|typos?)\b/i.test(action);
}
