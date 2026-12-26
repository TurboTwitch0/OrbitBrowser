// Synchronous routing for both search fields. Keep answer engines off the home path.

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

export function writingIntent(input) {
  const action = String(input || '').trim().replace(/^(?:(?:can|could|would) you\s+)?(?:please\s+)?/i, '').split(/[:\n“"]/)[0];
  if (/\b(?:code|program|python|function|javascript|sql|query|translate|spanish|french)\b/i.test(action)) return false;
  return /^(?:make|rephrase|rewrite|revise|fix|edit|polish|correct|change|turn|proofread|shorten|tighten|trim|improve)\b/i.test(action)
    && /\b(?:polite(?:ly)?|formal|professionally?|professional|less formal|casual|grammar|spelling|shorter|concise|clearer|proofread|rephrase|rewrite|shorten|polish|typos?)\b/i.test(action);
}

export function looksLikeMath(question) {
  const text = String(question || '').trim();
  if (!text || text.length > 400) return false;
  if (/\b(?:median|mean|mode|range|area|perimeter|circumference|radius|discount|sales tax|tip|[a-z]+\s+off|split|as a fraction|in lowest terms|elapsed time)\b/i.test(text) && /\d/.test(text)) return true;
  if (/\b(?:from|between)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s+(?:and|to|until)\s+\d{1,2}/i.test(text)) return true;
  if (/^(?:@?math\b|solve\b|calculate\b|compute\b)/i.test(text) && /[=+\-*/^%\d]/i.test(text)) return true;
  if (/\b(?:solve|calculate|compute|work out)\b/i.test(text) && /[a-z]\s*=|=\s*[-\d]\d*\s*[+\-*/^]?\s*\d|\d\s*[+\-*/^]\s*\d/i.test(text)) return true;
  return /\b(?:quadratic|simultaneous|equation|gcd|greatest common (?:divisor|factor)|lcm|least common multiple|prime (?:factors?|factori[zs]ation)|factorize|factorise|simplify\s+(?:the fraction\s+)?\d+\s*\/\s*\d+|average of|mean of|median of|mode of|simple interest|prime number)\b/i.test(text)
    || /^is\s+\d+\s+(?:a\s+)?prime\b/i.test(text)
    || /\bif\s+\d+\s+[a-z]+\s+costs?\b/i.test(text)
    || /\b(?:travels?|goes?|drives?|covers?|runs?|flies?)\s+\d+(?:\.\d+)?\s*(?:km|miles?|m)\b/i.test(text)
    || /\b(?:costs?|priced at|price is)\b[^.!?]*?\b(?:reduced|discounted|decreased|off)\b[^.!?]*?\d+\s*%/i.test(text)
    || /\b(?:compound|simple)\s+interest\b/i.test(text)
    || /\bbetween\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s+and\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?/i.test(text);
}
