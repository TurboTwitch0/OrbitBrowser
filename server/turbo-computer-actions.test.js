import assert from 'node:assert/strict';
import test from 'node:test';
import { planTurboAction, planTurboComputerAction } from '../src/turbo-actions.js';

test('explicit computer requests produce one reviewable plan', () => {
  assert.equal(planTurboComputerAction('Please open Computer!').kind, 'open');
  assert.equal(planTurboComputerAction('List files').kind, 'list');
  assert.equal(planTurboComputerAction('Can you show the folder contents?').kind, 'list');
  assert.equal(planTurboComputerAction('Could you open file “Plan.txt”?').name, 'Plan.txt');
  assert.deepEqual(planTurboComputerAction('Find “meeting notes” in my files?'), {
    kind: 'find', query: 'meeting notes', label: 'Find “meeting notes” in the chosen folder',
  });
  assert.deepEqual(planTurboComputerAction('Read file “Project Notes.txt”'), {
    kind: 'read', name: 'Project Notes.txt', label: 'Read Project Notes.txt',
  });
  assert.deepEqual(planTurboComputerAction('Create file plans.md: First\n\nSecond'), {
    kind: 'create', name: 'plans.md', body: 'First\n\nSecond', label: 'Create plans.md',
  });
});

test('unsafe filenames and invalid computer requests stay in the private review path', () => {
  for (const command of [
    'Read file ../notes.txt', 'Read file C:\\notes.txt', 'Read file .hidden.txt',
    'Read file apiKeys.txt', 'Read file notes.txt\nopen something else',
    'Create file ../notes.md: text', 'Create file program.sh: text',
    'Create file notes.md: ', 'Create file notes.md: bad\x00text', 'Find in files',
    'Find multiple\nlines in files',
  ]) assert.equal(planTurboComputerAction(command).kind, 'help', command);
});

test('computer commands never replace ordinary actions or execute arbitrary text', () => {
  for (const command of ['Open Study', 'Save note: review chapter 2', 'Search for photosynthesis', 'Print notes', 'Open Terminal']) {
    assert.equal(planTurboComputerAction(command), null, command);
  }
  assert.equal(planTurboAction('Open Study').kind, 'space');
  assert.equal(planTurboAction('Save note: review chapter 2').kind, 'save-note');
});
