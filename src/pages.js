import { AUDIO_STATIONS, getAudioState, toggleAudio, setVolume, setStation, subscribeAudio } from './audio.js';

export const SPACES = [
  { id: 'home', label: 'Home', color: '#ff8556', description: 'A little corner of your internet.', tabs: [
    { id: 'today', title: 'Orbit Today', category: 'dashboard', icon: 'sparkles', color: '#ff8556', url: 'orbit://today' },
    { id: 'radio', title: 'Evening Orbit', category: 'radio', icon: 'headphones', color: '#ffad82', url: 'orbit://home/radio' },
    { id: 'field-notes', title: 'Little observations', category: 'journal', icon: 'book', color: '#ecd39d', url: 'orbit://home/field-notes' },
    { id: 'reading-list', title: 'The art of doing less', category: 'article', icon: 'feather', color: '#b8c7a0', url: 'orbit://home/reading-list' },
    { id: 'turboagents', title: 'TurboAgents', category: 'agents', icon: 'sparkles', color: '#ffa981', url: 'orbit://home/turboagents' },
  ] },
  { id: 'study', label: 'Study', color: '#a99af8', description: 'Make a little room for a big idea.', tabs: [
    { id: 'chemistry', title: 'Reaction rates', category: 'notes', icon: 'flask', color: '#d5c6ef', url: 'orbit://study/chemistry' },
    { id: 'study-plan', title: 'This week, thoughtfully', category: 'schedule', icon: 'calendar', color: '#b6c7e0', url: 'orbit://study/study-plan' },
    { id: 'library', title: 'A curious collection', category: 'library', icon: 'library', color: '#ead1a2', url: 'orbit://study/library' },
  ] },
  { id: 'workshop', label: 'Workshop', color: '#72d8c6', description: 'Good things begin with a small idea.', tabs: [
    { id: 'checklist', title: 'Make something good', category: 'checklist', icon: 'check-square', color: '#c3dbb6', url: 'orbit://workshop/checklist' },
    { id: 'palette', title: 'Colors to come back to', category: 'palette', icon: 'palette', color: '#f1b28f', url: 'orbit://workshop/palette' },
    { id: 'studio', title: 'Ideas in the making', category: 'studio', icon: 'lightbulb', color: '#ddd0aa', url: 'orbit://workshop/studio' },
  ] },
  { id: 'research', label: 'Research', color: '#8fb8ff', description: 'Read closely. Cite exactly. Keep the gaps visible.', tabs: [
    { id: 'lab', title: 'Research lab', category: 'research', icon: 'research', color: '#bcd4ff', url: 'orbit://research/lab' },
  ] },
];

const localState = { tasks: { 'gather': true, 'moodboard': true }, mood: 'quiet', saved: false, copied: null };
const html = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const stateFor = context => context.pageState || localState;
let copiedColor = null;
let copyFailure = null;
const arrow = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M5 12h14M12 5l7 7-7 7"/></svg>';
const sun = '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="24" cy="24" r="9"/><path d="M24 3v7m0 28v7M3 24h7m28 0h7M9 9l5 5m20 20 5 5M9 39l5-5m20-20 5-5"/></svg>';
const pageHead = (brand, links = 'A small corner of the internet') => `<header class="page-brandbar"><span class="page-wordmark">${brand}</span><span>${links}</span></header>`;

function radio() {
  const audio = getAudioState();
  return `<div class="orbit-page page-radio">${pageHead('orbit <i>radio</i>', '<span class="page-live-dot"></span> ALWAYS IN GOOD COMPANY')}<section class="radio-layout"><div class="radio-copy"><div class="page-eyebrow">A SOUNDTRACK FOR YOUR SPACE</div><h1>Find your<br><em>own frequency.</em></h1><p>Less noise. More room to be.<br>A little music for wherever your mind wanders.</p><div class="radio-station-label"><span class="page-live-dot"></span> AMBIENT SOUND</div><h2>${audio.title}</h2><span class="radio-subtitle">${audio.subtitle}</span><div class="radio-controls"><button class="radio-play" data-page-action="audio-toggle" aria-label="${audio.playing ? 'Pause' : 'Play'} ambient radio">${audio.playing ? '<span class="pause-symbol"></span>' : '<span class="play-symbol"></span>'}</button><div class="radio-wave ${audio.playing ? 'is-playing' : ''}">${Array.from({length: 27}, (_, i) => `<i style="--height:${[12,20,9,30,18,38,24,15,33,42,19,28,14][i % 13]}px;--delay:${i * 0.08}s"></i>`).join('')}</div><span class="radio-status" role="status">${audio.playing ? 'You’re tuned in' : 'Press play. Settle in.'}</span></div><div class="radio-volume"><span>◖))</span><input aria-label="Radio volume" type="range" data-page-action="audio-volume" min="0" max="1" step="0.01" value="${audio.volume}"><span>${Math.round(audio.volume * 100)}%</span></div></div><div class="radio-art"><div class="radio-art-disc"><span class="radio-orbit-line orbit-one"></span><span class="radio-orbit-line orbit-two"></span><span class="radio-orbit-line orbit-three"></span><div class="radio-sun"></div><div class="radio-art-horizon"></div><span class="radio-art-star star-one">✦</span><span class="radio-art-star star-two">✧</span><span class="radio-art-small">SLOW DOWN & TUNE IN</span></div><span class="radio-art-caption">A soft place to land. &nbsp; VOL. 001</span></div></section><div class="radio-stations">${AUDIO_STATIONS.map((station, index) => `<button class="radio-station ${audio.station === station.id ? 'active' : ''}" data-page-action="station" data-station="${station.id}" aria-pressed="${audio.station === station.id}"><span class="radio-station-art station-art-${index}">${['◒','≈','☼'][index]}</span><span><b>${station.title}</b><small>${['WARM & WEIGHTLESS','DEEP WORK, SOFT EDGES','A BRIGHTER BEGINNING'][index]}</small></span><span class="radio-station-arrow">${audio.station === station.id ? '●' : '↗'}</span></button>`).join('')}</div><footer class="page-footer"><span>Made for a slower kind of listening.</span><span>Original ambient sounds, made right here.</span></footer></div>`;
}

