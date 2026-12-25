import { loadAnswerNotes } from './notes.js';
import { searchableNotes, answerFromNotes, summarizeNotes, extractTasksFromNotes, studyGuideFromNotes, combineNotes } from './note-system.js';

// Local note answers for Ask Turbo AI. Every sentence comes from a saved note.
const cleanTopic = value => String(value ?? '').replace(/[?.!]+$/, '').replace(/\s+/g, ' ').trim().slice(0, 80);

export function noteAiRequest(text) {
  if (typeof text !== 'string' || text.length > 240) return null;
  const value = text.trim();
  let match = /^(?:ask|answer from|search) (?:my |the selected )?notes?(?::|\s+about)?\s+(.{3,200}?)[?.!]*$/i.exec(value);
  if (match) return { mode: 'answer', topic: '', question: match[1].trim() };
  match = /^(?:summari[sz]e) (?:my |the selected )?(?:saved )?notes?(?:\s+(?:about|on|covering)\s+(.+?))?[?.!]*$/i.exec(value);
  if (match) return { mode: 'summary', topic: cleanTopic(match[1]) };
  match = /^(?:extract|list|find|show) (?:the )?tasks? (?:from|in) (?:my |the selected )?notes?(?:\s+(?:about|on|covering)\s+(.+?))?[?.!]*$/i.exec(value);
  if (match) return { mode: 'tasks', topic: cleanTopic(match[1]) };
  match = /^(?:make|build|create|give me) (?:me )?(?:a )?study guide (?:from|using|with) (?:my |the selected )?notes?(?:\s+(?:about|on|covering)\s+(.+?))?[?.!]*$/i.exec(value);
  if (match) return { mode: 'guide', topic: cleanTopic(match[1]) };
  match = /^(?:combine|link|connect) (?:my |the selected )?notes?(?:\s+(?:about|on|covering)\s+(.+?))?[?.!]*$/i.exec(value);
  if (match) return { mode: 'combine', topic: cleanTopic(match[1]) };
  return null;
}

export function parseNoteAi(text) {
  return Boolean(noteAiRequest(text));
}

export function noteAiAnswer(text) {
  const request = noteAiRequest(text);
  if (!request) return null;
  const all = loadAnswerNotes().filter(note => typeof note.text === 'string' && note.text.trim());
  const base = { kind: 'local', label: 'Notes', agent: 'study', private: true, sources: [] };
  if (!all.length) return { ...base, heading: 'No notes saved yet', noteAi: { mode: request.mode, notes: 0 },
    text: 'No notes are saved on this device yet. Write a note in the Notes space, then ask again.' };
  const chosen = request.topic ? searchableNotes(all, request.topic) : all;
  if (!chosen.length) return { ...base, heading: 'No notes about “' + request.topic + '”', noteAi: { mode: request.mode, notes: 0 },
    text: 'No saved note mentions “' + request.topic + '”. Nothing is invented here. Try fewer words.' };
  const topicLabel = request.topic ? ' about “' + request.topic + '”' : '';

  if (request.mode === 'answer') {
    const result = answerFromNotes(request.question, chosen);
    if (!result.ok) return { ...base, heading: 'No answer in your notes', noteAi: { mode: 'answer', notes: chosen.length }, text: result.error };
    return { ...base, heading: 'From your notes', noteAi: { mode: 'answer', notes: chosen.length, hits: result.hits.length },
      text: [result.hits.map(hit => '“' + hit.text + '”\n— ' + hit.note.title).join('\n\n'),
        '', 'Quoted from ' + new Set(result.hits.map(hit => hit.note.id)).size + ' ' +
        (new Set(result.hits.map(hit => hit.note.id)).size === 1 ? 'note' : 'notes') + '. Open the note to read it in context.'].join('\n') };
  }
  if (request.mode === 'summary') {
    const result = summarizeNotes(chosen);
    if (!result.ok) return { ...base, heading: 'Nothing to summarize', noteAi: { mode: 'summary' }, text: result.error };
    const lines = result.sections.flatMap(section => ['## ' + section.note.title, ...section.points.map(point => '• ' + point)]);
    return { ...base, heading: 'Summary' + topicLabel, noteAi: { mode: 'summary', notes: result.count },
      text: [...lines, '', 'These lines are copied from ' + result.count + (result.count === 1 ? ' saved note.' : ' saved notes.')].join('\n') };
  }
  if (request.mode === 'tasks') {
    const result = extractTasksFromNotes(chosen);
    if (!result.ok) return { ...base, heading: 'No tasks in your notes', noteAi: { mode: 'tasks', notes: chosen.length }, text: result.error };
    return { ...base, heading: 'Tasks from your notes' + topicLabel, noteAi: { mode: 'tasks', notes: chosen.length, tasks: result.tasks.length },
      text: [result.tasks.map(task => '- [' + (task.done ? 'x' : ' ') + '] ' + task.text + ' — ' + task.note.title).join('\n'),
        '', result.tasks.length + (result.tasks.length === 1 ? ' task' : ' tasks') + ' found in task lines only.'].join('\n') };
  }
  if (request.mode === 'guide') {
    const result = studyGuideFromNotes(chosen);
    if (!result.ok) return { ...base, heading: 'Nothing to study yet', noteAi: { mode: 'guide' }, text: result.error };
    const lines = result.sections.flatMap(section => ['## ' + section.note.title,
      ...(section.terms.length ? ['Key terms: ' + section.terms.join(', ')] : []),
      ...section.points.map(point => '• ' + point),
      ...section.questions.map((question, index) => (index + 1) + '. ' + question.question)]);
    return { ...base, heading: 'Study guide' + topicLabel, noteAi: { mode: 'guide', notes: result.count },
      text: [...lines, '', 'The guide copies real note lines and adds questions about them. Nothing new is claimed.'].join('\n') };
  }
  const result = combineNotes(chosen, { topic: request.topic });
  if (!result.ok) return { ...base, heading: 'Nothing to combine', noteAi: { mode: 'combine' }, text: result.error };
  return { ...base, heading: 'Related notes' + topicLabel, noteAi: { mode: 'combine', notes: result.count, links: result.links },
    text: [...result.groups.map(group => '## ' + group.label + '\n' + group.notes.map(note => '- ' + note.title).join('\n')),
      '', result.count + ' notes in ' + result.groups.length + ' groups · ' + result.links + ' wiki links between them.',
      result.shared.length ? '\nShared lines\n' + result.shared.slice(0, 6).map(hit => '• “' + hit.text + '” — ' + hit.note.title).join('\n') : ''].filter(Boolean).join('\n') };
}
