// Live check of Orbit's public Reader against real websites.
// Writes docs/audit/website-browsing.json; run with: node scripts/check-browsing.mjs
import { mkdir, writeFile } from 'node:fs/promises';
import { readPublicPage } from '../server/reader.js';

const sites = [
  ['Simple static page', 'https://example.com/'],
  ['Wikipedia article', 'https://en.wikipedia.org/wiki/Photosynthesis'],
  ['MDN documentation', 'https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Array/map'],
  ['Static book chapter', 'https://doc.rust-lang.org/book/title-page.html'],
  ['Long software manual', 'https://www.gnu.org/software/bash/manual/bash.html'],
  ['Link news index', 'https://news.ycombinator.com/'],
  ['News site', 'https://www.bbc.com/news'],
  ['News site with paywall', 'https://www.nytimes.com/'],
  ['Code host (JavaScript app)', 'https://github.com/facebook/react'],
  ['Search engine', 'https://www.google.com/'],
  ['Social network (JavaScript app)', 'https://x.com/'],
  ['Forum home', 'https://www.reddit.com/'],
  ['Programming Q&A', 'https://stackoverflow.com/questions/11227809/why-is-processing-a-sorted-array-faster-than-processing-an-unsorted-array'],
  ['Research paper abstract', 'https://arxiv.org/abs/1706.03762'],
  ['Science publisher', 'https://www.nature.com/'],
  ['Standards body', 'https://www.iana.org/domains/reserved'],
  ['Web standards site', 'https://www.w3.org/'],
  ['Language site', 'https://www.python.org/'],
  ['Blog platform', 'https://medium.com/'],
  ['Archive site', 'https://archive.org/'],
];

const results = [];
for (const [kind, url] of sites) {
  const started = performance.now();
  const record = { kind, requested: url, attempts: 0 };
  try {
    let page;
    for (let attempt = 0; attempt < 2; attempt++) {
      record.attempts++;
      try {
        page = await readPublicPage(url, { signal: AbortSignal.timeout(20000) });
        break;
      } catch (error) {
        // Retry only a broken connection, the same way the reader's Retry button does.
        if (error.reason !== 'network' || attempt) throw error;
      }
    }
    Object.assign(record, {
      status: 'ok', finalUrl: page.url, redirected: page.redirected === true,
      title: page.title, paragraphs: page.paragraphs.length,
      characters: page.paragraphs.join(' ').length,
      blockedBy: page.blockedBy, requiresJavaScript: page.requiresJavaScript, truncated: page.truncated,
      sample: page.paragraphs[0]?.slice(0, 140) || '',
    });
  } catch (error) {
    Object.assign(record, {
      status: 'error', httpStatus: error.status ?? null, reason: error.reason ?? error.name,
      message: error.message, attempts: Math.max(1, record.attempts),
    });
  }
  record.ms = Math.round(performance.now() - started);
  results.push(record);
  console.log(`${record.status === 'ok' ? 'OK ' : 'ERR'} ${kind.padEnd(34)} ${String(record.httpStatus ?? '').padEnd(4)} ` +
    `${record.status === 'ok' ? `${record.paragraphs}p/${record.characters}c frame:${record.blockedBy ?? 'allowed'} js:${record.requiresJavaScript}` : `${record.reason}: ${record.message}`} (${record.ms}ms)`);
  await new Promise(done => setTimeout(done, 300));
}
await mkdir('docs/audit', { recursive: true });
await writeFile('docs/audit/website-browsing.json', JSON.stringify({ checkedAt: new Date().toISOString(), results }, null, 2) + '\n');
console.log(`\n${results.filter(item => item.status === 'ok').length}/${results.length} pages read.`);