function notes() {
  return `<div class="orbit-page page-notes">${pageHead('margin<span class="notes-brand-dot">.</span>', '<span>My notebook</span> <span class="page-nav-separator">/</span> <span>Chemistry</span>')}<div class="notes-layout"><aside class="notes-toc"><span class="page-eyebrow">IN THIS NOTE</span><a href="#notes-overview" class="active">The big picture</a><a href="#notes-factors">What makes it faster?</a><a href="#notes-remember">Worth remembering</a><div class="notes-aside-sun">${sun}<span>One thing at a time.<br>You’re getting there.</span></div></aside><article class="notes-article"><div class="notes-breadcrumb">SCIENCE &nbsp; / &nbsp; CHEMISTRY &nbsp; / &nbsp; 04</div><div class="notes-title-row"><h1>Small collisions.<br><em>Big changes.</em></h1><span class="notes-atom"><svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="1"><ellipse cx="60" cy="60" rx="51" ry="20" transform="rotate(-38 60 60)"/><ellipse cx="60" cy="60" rx="51" ry="20" transform="rotate(38 60 60)"/><ellipse cx="60" cy="60" rx="51" ry="20" transform="rotate(90 60 60)"/><circle cx="60" cy="60" r="7" fill="currentColor"/><circle cx="23" cy="37" r="4" fill="currentColor"/><circle cx="80" cy="17" r="4" fill="currentColor"/></svg></span></div><p class="notes-subtitle">A field guide to reaction rates.</p><div class="notes-meta"><span class="notes-avatar">J</span> Your study notes <span>·</span> A short read <span class="notes-meta-tag">CHEMISTRY 101</span></div><hr><section id="notes-overview"><div class="page-eyebrow">01 / THE BIG PICTURE</div><h2>It all starts with a collision.</h2><p>Reactions happen when particles bump into each other with enough energy, and in just the right way. The more successful collisions, the faster things change.</p><div class="notes-callout"><span>↗</span><div><b>The collision theory, in a sentence</b><p>Right energy + right orientation = a successful reaction.</p></div></div></section><section id="notes-factors"><div class="page-eyebrow">02 / TURNING UP THE PACE</div><h2>What makes a reaction faster?</h2><div class="notes-factor-grid"><div><span class="factor-icon">☀</span><h3>Temperature</h3><p>Warmer particles move faster. More collisions, more energy.</p></div><div><span class="factor-icon">⠿</span><h3>Concentration</h3><p>More particles in the same space means more chances to meet.</p></div><div><span class="factor-icon">▧</span><h3>Surface area</h3><p>Smaller pieces expose more surface for reactions to happen.</p></div><div><span class="factor-icon">⌁</span><h3>A catalyst</h3><p>A different path with a lower activation energy. Same destination.</p></div></div></section><section id="notes-remember" class="notes-takeaway"><span>✦</span><p>A catalyst speeds things up without being used up itself.<br><b>Sometimes, a little help makes all the difference.</b></p></section></article></div><footer class="page-footer"><span>A little more curious than yesterday.</span><button class="page-text-button" data-page-action="navigate" data-space="study" data-tab="library">Open your library ↗</button></footer></div>`;
}

