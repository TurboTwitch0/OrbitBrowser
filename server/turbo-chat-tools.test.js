import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAnswerStyle, renderMarkdown, searchThreads } from '../src/turbo-chat-tools.js';

test('Markdown replies render headings, lists, code, quotes and tables as safe HTML', () => {
  const html = renderMarkdown([
    '# Photosynthesis',
    '',
    'Plants use **light** to make `sugar`.',
    '',
    '- Light reaction',
    '- Calvin cycle',
    '',
    '1. Capture energy',
    '2. Build glucose',
    '',
    '> Energy is stored in chemical bonds.',
    '',
    '```js',
    'const light = 5;',
    '```',
    '',
    '| Step | Where |',
    '| --- | --- |',
    '| Light | Thylakoid |',
    '| Calvin | Stroma |',
  ].join('\n'));
  assert.match(html, /<h2>Photosynthesis<\/h2>/);
  assert.match(html, /<strong>light<\/strong>/);
  assert.match(html, /<code>sugar<\/code>/);
  assert.match(html, /<ul><li>Light reaction<\/li><li>Calvin cycle<\/li><\/ul>/);
  assert.match(html, /<ol><li>Capture energy<\/li><li>Build glucose<\/li><\/ol>/);
  assert.match(html, /<blockquote>Energy is stored/);
  assert.match(html, /<pre class="turbo-md-code" data-lang="js"><code>const light = 5;<\/code><\/pre>/);
  assert.match(html, /<table><thead><tr><th>Step<\/th><th>Where<\/th><\/tr><\/thead>/);
  assert.match(html, /<td>Thylakoid<\/td>/);
  assert.match(html, /tabindex="0" role="region" aria-label="Table"/);
});

test('Markdown reply rendering escapes raw HTML, scripts and unsafe links', () => {
  const html = renderMarkdown('<img src=x onerror="alert(1)"> <script>alert(2)</script>\n\n[click](javascript:alert(3)) **<b>bold</b>**');
  assert.equal(html.includes('<img'), false);
  assert.equal(html.includes('<script'), false);
  assert.equal(html.includes('<b>'), false);
  assert.equal(html.includes('javascript:'), true, 'unsafe URL text stays inert escaped text');
  assert.equal(html.includes('<a '), false, 'model replies never create clickable links');
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(html, /<strong>&lt;b&gt;bold&lt;\/b&gt;<\/strong>/);
  assert.equal(renderMarkdown('```\n<b>x</b>\n```'), '<div class="turbo-md"><pre class="turbo-md-code"><code>&lt;b&gt;x&lt;/b&gt;</code></pre></div>');
  // An unclosed code fence still renders safely instead of dropping the reply.
  assert.match(renderMarkdown('```\nline1\nline2'), /<code>line1\nline2<\/code>/);
});

test('answer style directives cover ELI5, length, bullets and languages without changing the visible prompt', () => {
  const eli5 = parseAnswerStyle('Explain how black holes work like I’m five');
  assert.ok(eli5.style.includes('eli5'));
  assert.match(eli5.prompt, /^Explain how black holes work like I’m five\n\nResponse instructions: Explain it in very simple words/);
  const concise = parseAnswerStyle('Summarize this in one sentence');
  assert.match(concise.prompt, /Keep the answer concise: 1–3 short sentences/);
  const detailed = parseAnswerStyle('Walk me through it step by step in detail');
  assert.ok(detailed.style.includes('detailed'));
  const bullets = parseAnswerStyle('List three study tips as bullet points');
  assert.ok(bullets.style.includes('bullets'));
  const spanish = parseAnswerStyle('Translate “good morning” into Spanish');
  assert.equal(spanish.language, 'Spanish');
  assert.match(spanish.prompt, /Write the entire reply in Spanish\./);
  const french = parseAnswerStyle('Reply in French and keep it short');
  assert.equal(french.language, 'French');
  assert.ok(french.style.includes('concise'));
  assert.equal(parseAnswerStyle('What does ELI5 mean?').style.length, 0, 'meta question about ELI5 is not rewritten');
  assert.equal(parseAnswerStyle('What is photosynthesis?').prompt, 'What is photosynthesis?');
  assert.equal(parseAnswerStyle('Give me ideas without bullet points').style.includes('bullets'), false);
});

test('searchable chat history matches titles and message text with accents and typos folded', () => {
  const threads = [
    { id: 'a', agent: 'general', messages: [{ role: 'user', text: 'Explain photosynthesis in Café terms' }, { role: 'assistant', text: 'Chlorophyll absorbs light.' }] },
    { id: 'b', agent: 'math', messages: [{ role: 'user', text: 'Solve 2x + 3 = 11' }, { role: 'assistant', text: 'x = 4' }] },
  ];
  const title = thread => thread.messages[0].text;
  assert.deepEqual(searchThreads(threads, '', title).map(item => item.id), ['a', 'b']);
  assert.deepEqual(searchThreads(threads, 'cafe', title).map(item => item.id), ['a']);
  assert.deepEqual(searchThreads(threads, 'chlorophyll', title).map(item => item.id), ['a']);
  assert.deepEqual(searchThreads(threads, '2x 11', title).map(item => item.id), ['b']);
  assert.deepEqual(searchThreads(threads, 'nothing here', title), []);
  assert.deepEqual(searchThreads(threads, '   ', title).map(item => item.id), ['a', 'b']);
});
