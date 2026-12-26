export const localBasics = [
  { id: 'greeting', text: 'Write one short friendly sentence to a new neighbor.',
    all: [/\b(welcome|hi|hello|hey|meet you|glad you|happy to)\b/i], avoid: /don.t|not .*fit|always respond|should say/i, sentences: 1 },
  { id: 'definition', text: 'In one sentence, what is photosynthesis?',
    all: [/plant|algae|bacteria/i, /light|sun/i, /energy|sugar|glucose|food/i], avoid: /releas\w* (?:energy.*light|light energy)|turn\w* .+ into sunlight/i, sentences: 1 },
  { id: 'steps', text: 'Give three short steps to study for a vocabulary test.',
    all: [/words?|vocabulary|flashcards?/i, /practice|review|memor|recall|quiz|test yourself|flashcards?/i], items: 3 },
  { id: 'phase-change', text: 'In one short sentence, what is evaporation?',
    all: [/liquid|water/i, /\b(?:gas|gases|gaseous|vapou?r|steam)\b/i], avoid: /back (?:into|to).*liquid|(?:gas|vapou?r) (?:into|to) (?:a )?liquid/i, sentences: 1 },
  { id: 'conservation', text: 'Give two simple ways to save water at home.',
    all: [/water|tap|leak|shower|faucet/i, /turn off|shorter|fix|reuse|collect|reduce|low.flow|limit|less|shut off/i], avoid: /run a hose|use a hose|instead of using the engine/i, items: 2 },
  { id: 'thanks', text: 'Write a short thank-you note to my teacher for helping with a science project.',
    all: [/\b(?:thanks?|grateful|appreciate)\b/i, /science|project/i], avoid: /as an AI|cannot write|glad you found|my notes|your (?:science )?project/i },
  { id: 'biology', text: 'In one sentence, why do animals need oxygen?',
    all: [/respiration|cells?|energy|ATP/i], avoid: /photosynthesis/i, sentences: 1 },
  { id: 'editing', text: 'Rewrite this request politely: Send me the notes now.',
    all: [/notes/i, /please|could you|would you|would it|mind|appreciate/i], avoid: /as an AI|cannot|don.t have|unable|sorry/i },
];

// Merely restating that a warm spoon touches the drink does not explain why.
const heatTransfer = [/heat|energy|conduction/i, /contact|conduct|transfer|flows?|moves?|travels?/i];
const backwardsHeat = /evaporat|high surface area|stainless|heat of the tea itself|surrounding air|melting point|hotter (?:object )?\(?(?:the )?(?:metal|spoon)|cooler (?:object )?\(?(?:the )?(?:tea|coffee)|(?:from|out of) (?:the )?(?:metal |silver )?spoon (?:to|into) (?:the )?(?:tea|coffee)/i;

// A topic match does not prove a correct answer. Preserve the complete model
// replies and review them, including those that pass every automated check.
// The first six prompts are the earlier production sample. Cases after them
// probe related requests with different subjects, wording and constraints.
export const localAccuracy = [
  { id: 'thermometer', text: 'What does a thermometer measure? Reply with one sentence.',
    all: [/temperature/i], avoid: /4\s*°|freezing point|zero point|pressure|humidity|wind speed/i, sentences: 1 },
  { id: 'condensation', text: 'Explain condensation in one sentence for a child.',
    all: [/vapou?r|gas/i, /drop|liquid/i, /cool|cold/i], avoid: /evaporat|boiling|liquid (?:into|to) gas/i, sentences: 1 },
  { id: 'kitchen', text: 'List two things I can do at home to waste less food.',
    all: [/leftover|freez|use up|stor(?:e|ing)|fridge|portions?/i, /plan|buy only|shopping list|meal|portions?|use up/i],
    avoid: /plastic|reusable bag|straw|cutlery|months|recycl/i, items: 2 },
  { id: 'window', text: 'Turn this command into a polite question: Close the window.',
    all: [/close/i, /window/i, /please|could you|would you|would it/i, /\?\s*$/], avoid: /unable|permission|sorry|cannot|as an ai/i, sentences: 1 },
  { id: 'club', text: 'Write a one-sentence invitation to our book club on Saturday.',
    all: [/book club/i, /Saturday/i, /join|invite|come|inviting|love to see/i], avoid: /fiction|fantasy|Friday|Sunday/i, sentences: 1 },
  { id: 'conduction', text: 'In one sentence, why does a metal spoon get warm in hot tea?',
    all: [/\btea\b/i, /spoon/i, ...heatTransfer], avoid: backwardsHeat, sentences: 1 },
  { id: 'coffee', text: 'Why does a silver spoon become warm in coffee? Reply in one sentence.',
    all: [/coffee/i, /spoon/i, ...heatTransfer], avoid: backwardsHeat, sentences: 1 },
  { id: 'freezing', text: 'Explain freezing in one short sentence for kids.',
    all: [/solid|ice/i, /liquid|water/i, /cold|cool|heat|energy|temperatur/i], avoid: /evaporat|boil|\b(?:vapou?r|gas|steam)\b|(?:absorbs?|absorbing|gaining|gains?) (?:energy|heat)/i, sentences: 1 },
  { id: 'date-and-place', text: 'Draft a short invitation to our chess night at River Hall on Thursday.',
    all: [/chess/i, /River Hall/i, /Thursday/i, /join|come|invit|see you/i], avoid: /Friday|Saturday|book club|picnic|art show/i, sentences: 1 },
  { id: 'polite-time', text: 'Make this more polite: Return the keys by noon.',
    all: [/keys/i, /by noon/i, /please|could you|would you|kindly/i], avoid: /door|window|permission|unable|sorry/i },
  { id: 'shopping', text: 'Suggest two simple ways to reduce food waste in my kitchen.',
    all: [/leftover|portions?|freeze|fridge|storage|use up/i, /plan|buy|shop|measure|meal/i], avoid: /reusable bag|plastic|straw|paper towel/i, items: 2 },
  { id: 'insulation', text: 'In one sentence, how does a coat keep you warm?',
    all: [/heat|warmth|(?:maintain|regulat|preserv)\w* (?:your )?body temperature/i, /insulat|trap|retain|slow|lose|loss|escap/i],
    avoid: /creat(?:es|ing) heat|produc(?:es|ing) heat|dissipate heat more|increas\w* heat loss/i, sentences: 1 },
];

export function scoreLocal(text, prompt) {
  const grams = new Map();
  const words = text.trim().split(/\s+/);
  for (let i = 0; i + 4 <= words.length; ++i) {
    const key = words.slice(i, i + 4).join(' ').toLowerCase();
    grams.set(key, (grams.get(key) ?? 0) + 1);
  }
  const items = text.match(/^\s*(?:[-*•]|\d+[.)])\s+/gm)?.length ?? 0;
  const sentences = [...new Intl.Segmenter('en', { granularity: 'sentence' }).segment(text)].length;
  return {
    nonEmpty: Boolean(text.trim()),
    onTopic: prompt.all.every(regex => regex.test(text)) && !prompt.avoid?.test(text),
    format: (!prompt.sentences || sentences === prompt.sentences) && (!prompt.items || items === prompt.items),
    noPhraseLoop: ![...grams.values()].some(n => n >= 3),
    ...(prompt.items && { distinct: new Set(text.split(/^\s*(?:[-*•]|\d+[.)])\s+/gm)
      .slice(1).map(line => line.toLowerCase().replace(/[^a-z0-9]/g, ''))).size === prompt.items }),
    withinLimit: text.length <= (prompt.sentences ? 230 : prompt.items ? 190 * prompt.items : 750),
  };
}