const DEFAULT_JOURNAL = `Took the long way home today. The one past the little bookshop with the crooked sign and the tree that always seems to be the last to lose its leaves.

Nothing particularly happened. The light was just nice. Someone had chalked a tiny sun on the pavement. I stopped to look at it longer than I needed to.

> Maybe paying attention is a kind of making.

A small list of good things:

- The first warm sip of something.
- A song I’d forgotten I loved.
- Having nowhere to be for a little while.`;
const calendarDate = key => new Date(`${key}T12:00:00`);
const dateKey = date => `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
const todayKey = () => dateKey(new Date());
const renderWriting = text => String(text).trim().split(/\n\s*\n/).filter(Boolean).map(part => part.startsWith('> ')
  ? `<blockquote>${html(part.slice(2))}</blockquote>`
  : part.startsWith('- ') ? `<ul>${part.split('\n').map(line => `<li>${html(line.replace(/^- /,''))}</li>`).join('')}</ul>`
  : `<p>${html(part).replace(/\n/g,'<br>')}</p>`).join('');

function journal(context) {
  const state = stateFor(context);
  const date = calendarDate(state.journalDate || todayKey());
  const title = state.journalTitle ?? 'The long way home.';
  const body = state.journalBody ?? DEFAULT_JOURNAL;
  const mood = state.mood || 'quiet';
  const editing = state.journalEditing;
  return `<div class="orbit-page page-journal">${pageHead('fieldnotes', 'A place for the things you notice.')}<div class="journal-layout"><div class="journal-side"><div class="journal-flower">✳</div><div class="page-eyebrow">YOUR EVERYDAY, NOTICED</div><h1>Nothing much.<br><em>Everything,<br>really.</em></h1><p>A notebook for small discoveries,<br>half-formed thoughts, and ordinary magic.</p><div class="journal-date">${date.toLocaleDateString('en-US',{weekday:'long'}).toUpperCase()}<br><strong>${String(date.getDate()).padStart(2,'0')}</strong><span>${date.toLocaleDateString('en-US',{month:'long',year:'numeric'}).toUpperCase()}</span></div></div><article class="journal-entry"><div class="journal-entry-top"><span class="page-eyebrow">YOUR PERSONAL ENTRY</span><button class="page-text-button" data-page-action="edit-journal" aria-pressed="${!!editing}">${editing ? 'Done editing ✓' : 'Edit entry ↗'}</button></div>${editing ? `<label class="page-form-label" for="journal-title">Entry title</label><input id="journal-title" class="journal-title-input" data-page-field="journal-title" maxlength="120" value="${html(title)}"><label class="page-form-label" for="journal-body">Your observations</label><textarea id="journal-body" class="journal-editor-body" data-page-field="journal-body" maxlength="20000" rows="14">${html(body)}</textarea><p class="page-editor-hint">Use a blank line for a new paragraph, “> ” for a quote, and “- ” for a list.</p>` : `<h2>${html(title) || 'An untitled little thing.'}</h2><div class="journal-writing">${renderWriting(body) || '<p>Your next little observation starts here. Choose Edit entry to begin.</p>'}</div>`}<div class="journal-mood"><span class="page-eyebrow">TODAY FEELS</span><div>${[['quiet','☾','Quiet'],['bright','☀','Bright'],['curious','✧','Curious']].map(([id, icon, label]) => `<button class="${mood === id ? 'selected' : ''}" data-page-action="mood" data-mood="${id}" aria-pressed="${mood === id}">${icon} &nbsp; ${label}</button>`).join('')}</div></div><span class="journal-saved" role="status">${state.journalTitle !== undefined || state.journalBody !== undefined ? 'Your entry lives in this browser.' : 'A starter entry. Edit it to make it yours.'}</span></article></div></div>`;
}

function article(context) {
  const state = stateFor(context);
  return `<div class="orbit-page page-article">${pageHead('slowly<span>®</span>', '<span>Ideas for living a little lighter.</span>')}<div class="article-kicker">THE QUIET EDIT &nbsp; / &nbsp; ISSUE 012</div><h1>The art of<br><em>doing a little less.</em></h1><p class="article-deck">What happens when we leave a little space<br>for nothing in particular?</p><div class="article-byline"><span>WORDS BY THE SLOWLY STUDIO</span><span>A SHORT READ</span><button data-page-action="save-article" aria-pressed="${!!state.saved}">${state.saved ? '✓ SAVED TO YOUR COLLECTION' : '+ SAVE FOR A SLOWER MOMENT'}</button></div><div class="article-art"><div class="article-shape article-shape-one"></div><div class="article-shape article-shape-two"></div><div class="article-shape article-shape-three"></div><div class="article-shape article-shape-four"></div><span>ROOM TO BREATHE.</span><div class="article-art-line"></div></div><div class="article-body"><p class="article-dropcap">There’s a particular kind of afternoon that doesn’t ask anything of you. No plan, no little list, no better version of yourself waiting at the end of it. Just light moving across the floor.</p><p>We don’t always know what to do with that kind of room. We fill it before it has a chance to become something. One more tab. One more thing. But perhaps the most useful thing we can practice is leaving a little space.</p><h2>A smaller list. A wider day.</h2><p>Try choosing one thing that matters today. Give it your attention, and give yourself permission to take your time. The rest of the day can be a place to live, rather than a list to get through.</p><blockquote>“There is a lot of life in the moments between things.”</blockquote></div></div>`;
}

const tasks = [
  { id: 'gather', title: 'Gather a few good references', detail: 'A little inspiration goes a long way.', tag: 'EXPLORE' },
  { id: 'moodboard', title: 'Find the feeling', detail: 'Colors, textures, and a general direction.', tag: 'IMAGINE' },
  { id: 'sketch', title: 'Make the first messy sketch', detail: 'It only needs to get the idea out of your head.', tag: 'MAKE' },
  { id: 'prototype', title: 'Build something you can play with', detail: 'Small and imperfect is a perfectly good start.', tag: 'MAKE' },
  { id: 'share', title: 'Share it with someone', detail: 'A fresh pair of eyes changes everything.', tag: 'CONNECT' },
];
function checklist(context) {
  const state = stateFor(context);
  state.tasks ||= { gather: true, moodboard: true };
  const completed = tasks.filter(task => state.tasks[task.id]).length;
  return `<div class="orbit-page page-checklist">${pageHead('little studio <span>↗</span>', 'A home for your next good idea.')}<div class="checklist-heading"><div><div class="page-eyebrow">WEEKEND PROJECT / 001</div><h1>Make something<br><em>you’d like to exist.</em></h1><p>No grand plan required. Just a little curiosity and a first step.</p></div><div class="checklist-stamp">MADE<br>WITH<br><span>✦</span><br>INTENTION</div></div><div class="checklist-main"><aside><span class="page-eyebrow">A LITTLE PROGRESS</span><strong>${String(completed).padStart(2,'0')}<span> / 05</span></strong><div class="checklist-progress"><i style="width:${completed / tasks.length * 100}%"></i></div><p>${completed === 5 ? 'Look at that. You made something.' : 'Look at you, making things happen.'}</p><div class="checklist-sticky">A gentle reminder:<br><b>Done is a lovely<br>place to begin.</b><span>♡</span></div></aside><div class="checklist-items">${tasks.map((task, index) => `<label class="checklist-item ${state.tasks[task.id] ? 'complete' : ''}"><input type="checkbox" data-page-action="task" data-task="${task.id}" ${state.tasks[task.id] ? 'checked' : ''}><span class="checklist-checkbox">${state.tasks[task.id] ? '✓' : ''}</span><span class="checklist-task-number">0${index + 1}</span><span class="checklist-task-text"><b>${task.title}</b><small>${task.detail}</small></span><span class="checklist-task-tag">${task.tag}</span></label>`).join('')}<div class="checklist-bottom">A small step is still a step. <button class="page-text-button" data-page-action="navigate" data-space="workshop" data-tab="studio">Open your idea board ↗</button></div></div></div></div>`;
}

const colors = [ {name:'Oat milk',hex:'#EFE8D8',class:'oat'}, {name:'Clay day',hex:'#CF795D',class:'clay'}, {name:'Garden hour',hex:'#839D85',class:'garden'}, {name:'Soft dusk',hex:'#AAA0BC',class:'dusk'}, {name:'Almost midnight',hex:'#303B3C',class:'midnight'} ];
function palette(context) {
  const state = stateFor(context);
  return `<div class="orbit-page page-palette">${pageHead('hue<span class="hue-dot">●</span>', 'A little color goes a long way.')}<div class="palette-intro"><div><div class="page-eyebrow">PALETTE NO. 018</div><h1>A soft<br><em>place to land.</em></h1></div><p>Earthy, a little unexpected,<br>and easy to come back to.<br><span>Five colors. Endless possibilities.</span></p><span class="palette-spark">✳</span></div><div class="palette-swatches">${colors.map((color,index) => `<button class="palette-swatch swatch-${color.class}" data-page-action="copy-color" data-color="${color.hex}" aria-label="Copy ${color.name}, ${color.hex}" style="--swatch:${color.hex}"><span class="swatch-index">0${index+1}</span><span class="swatch-shape shape-${index}"></span><span class="swatch-label"><b>${color.name}</b><small>${copiedColor === color.hex ? '✓ COPIED' : color.hex}</small></span><span class="swatch-copy">↗</span></button>`).join('')}</div><p class="palette-copy-status" role="status">${copyFailure ? `Automatic copy was unavailable. Select and copy this code: <input class="palette-copy-manual" aria-label="Color code to copy manually" readonly value="${html(copyFailure)}">` : copiedColor ? `${html(copiedColor)} copied to your clipboard.` : ''}</p><div class="palette-bottom"><span>CLICK A COLOR TO COPY ITS HEX CODE.</span><span>Collected with care. Made to be used.</span></div><div class="palette-sample"><div><div class="page-eyebrow">A LITTLE COMBINATION</div><h2>Good things<br><em>grow together.</em></h2></div><div class="palette-sample-art"><span></span><span></span><span></span><span></span></div><p>For your next project,<br>or just for the feeling.</p></div></div>`;
}

const STARTER_PLANS = [
  ['Review & reflect','Chemistry notes','09:00','10:00','Start gently.'],
  ['Small collisions','Reaction rates','10:00','11:30','One concept at a time.'],
  ['Put it into practice','Practice problems','14:00','15:00','A little progress counts.'],
  ['Make connections','Study group','11:00','12:00','Better together.'],
  ['Look how far you’ve come','Weekly review','09:30','10:00','Leave room for the weekend.'],
];
function mondayOf(date) { const day = new Date(date); day.setDate(day.getDate() - (day.getDay() + 6) % 7); return day; }
function preparePlans(state) {
  if (state.planDays) return;
  state.planDays = {};
  const monday = mondayOf(calendarDate(todayKey()));
  STARTER_PLANS.forEach(([title,subject,start,end,note], index) => {
    const day = new Date(monday); day.setDate(day.getDate()+index);
    state.planDays[dateKey(day)] = { title, subject, start, end, note, done: false };
  });
}
function schedule(context) {
  const state = stateFor(context);
  preparePlans(state);
  const monday = mondayOf(calendarDate(todayKey()));
  monday.setDate(monday.getDate() + Number(state.weekOffset || 0)*7);
  const days = Array.from({length:5},(_,index)=>{ const day=new Date(monday); day.setDate(day.getDate()+index); return day; });
  const dayTitle = date => date.toLocaleDateString('en-US',{month:'short',day:'numeric'}).toUpperCase();
  const edit = state.editEvent;
  const event = state.planDrafts?.[edit] || state.planDays[edit] || {title:'',subject:'',start:'09:00',end:'10:00'};
  const localTime = new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date());
  const today = todayKey();
  const pending = Object.entries(state.planDays).filter(([key,plan])=>(key > today || key === today && plan.end > localTime) && !plan.done).length;
  return `<div class="orbit-page page-schedule">${pageHead('a little ahead.', 'Plans with room to breathe.')}<div class="schedule-intro"><div class="page-eyebrow">YOUR WEEK AT A GLANCE</div><h1>A little structure.<br><em>A lot of possibility.</em></h1><div class="schedule-week"><span>${dayTitle(days[0])}—${dayTitle(days[4])}, ${monday.getFullYear()}</span><div class="schedule-week-controls"><button class="page-text-button" data-page-action="schedule-week" data-offset="-1" aria-label="Previous week">←</button><button class="page-text-button" data-page-action="schedule-today">This week</button><button class="page-text-button" data-page-action="schedule-week" data-offset="1" aria-label="Next week">→</button></div></div></div><p class="page-helper">${pending} upcoming ${pending===1?'plan':'plans'}. A starter week to make your own — select any day to edit.</p>${edit ? `<form class="schedule-editor" data-page-form="schedule" data-date="${html(edit)}"><div class="page-editor-heading"><h2>${calendarDate(edit).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'})}</h2><button type="button" class="page-text-button" data-page-action="close-event">Cancel ×</button></div><div class="schedule-form-grid"><label>Plan name<input name="title" required maxlength="100" value="${html(event.title)}" placeholder="A little study time"></label><label>Topic<input name="subject" maxlength="100" value="${html(event.subject)}" placeholder="What will you work on?"></label><label>Start<input name="start" type="time" required value="${html(event.start)}"></label><label>End<input name="end" type="time" required value="${html(event.end)}"></label></div><div class="page-editor-actions"><button class="page-action-button" type="submit">Save plan</button>${state.planDays[edit]?`<button class="page-text-button" type="button" data-page-action="delete-event" data-date="${html(edit)}">Remove plan</button>`:''}</div><p class="page-form-error" role="alert"></p></form>`:''}<div class="schedule-grid">${days.map((day,index)=>{const key=dateKey(day);const plan=state.planDays[key];return `<div class="schedule-day ${key===todayKey()?'current':''}"><span>${day.toLocaleDateString('en-US',{weekday:'short'}).toUpperCase()}<b>${String(day.getDate()).padStart(2,'0')}</b></span>${plan?`<button class="schedule-event event-${index} ${plan.done?'is-done':''}" data-page-action="edit-event" data-date="${key}" aria-label="Edit ${html(plan.title)}"><small>${html(plan.start)} – ${html(plan.end)}</small><h3>${html(plan.title)}</h3><p>${html(plan.subject)}</p></button><button class="schedule-complete page-text-button" data-page-action="toggle-event" data-date="${key}" aria-pressed="${!!plan.done}">${plan.done?'✓ Completed':'○ Mark complete'}</button><em>${html(plan.note||'A little room to focus.')}</em>`:`<button class="schedule-empty" data-page-action="edit-event" data-date="${key}">+ Add a plan</button><em>A little space for something good.</em>`}</div>`}).join('')}</div><div class="schedule-note"><span>✧</span><p>Your plans are a starting point.<br><b>There’s room to change your mind.</b></p></div></div>`;
}

const BOOKS = [
  {id:'wonders',top:'THE SCIENCE OF',title:'Everyday wonders.',sub:'A FIELD GUIDE TO ASKING WHY',class:'library-book-mint',shape:'✳',description:'A little science for the ordinary world.',body:[
    'A glass of cold water gathers tiny drops on a warm day. The water is not escaping through the glass. Water vapor in the air is cooling against its surface and becoming liquid. Something invisible has become visible.',
    'Everyday science often starts with a small question. Why does a spoon look bent in water? Light changes direction as it moves between air and water. Our eyes trace that light back in a straight line, so the spoon appears to shift.',
    'You do not need a laboratory to practice curiosity. Notice one ordinary thing today. Write down what you think is happening, then look for an explanation. Changing your mind when you learn more is part of the work.',
    'Try this: place a metal spoon and a wooden spoon in the same room. They are at roughly the same temperature, but the metal often feels colder because it carries heat away from your hand faster. The feeling is real; the first explanation might need another look.'
  ]},
  {id:'closer',top:'NOTES ON',title:'Looking closer.',sub:'AN EXERCISE IN PAYING ATTENTION',class:'library-book-orange',shape:'◒',description:'The things you see when you slow down.',body:[
    'Choose a familiar object. A mug, a leaf, a key. Give it one uninterrupted minute of attention. Look for the details your brain usually edits out: a tiny change in color, a worn edge, the space inside its shape.',
    'Looking and noticing are related skills, but they are not quite the same. Looking brings something into view. Noticing asks what is actually there. A familiar street can become surprising when you decide to find three things you have never noticed before.',
    'Try describing your object without naming it. Instead of “a leaf,” write about the fine lines that branch toward its edge, or the way one side catches the light. Specific observations make room for new questions.',
    'There is no score for this exercise. A distracted minute is still a minute you chose to spend with the world. Return to the same object tomorrow and see what changes, including the person doing the looking.'
  ]},
  {id:'circles',top:'A SMALL GUIDE TO',title:'Thinking in circles.',sub:'CONNECTIONS, PATTERNS & POSSIBILITIES',class:'library-book-lilac',shape:'◎',description:'New ideas live between old ones.',body:[
    'A good idea rarely arrives from nowhere. It borrows a shape from something you have seen, a question from something you have read, or a feeling from something you have made. Connections give old things a new job.',
    'Start with two unrelated words: garden and calendar. What might they have in common? Both change over time. Both respond to seasons. Both need room for things that cannot be planned. A gentler calendar might grow from that small connection.',
    'Draw a circle around your main idea. Add a few neighboring circles for the people, materials, questions, and constraints around it. Connect the circles that have something to say to each other. The drawing is a way to think, not a test of drawing.',
    'When you feel stuck, change one condition. Make it smaller. Imagine someone else using it. Try the opposite color. A useful next step does not have to solve the whole problem; it only has to give you something new to notice.'
  ]},
];
function library(context) {
  const state=stateFor(context); const saved=state.savedBooks||{}; const filter=state.libraryFilter||'all';
  const books=BOOKS.filter(book=>filter!=='saved'||saved[book.id]);
  const reader=BOOKS.find(book=>book.id===state.readerBook);
  const savedCount=BOOKS.filter(book=>saved[book.id]).length+(state.saved?1:0);
  return `<div class="orbit-page page-library">${pageHead('commonplace', 'For the endlessly curious.')}<div class="library-intro"><div class="page-eyebrow">A PERSONAL LITTLE LIBRARY</div><h1>Follow your<br><em>curiosity.</em></h1><p>Original short reads. A few things worth keeping close.</p><span class="library-flower">✻</span></div><div class="library-toolbar" role="group" aria-label="Filter your library"><button class="page-filter-button ${filter==='all'?'selected':''}" data-page-action="library-filter" data-filter="all" aria-pressed="${filter==='all'}">All reads <span>${BOOKS.length+1}</span></button><button class="page-filter-button ${filter==='saved'?'selected':''}" data-page-action="library-filter" data-filter="saved" aria-pressed="${filter==='saved'}">Saved <span>${savedCount}</span></button></div>${reader?`<section class="library-reader" data-library-reader tabindex="-1" aria-labelledby="reader-title"><div class="page-editor-heading"><span class="page-eyebrow">AN ORIGINAL ORBIT SHORT READ</span><button class="page-text-button" data-page-action="close-reader">Close reader ×</button></div><h2 id="reader-title">${reader.title}</h2>${reader.body.map(paragraph=>`<p>${html(paragraph)}</p>`).join('')}<button class="page-action-button" data-page-action="save-book" data-book="${reader.id}" aria-pressed="${!!saved[reader.id]}">${saved[reader.id]?'✓ Saved — remove from saved':'+ Save this read'}</button></section>`:''}<div class="library-shelf">${books.map(book=>`<div class="library-book-item"><button class="library-book ${book.class}" data-page-action="read-book" data-book="${book.id}" aria-label="Read ${book.title}"><span class="book-top">${book.top}</span><h2>${book.title.replace(' ','<br>')}</h2><span class="book-art">${book.shape}</span><span class="book-subtitle">${book.sub}</span></button><h3>${book.description}</h3><div class="library-book-actions"><button class="page-text-button" data-page-action="read-book" data-book="${book.id}">Read essay ↗</button><button class="page-text-button" data-page-action="save-book" data-book="${book.id}" aria-label="${saved[book.id]?'Unsave':'Save'} ${book.title}" aria-pressed="${!!saved[book.id]}">${saved[book.id]?'✓ Saved':'+ Save'}</button></div></div>`).join('')}</div>${filter==='all'||state.saved?`<div class="library-linked-read"><div><span class="page-eyebrow">FROM THE QUIET EDIT</span><h2>The art of doing a little less.</h2><p>What happens when we leave a little space for nothing in particular?</p></div><button class="page-text-button" data-page-action="navigate" data-space="home" data-tab="reading-list">Read article ↗</button><button class="page-text-button" data-page-action="save-article" aria-pressed="${!!state.saved}">${state.saved?'✓ Saved':'+ Save'}</button></div>`:''}${filter==='saved'&&!savedCount?'<div class="page-empty-state"><span>✧</span><h2>A little room for a good read.</h2><p>Save an essay to find it here later.</p><button class="page-action-button" data-page-action="library-filter" data-filter="all">Explore all reads</button></div>':''}<footer class="page-footer"><span>Keep the things that make you think.</span><span>${savedCount} saved ${savedCount===1?'read':'reads'}.</span></footer></div>`;
}

const INITIAL_NOTES=[
  {id:'home-idea',color:'yellow',label:'A THOUGHT TO KEEP',text:'What if the internet\nfelt a little more\nlike home?'},
  {id:'together',color:'mint',label:'SMALL EXPERIMENT NO. 03',text:'Different pieces.\nBetter together.'},
  {id:'try-next',color:'paper',label:'THINGS TO TRY',text:'A warmer palette\nA slower animation\nMore breathing room\nSomething unexpected'},
  {id:'shape',color:'lilac',label:'A REMINDER',text:'Good things\ntake shape.'},
];
export function addStudioNote(state, text = '') {
  state.studioNotes ||= INITIAL_NOTES.map(note => ({ ...note }));
  const note = {
    id: globalThis.crypto?.randomUUID?.() ?? `note-${Date.now()}`,
    color: ['yellow', 'mint', 'paper', 'lilac'][state.studioNotes.length % 4],
    label: 'A NEW LITTLE IDEA',
    text
  };
  state.studioNotes.push(note);
  return note;
}

function studio(context) {
  const state=stateFor(context); state.studioNotes ||= INITIAL_NOTES.map(note=>({...note}));
  return `<div class="orbit-page page-studio">${pageHead('in the making <span>↗</span>', 'Every good thing starts somewhere.')}<div class="studio-intro"><div class="page-eyebrow">THE IDEA BOARD</div><h1>A little messy.<br><em>Full of possibility.</em></h1><p>Catch an idea. Let it become something.</p><div class="studio-tools"><button class="page-action-button" data-page-action="add-note">+ Add an idea</button><button class="page-text-button" data-page-action="navigate" data-space="workshop" data-tab="palette">Find a color palette ↗</button></div></div><div class="studio-board">${state.studioNotes.map((note,index)=>`<div class="studio-note studio-note-${['yellow','mint','paper','lilac'].includes(note.color)?note.color:'yellow'}"><div class="studio-note-heading"><span class="page-eyebrow">${html(note.label)}</span><button class="studio-delete page-text-button" data-page-action="delete-note" data-note="${html(note.id)}" aria-label="Delete idea ${index+1}">×</button></div>${note.color==='mint'?'<div class="studio-circles" aria-hidden="true"><i></i><i></i><i></i></div>':''}<label class="page-sr-only" for="studio-note-${html(note.id)}">Idea ${index+1}</label><textarea id="studio-note-${html(note.id)}" class="studio-note-input" data-studio-note="${html(note.id)}" maxlength="2000" rows="${note.color==='mint'?2:4}" placeholder="A little thought goes here…">${html(note.text)}</textarea><span class="studio-note-hint">EDIT THIS THOUGHT, MAKE IT YOURS.</span></div>`).join('')}</div>${!state.studioNotes.length?'<div class="page-empty-state"><h2>A fresh little page.</h2><p>Add an idea to get started.</p></div>':''}<footer class="page-footer"><span>${state.studioNotes.length} ${state.studioNotes.length===1?'idea':'ideas'} in this browser.</span><span>${state.deletedStudioNotes?.length?'<button class="page-text-button" data-page-action="restore-note">Undo last deletion ↶</button>':'Changes are kept as you type.'}</span></footer></div>`;
}

export function taskRecords(tab, state) {
  if (tab.category === 'canvas-card') return tab.tasks || [];
  if (tab.category === 'checklist') {
    const done = state.tasks || { gather: true, moodboard: true };
    return tasks.map(task => ({ ...task, done: Boolean(done[task.id]) }));
  }
  if (tab.category !== 'schedule') return [];
  const copy = { planDays: state.planDays };
  preparePlans(copy);
  return Object.entries(copy.planDays).filter(([, plan]) => plan?.title).sort(([a], [b]) => a.localeCompare(b))
    .map(([date, plan]) => ({ date, title: plan.title, done: Boolean(plan.done),
      start: plan.start || '', end: plan.end || '', subject: plan.subject || '', note: plan.note || '',
      detail: [date, plan.start, plan.subject, plan.note].filter(Boolean).join(' · ') }));
}

// Use the underlying records for workspace answers. Labels and navigation
// controls from the page should never become the summary of a document.
export function pageReference(category, state) {
  if (category === 'journal') return [state.journalTitle ?? 'The long way home.', state.journalBody ?? DEFAULT_JOURNAL].join('\n');
  if (category === 'studio') return (state.studioNotes || INITIAL_NOTES).map(note => note.text).filter(Boolean).join('\n');
  if (category === 'checklist') {
    const done = state.tasks || { gather: true, moodboard: true };
    const remaining = tasks.filter(task => !done[task.id]);
    return remaining.length ? remaining.length + ' remaining · ' + remaining.map(task => task.title).join(' · ') : 'All project tasks are complete.';
  }
  if (category === 'palette') return colors.map(color => color.name + ' ' + color.hex).join(' · ');
  if (category === 'schedule') {
    const copy = { planDays: state.planDays };
    preparePlans(copy);
    return Object.entries(copy.planDays).sort(([a], [b]) => a.localeCompare(b))
      .filter(([, plan]) => plan?.title).map(([date, plan]) =>
        [date, plan.done ? 'Done' : plan.start, plan.title, plan.subject].filter(Boolean).join(' ')).join(' · ');
  }
  if (category === 'library') {
    const opened = BOOKS.find(book => book.id === state.readerBook);
    if (opened) return opened.title + ' ' + opened.body.join(' ');
    return BOOKS.filter(book => state.libraryFilter !== 'saved' || state.savedBooks?.[book.id])
      .map(book => book.title + ' ' + book.description).join(' ');
  }
  return '';
}

export function libraryShelf() {
  return BOOKS.map(({ id, title, sub, description }) => ({ id, title, sub, description }));
}

export function renderPage(tab, context = {}) {
  const renderers = { radio, notes, journal, article, checklist, palette, schedule, library, studio };
  return renderers[tab.category]?.(context) || `<div class="orbit-page page-fallback"><span>✦</span><h1>A little space for you.</h1><p>Make yourself at home.</p></div>`;
}

export function bindPageActions(root, context = {}) {
  const state = stateFor(context);
  const refresh = (options = {}) => (context.onChange || context.render)?.(options);
  const notify = (message, kind='success') => context.notify ? context.notify(message,kind) : refresh({message,kind,render:false});
  const scrollBehavior = () => document.documentElement.dataset.orbitMotion === 'off' || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const focus = selector => {
    // refresh() mounts the form synchronously. Delaying focus until the next
    // frame could steal the first keystrokes after a user selects another field.
    const element = root.querySelector(selector);
    element?.focus({ preventScroll: true });
    element?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() });
  };
  const syncRadio = audio => {
    const page = root.querySelector('.page-radio');
    if (!page) return;
    const play = page.querySelector('[data-page-action="audio-toggle"]');
    play.setAttribute('aria-label', `${audio.playing ? 'Pause' : 'Play'} ambient radio`);
    play.disabled = !!audio.loading;
    play.setAttribute('aria-busy', String(!!audio.loading));
    play.innerHTML = audio.playing ? '<span class="pause-symbol"></span>' : '<span class="play-symbol"></span>';
    page.querySelector('.radio-wave').classList.toggle('is-playing', audio.playing);
    page.querySelector('.radio-status').textContent = audio.error || (audio.loading ? 'Tuning in…' : audio.playing ? 'You’re tuned in' : 'Press play. Settle in.');
    page.querySelector('.radio-copy h2').textContent = audio.title;
    page.querySelector('.radio-subtitle').textContent = audio.subtitle;
    const volume = page.querySelector('[data-page-action="audio-volume"]');
    if (document.activeElement !== volume) volume.value = audio.volume;
    volume.parentElement.lastElementChild.textContent = `${Math.round(audio.volume * 100)}%`;
    page.querySelectorAll('[data-page-action="station"]').forEach(button => {
      const active = button.dataset.station === audio.station;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
      button.querySelector('.radio-station-arrow').textContent = active ? '●' : '↗';
    });
  };
  const unsubscribe = root.querySelector('.page-radio') ? subscribeAudio(syncRadio) : () => {};
  root.querySelectorAll('[data-page-field], [data-studio-note]').forEach(element => {
    element.addEventListener('input', () => {
      if (element.dataset.pageField === 'journal-title') state.journalTitle = element.value;
      if (element.dataset.pageField === 'journal-body') state.journalBody = element.value;
      if (element.dataset.pageField?.startsWith('journal-')) state.journalDate ||= todayKey();
      if (element.dataset.studioNote) {
        const note = state.studioNotes?.find(item => item.id === element.dataset.studioNote);
        if (note) note.text = element.value;
      }
      refresh({render:false});
    });
  });
  root.querySelector('[data-page-form="schedule"]')?.addEventListener('input', event => {
    const form = event.currentTarget;
    state.planDrafts ||= {};
    state.planDrafts[form.dataset.date] = Object.fromEntries(new FormData(form));
    refresh({ render: false });
  });
  root.querySelector('[data-page-form="schedule"]')?.addEventListener('submit', event => {
    event.preventDefault();
    const form=event.currentTarget; const fields=new FormData(form);
    const title=String(fields.get('title')||'').trim();
    const start=String(fields.get('start')); const end=String(fields.get('end'));
    if (!title || !start || !end || end <= start) {
      form.querySelector('.page-form-error').textContent = !title ? 'Give your plan a name.' : 'Choose an end time after the start time.';
      return;
    }
    state.planDays[form.dataset.date] = { ...state.planDays[form.dataset.date],title,subject:String(fields.get('subject')||'').trim(),start,end };
    delete state.planDrafts?.[form.dataset.date];
    state.editEvent=null;
    refresh({message:'Your plan is updated.'});
  });
  root.querySelectorAll('[data-page-action]').forEach(element => {
    const action = element.dataset.pageAction;
    element.addEventListener(action === 'audio-volume' ? 'input' : action === 'task' ? 'change' : 'click', async () => {
      if (action === 'navigate') {
        context.navigate?.(element.dataset.space,element.dataset.tab);
        return;
      }
      if (action === 'task') { state.tasks ||= {}; state.tasks[element.dataset.task] = element.checked; }
      if (action === 'mood') state.mood = element.dataset.mood;
      if (action === 'save-article') state.saved = !state.saved;
      if (action === 'edit-journal') state.journalEditing = !state.journalEditing;
      if (action === 'copy-color') {
        const value=element.dataset.color;
        try {
          if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
          await navigator.clipboard.writeText(value);
          copiedColor=value; copyFailure=null;
          notify(`${value} copied to your clipboard.`);
        } catch {
          copiedColor=null; copyFailure=value;
          notify('Automatic copy is unavailable. Select the color code and copy it manually.','error');
        }
      }
      if (action === 'audio-toggle') {
        await toggleAudio();
        const audio=getAudioState();
        if (audio.error) notify(audio.error,'error');
        return;
      }
      if (action === 'audio-volume') { setVolume(element.value); return; }
      if (action === 'station') { setStation(element.dataset.station); return; }
      if (action === 'library-filter') { state.libraryFilter=element.dataset.filter; state.readerBook=null; }
      if (action === 'read-book') state.readerBook=element.dataset.book;
      if (action === 'close-reader') state.readerBook=null;
      if (action === 'save-book') { state.savedBooks ||= {}; state.savedBooks[element.dataset.book]=!state.savedBooks[element.dataset.book]; }
      if (action === 'edit-event') state.editEvent=element.dataset.date;
      if (action === 'close-event') { delete state.planDrafts?.[state.editEvent]; state.editEvent=null; }
      if (action === 'delete-event') { delete state.planDrafts?.[element.dataset.date]; delete state.planDays[element.dataset.date]; state.editEvent=null; }
      if (action === 'toggle-event') state.planDays[element.dataset.date].done=!state.planDays[element.dataset.date].done;
      if (action === 'schedule-week') { state.weekOffset=Number(state.weekOffset||0)+Number(element.dataset.offset); state.editEvent=null; }
      if (action === 'schedule-today') { state.weekOffset=0; state.editEvent=null; }
      if (action === 'add-note') {
        const { id } = addStudioNote(state);
        refresh({message:'Room for a new idea.'});
        focus(`[data-studio-note="${id}"]`);
        return;
      }
      if (action === 'delete-note') {
        const index=state.studioNotes.findIndex(note=>note.id===element.dataset.note);
        if (index>=0) { state.deletedStudioNotes ||= []; state.deletedStudioNotes.push({note:state.studioNotes[index],index}); state.studioNotes.splice(index,1); }
      }
      if (action === 'restore-note') {
        const item=state.deletedStudioNotes?.pop();
        if (item) state.studioNotes.splice(item.index,0,item.note);
      }
      const feedback = action === 'delete-event' ? 'Plan removed.'
        : action === 'delete-note' ? 'Idea removed. You can undo it below.'
        : action === 'restore-note' ? 'Idea restored.'
        : action === 'edit-journal' && !state.journalEditing ? 'Journal entry updated.' : undefined;
      refresh(feedback ? {message:feedback} : {});
      if (action === 'edit-journal' && state.journalEditing) focus('#journal-title');
      if (action === 'read-book') focus('[data-library-reader]');
      if (action === 'edit-event') focus('[data-page-form="schedule"] input[name="title"]');
      if (action === 'copy-color' && copyFailure) { focus('.palette-copy-manual'); requestAnimationFrame(()=>root.querySelector('.palette-copy-manual')?.select()); }
    });
  });
  root.querySelectorAll('a[href^="#notes-"]').forEach(link=>link.addEventListener('click',event=>{
    event.preventDefault();
    root.querySelector(link.getAttribute('href'))?.scrollIntoView({behavior:scrollBehavior(),block:'start'});
    root.querySelectorAll('.notes-toc a').forEach(item=>item.classList.toggle('active',item===link));
  }));
  syncRadio(getAudioState());
  return unsubscribe;
}
