import test from 'node:test';
import assert from 'node:assert/strict';
import { lessons } from '../src/lesson-library.js';
import { lessonReply, lessonFollowUps } from '../src/lessons.js';
import { matchingLessonSources } from '../src/lesson-sources.js';
import { contextualFollowUp } from '../src/answer-style.js';
import { writingReply, improveWriting } from '../src/writer.js';
import { listReply } from '../src/text-tools.js';

test('every built-in lesson has discoverable aliases, a specific example and three playable recall blanks', () => {
  for (const [name, aliases] of lessons) {
    for (const label of [name, ...aliases]) assert.equal(lessonReply(label)?.lesson, name, label);
    const lesson = lessonReply('Explain ' + name + ' in simple terms');
    assert.equal(lesson.lesson, name);
    assert.deepEqual(lesson.sources, []);
    assert.ok(lesson.text.length > 100);
    assert.doesNotMatch(lesson.text, /[\[\]]/);
    assert.equal(lessonReply('Give me an example', lesson).text, lesson.text.split('\n\n').at(-1));
    const quiz = lessonReply('Quiz me on this', lesson);
    assert.ok(quiz.study.practice);
    assert.equal(quiz.study.questions.length, 3);
    for (const { question, answer } of quiz.study.questions) {
      const [before, after, extra] = question.replace(/^Fill in the blank · /, '').split('____');
      assert.equal(extra, undefined);
      assert.ok(answer.startsWith(before) && answer.endsWith(after));
      const length = answer.length - before.length - after.length;
      assert.ok(length > 0 && length <= 50);
    }
    for (const { question } of lessonFollowUps(lesson)) assert.equal(lessonReply(question, lesson).lesson, name);
    assert.equal(lessonReply('Show answers', lesson), null);
    const standalone = lessonReply('Test me', lesson, { standalone: true });
    assert.match(standalone.text, /____/);
    assert.doesNotMatch(lessonReply('Show answers', standalone, { standalone: true }).text, /____/);
  }
});

test('only explicit built-in requests bypass online research and new subjects break the chain', () => {
  for (const command of ['List offline lessons', 'Show me the built-in lessons', 'What can I study offline?']) {
    const catalog = lessonReply(command, null, { offline: false });
    assert.equal(catalog?.lessonPart, 'directory', command);
    for (const [topic] of lessons) assert.ok(catalog.text.includes(topic));
    for (const next of lessonFollowUps(catalog)) assert.ok(lessonReply(next.question, catalog, { offline: false }));
  }
  assert.equal(lessonReply('What is density?', null, { offline: false }), null);
  const last = lessonReply('Offline lesson on density', null, { offline: false });
  assert.equal(last.lesson, 'Density');
  assert.equal(lessonReply('Why is the sky blue?', last), null);
  assert.equal(lessonReply('How does it work?', last, { offline: false }).lesson, 'Density');
  assert.equal(lessonReply('Define fractions', last).lesson, 'Fractions');
  assert.equal(lessonReply('What is the density of iron?', last), null);
  assert.match(lessonReply('Compare mean and median in one sentence').text, /mean.*median/);
  assert.equal(lessonReply('Explain evaporation. Also tell me about freezing.'), null);
  assert.equal(lessonReply('Explain gravity: Use a spreadsheet'), null);
});

test('a broad subject can share relevant lessons, a new one cannot silently recycle other evidence', () => {
  const cells = { title: 'Cells', excerpt: 'Cells reproduce through division.' };
  const prior = { question: 'What is a cell?', result: { heading: 'Cells', sources: [cells], text: cells.excerpt } };
  assert.deepEqual(matchingLessonSources('Biology', [cells, { title: 'The sun' }]), [cells]);
  assert.deepEqual(matchingLessonSources('Jupiter', [cells]), []);
  assert.deepEqual(matchingLessonSources('the previous article', [cells]), [cells]);
  assert.deepEqual(matchingLessonSources('cell', [cells]), [cells]);
  for (const question of ['Why is the sky blue?', 'In one sentence what is Saturn?', 'Compare rain and snow.']) {
    assert.equal(contextualFollowUp(question, prior), null, question);
  }
});

test('the writer preserves code, mail, URLs, decimals and grammatical repetition', () => {
  const result = writingReply('plz fix grammar: he dont need `console.log(8)` or https://example.org/Teh. Email teh@example.org by 9:30. It costs 1.25.');
  assert.equal(result.revision, 'He doesn\'t need `console.log(8)` or https://example.org/Teh. Email teh@example.org by 9:30. It costs 1.25.');
  assert.equal(result.private, true);
  assert.equal(writingReply('Fix grammar: Can she go? She had had a plan.').revision, 'Can she go? She had had a plan.');
  assert.match(improveWriting('z'.repeat(20001)).error, /20,000/);
  assert.equal(improveWriting('z'.repeat(10000)).text.length >= 10000, true);
  const polite = writingReply('Rewrite this politely: Bring my coffee.');
  assert.equal(polite.revision, 'Could you please bring my coffee?');
  assert.equal(writingReply('Rewrite this politely: Do not send that file.').revision, 'Could you please not send that file?');
  assert.ok(writingReply('Rewrite this politely: Two people arrived today.').clarify);
  assert.equal(writingReply('Fix this JavaScript function: const f = 0'), null);
});

test('list transformations preserve checked items, intentional punctuation and numeric sort order', () => {
  const result = writingReply('Turn this into a checklist: Book tickets; pack bags; check in');
  assert.equal(result.text, '- [ ] Book tickets\n- [ ] pack bags\n- [ ] check in');
  assert.equal(result.private, true);
  assert.deepEqual(listReply('Sort numbers in descending order: -1, 5, 23, 0.25, -2').list, ['23', '5', '0.25', '-1', '-2']);
  assert.deepEqual(listReply('Sort and remove duplicates: ab, b, ab, A').list, ['A', 'ab', 'b']);
  assert.equal(listReply('Make a checklist:\n- [x] Review one; retain two\n- Buy corn, peas').text, '- [x] Review one; retain two\n- [ ] Buy corn, peas');
  assert.ok(listReply('Sort this list: "two; three"; one').clarify);
  assert.ok(listReply('Sort numbers: 12, word, 0.1').clarify);
  assert.ok(listReply('Sort: ' + 'a,'.repeat(151)).clarify);
});
