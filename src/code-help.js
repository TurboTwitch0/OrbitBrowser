import { prettyJson, traceArray } from './code-trace.js';
import { codeGuide } from './code-guides.js';

// Deterministic offline coding help: safe developer tools, common error
// explanations, small snippets and code reading. No network or model is used.

const local = (heading, text) => ({
  kind: 'local', label: 'Code', agent: 'build', private: true, coding: true, heading, sources: [], text,
});

const errorHelp = [
  [/cannot read propert(?:y|ies) of undefined|undefined \(reading/i, 'TypeError: reading a property of undefined', 'This error means you tried to use a property or method on something that is undefined. For example, calling .map() on items before items has a value.\n\nHow to fix it:\n- Check that the variable is set before you use it.\n- Use optional chaining: items?.map(...).\n- Default to an empty array: (items ?? []).map(...).\n- In React, check the data has loaded before rendering the list.'],
  [/cannot read propert(?:y|ies) of null/i, 'TypeError: reading a property of null', 'This error means the value is null. null is an empty value, so reading name or calling a method on it fails.\n\nHow to fix it:\n- Check where the value should be set and why it is still null.\n- Use optional chaining: value?.name.\n- Provide a fallback: const name = user?.name ?? "Guest";'],
  [/indentationerror/i, 'IndentationError explained', 'Python uses indentation to show which lines belong inside a block. An IndentationError means a line has the wrong number of spaces.\n\nHow to fix it:\n- Use 4 spaces for each level, not a mix of tabs and spaces.\n- Put a colon at the end of if, for, while, def and class lines.\n- Indent every line inside that block by one level.'],
  [/\bcors\b/i, 'CORS error explained', 'A CORS error means the browser blocked a cross-origin request. The page and the API are on different origins, and the server response did not allow your origin.\n\nHow to fix it:\n- Allow your origin on the server with an Access-Control-Allow-Origin header.\n- Answer OPTIONS preflight requests on the server.\n- Do not put an API secret key in front-end code. Call the API through your own server route instead.'],
  [/\b404\b/i, '404 Not Found explained', 'A 404 Not Found status means the server received the request but did not provide a resource for that path. The most common cause is a wrong URL. The file may have moved, or the route may not exist.\n\nHow to fix it:\n- Check the URL and path spelling, including upper and lower case.\n- Make sure the server or host has a route for that path.\n- Check the request method (GET, POST) matches the route.'],
  [/\b500\b|internal server error/i, '500 Internal Server Error explained', 'A 500 error means the server threw an error while handling the request. The problem is usually in server code, not in the browser.\n\nHow to fix it:\n- Read the server log for the stack trace at the time of the request.\n- Check for a missing input check, a failed database call or an unset environment variable.\n- Return a small JSON error shape so the client can show a useful message.'],
  [/referenceerror.*(\w+)\s+is not defined/i, 'ReferenceError: variable is not defined', 'JavaScript could not find a variable or function with that name.\n\nHow to fix it:\n- Check the spelling and capital letters.\n- Declare the variable with const, let or var before you use it.\n- Make sure the function is imported or defined in this file.'],
  [/syntaxerror|unexpected token/i, 'SyntaxError explained', 'JavaScript could not parse the code. A bracket, quote or comma is missing or in the wrong place.\n\nHow to fix it:\n- Check the line the error names and the line before it.\n- Count opening and closing brackets, braces and quotes.\n- Validate JSON separately if the input came from JSON.parse.'],
  [/\bnan\b/i, 'NaN explained', 'NaN means "Not a Number". A math operation received a value that could not be converted to a number, often from a form field or missing data.\n\nHow to fix it:\n- Convert with Number(value) and check Number.isFinite(Number(value)).\n- Provide a default value such as 0.\n- Show a clear message when the input is empty or not numeric.'],
];

function base64Encode(text) {
  if (typeof Buffer !== 'undefined') return Buffer.from(text, 'utf8').toString('base64');
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64Decode(text) {
  if (!/^[a-z0-9+/]+={0,2}$/i.test(text)) throw new Error('Expected standard Base64.');
  const binary = atob(text);
  const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

const escapeHtml = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const unescapeHtml = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&');

function splitWords(text) {
  return String(text).trim().replace(/^['"]|['"]$/g, '').split(/[\s_-]+/).filter(Boolean);
}

function caseConvert(text, target) {
  const words = splitWords(text);
  if (!words.length) return '';
  const lower = words.map(word => word.toLowerCase());
  const cap = word => word[0].toUpperCase() + word.slice(1);
  switch (target) {
    case 'snake': return lower.join('_');
    case 'kebab': return lower.join('-');
    case 'camel': return lower[0] + lower.slice(1).map(cap).join('');
    case 'pascal': return lower.map(cap).join('');
    case 'title': return lower.map(cap).join(' ');
    default: return text;
  }
}

// A pasted snippet must never become a public documentation query.
export function containsCode(text) {
  return typeof text === 'string' && (/[{}\n\r]|=>|```|(?:^|\s)(?:const|let|var|def|class|import|function|return|SELECT)\s+\w+/.test(text) ||
    /\b(?:this|my|following) (?:code|program|script|error|snippet|function|query)\s*[:\-]|<\/?[a-z][^>]*>|(?:[\w)\]])\s*=(?!=)\s*[\w"'([]/i.test(text));
}

const limited = (label, text) => ({ ...local(label, text), limitation: true });

export function isCodeQuestion(question) {
  const text = String(question || '').trim();
  if (!text || text.length > 800) return false;
  if (/```/.test(text) || /\b(?:KeyError|IndexError|NameError|ValueError)\b/i.test(text)) return true;
  if (/\b(?:json|base64|snake_case|kebab-case|camelCase|pascalCase)\b/i.test(text) && /\b(?:format|valid|validate|encode|decode|convert|escape|unescape)\b/i.test(text)) return true;
  if (/\b(?:url|uri)[ -]?(?:encode|decode)\b|\bhtml\s+(?:escape|unescape)\b|\bescape\s+html\b|\bunescape\s+html\b/i.test(text)) return true;
  if (/\b(?:typeerror|referenceerror|syntaxerror|indentationerror|cors|404|500 internal|nan)\b/i.test(text)) return true;
  if (/\b(?:write|make|create|build)\s+(?:me\s+)?(?:a\s+)?(?:javascript|js|python|typescript|react|sql|html|css|bash|shell)?\s*(?:function|script|component|query|code)\b/i.test(text)) return true;
  if (/\b(?:javascript|js|python|typescript|html|css|sql|regex|react|node(?:\.js)?|api|dom|closure|array\.map|fetch request|center a div)\b/i.test(text) && /\b(?:how|what|why|explain|write|fix|error|does|do|make|create|use|work|works)\b/i.test(text)) return true;
  if (/^(?:explain|fix|debug|read|review)\s+(?:this|my|the)?\s*(?:code|function|script|program)\b/i.test(text)) return true;
  if (/^(?:format|validate|pretty-print)\s+(?:this\s+)?json\b/i.test(text)) return true;
  return false;
}

export function codeHelpAnswer(input, { offline = false } = {}) {
  if (typeof input !== 'string' || input.length > 6000) return null;
  const question = input.trim();
  if (!question) return null;

  let match = /^(?:please\s+)?(format|pretty[- ]print|validate)(?:\s+this)?\s+json\b\s*[:\-?]?\s*([\s\S]*)$/i.exec(question)
    || /^(?:is\s+)?(?:this\s+)?json\s+(valid)\s*[?:]?\s*([\s\S]*)$/i.exec(question);
  if (match) {
    const validate = /^valid/i.test(match[1]);
    const parsed = prettyJson(match[2]);
    if (parsed.empty) return { ...local('JSON input', 'Paste the JSON after the command so I can check it.'), clarify: true };
    if (parsed.error) {
      const note = 'This is not valid JSON' + parsed.at + '. Use double quotes around keys and strings. Check brackets and remove trailing commas.';
      return validate ? local('JSON is not valid', note) : limited('JSON could not be formatted', note);
    }
    if (parsed.limited) return validate ? local('JSON is valid', 'This is valid JSON. The formatted output is too large to preview here.') :
      limited('Formatting limit', 'This JSON is valid but too large to format here. Try a smaller section or fewer nested levels.');
    const body = '```json\n' + parsed.result + '\n```';
    return validate ? local('JSON is valid', 'This is valid JSON.\n\n' + body) :
      local('Formatted JSON', body + '\n\nIndentation uses two spaces. The original numbers and key order are preserved.');
  }
  match = /^(?:base64\s+(encode|decode)|(encode|decode)\s+(?:(?:to|from) )?base64)\s*[:\-]?\s+(.+)$/i.exec(question);
  if (match) {
    const value = match[3].trim();
    if ((match[1] || match[2]).toLowerCase() === 'encode') return local('Base64 encoded', '`' + base64Encode(value) + '`\n\nEncoded on this device as UTF-8.');
    try { return local('Base64 decoded', '`' + base64Decode(value) + '`\n\nDecoded on this device as UTF-8.'); }
    catch { return limited('Base64 could not be decoded', 'Use standard Base64 with valid padding and UTF-8 text.'); }
  }
  match = /^(?:url|uri)[ -]?(encode|decode)\s*[:\-]?\s*(.+)$/i.exec(question) || /^(encode|decode)\s+(?:url|uri)\s*[:\-]?\s*(.+)$/i.exec(question);
  if (match) {
    const mode = match[1].toLowerCase();
    const value = match[2].trim();
    try {
      if (mode === 'encode') return local('URL encoded', '`' + encodeURIComponent(value) + '`\n\nInput: ' + value);
      return local('URL decoded', '`' + decodeURIComponent(value) + '`\n\nInput: ' + value);
    } catch { return limited('URL conversion failed', 'Check for a broken percent escape such as %ZZ or a lone % sign.'); }
  }
  match = /^(?:html\s+escape|escape\s+html)\b\s*[:\-]?\s*(.+)$/i.exec(question);
  if (match) return local('HTML escaped', '`' + escapeHtml(match[1].trim()) + '`\n\nEscaped on this device. Use this before putting text inside HTML.');
  match = /^(?:html\s+unescape|unescape\s+html)\b\s*[:\-]?\s*(.+)$/i.exec(question);
  if (match) return local('HTML unescaped', '`' + unescapeHtml(match[1].trim()) + '`\n\nUnescaped on this device.');
  match = /^(?:convert|change|turn)\s+['"]?(.+?)['"]?\s+(?:to|into)\s+(snake[ _-]?case|kebab[ _-]?case|camel[ _-]?case|pascal[ _-]?case|title[ _-]?case)/i.exec(question);
  if (match) {
    const target = match[2].toLowerCase().replace(/[ _-]?case/, '');
    const value = caseConvert(match[1], target);
    const label = { snake: 'snake_case', kebab: 'kebab-case', camel: 'camelCase', pascal: 'PascalCase', title: 'Title Case' }[target] || target;
    return local('Converted to ' + label, '`' + value + '`\n\nInput: ' + match[1]);
  }

  const guide = codeGuide(question, { offline });
  if (guide) return local(guide.heading, guide.text);
  for (const [pattern, heading, text] of errorHelp) {
    if (!pattern.test(question)) continue;
    if (/\b(?:404|500)\b/.test(question) && !/\b(?:error|http|status|server|code|not found|request|response)\b/i.test(question)) continue;
    if (!/error|why am i|what does|mean|fix|explain|cause|reading|\bnan\b/i.test(question)) continue;
    return local(heading, text + '\n\nThis is general guidance. Check the exact line named in your error message.');
  }

  if (/write (?:a |me a )?(?:javascript|js) function to reverse a string/i.test(question)) {
    return local('JavaScript: reverse a string', '```javascript\nfunction reverseString(text) {\n  const parts = new Intl.Segmenter(undefined, { granularity: "grapheme" });\n  return Array.from(parts.segment(text), part => part.segment)\n    .reverse().join("");\n}\n```\n\n`Intl.Segmenter` keeps each user-perceived character together, including combined emoji and accents. Reverse the segments and join them again.\n\nExample: `reverseString("orbit")` returns `"tibro"`.');
  }
  if (/write (?:a |me a )?python function to reverse a string/i.test(question)) {
    return local('Python: reverse a string', '```python\ndef reverse_string(text):\n    return text[::-1]\n```\n\nThe slice `[::-1]` steps through the string backwards and returns a new string.\n\nExample: `reverse_string("orbit")` returns `"tibro"`.');
  }
  if (/how (?:do i|to|can i|would i)\s+(?:make|do|send)\s+(?:a\s+)?fetch request/i.test(question) || /\bfetch request in javascript\b/i.test(question)) {
    return local('JavaScript: fetch a JSON resource', '```javascript\nasync function loadData(url) {\n  const response = await fetch(url);\n  if (!response.ok) {\n    throw new Error("Request failed: " + response.status);\n  }\n  return response.json();\n}\n```\n\n`fetch(url)` sends a GET request. `response.ok` is false for errors such as 404 or 500, so check it before calling `response.json()`. Wrap the call in `try / catch` to show an error message.');
  }
  match = /^(?:explain|read|what does)\s+(?:this\s+)?code\s*[:\-]?\s*([\s\S]+)$/i.exec(question);
  if (match) {
    const trace = traceArray(match[1]);
    if (trace) return local('Code explanation', trace);
  }
  return null;
}
