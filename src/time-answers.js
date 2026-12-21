// Calendar arithmetic is done on UTC dates constructed from the user's local
// calendar fields. A 23- or 25-hour day still counts as one calendar day.
const day = 86400000;
const names = 'january february march april may june july august september october november december'.split(' ');
const days = 'sunday monday tuesday wednesday thursday friday saturday'.split(' ');
const plural = n => Math.abs(n) === 1 ? ' day' : ' days';
const readable = value => new Date(value).toLocaleDateString('en-US', {
  weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC',
});

function asDate(text, today, direction = 1) {
  if (/^(?:today|tomorrow|yesterday)$/.test(text)) return today + ({ today: 0, tomorrow: day, yesterday: -day })[text];
  const nextDay = text.startsWith('next ') && days.indexOf(text.slice(5));
  if (nextDay !== false && nextDay >= 0) return today + ((nextDay - new Date(today).getUTCDay() + 7) % 7 || 7) * day;
  const iso = /^(\d{4})-(\d\d)-(\d\d)$/.exec(text);
  const english = /^([a-z]{3,9}) (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(text);
  const reverse = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3,9})(?:,? (\d{4}))?$/.exec(text);
  if (!iso && !english && !reverse) return;
  const name = english?.[1] || reverse?.[2];
  const month = iso ? Number(iso[2]) - 1 : names.findIndex(item => item === name || item.slice(0, 3) === name);
  const date = Number(iso?.[3] || english?.[2] || reverse?.[1]);
  const year = iso?.[1] || english?.[3] || reverse?.[3];
  if (month < 0 || month > 11 || date < 1 || date > 31 || year && Number(year) < 1000) return;
  const start = year ? Number(year) : new Date(today).getUTCFullYear();
  for (let i = 0; i <= (year ? 0 : 8); i++) {
    const value = Date.UTC(start + i * direction, month, date);
    if (new Date(value).getUTCMonth() !== month) continue;
    if (year || (value - today) * direction >= 0) return value;
  }
}

function dateAnswer(text, today) {
  const result = (value, detail) => ({ kind: 'calendar', label: 'Calendar', value, detail });
  if (/^(?:what(?:'s| is)(?: the)?(?: today'?s date| date today)|what day is (?:it|today)|what day of the week is it)$/.test(text)) {
    return result(readable(today), 'Local calendar');
  }
  text = text
    .replace(/^(?:how many |number of )?days? (?:are\s+)?(?:left|remaining|there)\s+(?=until|till|to|since|between|from)/, 'days ')
    .replace(/^what(?:'s| is) (?:the )?date\s+(?=\d)/, 'what date is ')
    .replace(/^what date is it\s+/, 'what date is ')
    .replace(/^what day is it\s+/, 'what day is ')
    .replace(/^what(?:'s| is)\s+(?=\d{1,5} (?:days?|weeks?) (?:from|after|before)\b)/, '');
  const between = /^(?:how many )?days? (?:until|till|to|since|between|from) (.+)$/.exec(text);
  if (between) {
    const since = /\bsince\b/.test(text);
    const range = /\b(?:between|from)\b/.test(text) ? /^(.+) (?:and|to|until) (.+)$/.exec(between[1]) : null;
    const start = range ? asDate(range[1], today) : today;
    if (start === undefined) return;
    const end = asDate(range ? range[2] : between[1], start, since ? -1 : 1);
    if (end === undefined) return;
    const difference = (end - start) / day;
    const value = Math.abs(difference) + plural(difference);
    const suffix = range || !difference ? '' : difference < 0 ? ' ago' : since ? ' from now' : '';
    return result(value + suffix, range ? readable(start) + ' → ' + readable(end) : readable(end));
  }
  const offset = /^(?:what (?:day|date) (?:is|will it be) )?(?:in )?(\d{1,5}) (days?|weeks?) (from|after|before|ago)(?: (.+))?$/.exec(text);
  if (offset) {
    if (offset[3] === 'ago' ? offset[4] : !offset[4]) return;
    const base = offset[4] ? asDate(offset[4], today) : today;
    if (base === undefined) return;
    const value = Number(offset[1]) * (offset[2].startsWith('week') ? 7 : 1) * (/before|ago/.test(offset[3]) ? -1 : 1);
    const target = base + value * day;
    if (new Date(target).getUTCFullYear() > 9999 || new Date(target).getUTCFullYear() < 1000) return;
    return result(readable(target), Math.abs(value) + plural(value) + (value >= 0 ? ' after ' : ' before ') + readable(base));
  }
  const weekday = /^(?:(?:what )?(?:day|date)(?: of the week)? (?:is|was|will) |day of )(.*?)(?: be)?$/.exec(text);
  if (weekday || /^next [a-z]+$/.test(text)) {
    const date = asDate(weekday ? weekday[1] : text, today, /\bwas\b/.test(text) ? -1 : 1);
    if (date !== undefined) return result(readable(date), 'Local calendar');
  }
}

let zones;
function resolveZone(name) {
  if (!name || /^(?:here|local|my time|local time)$/.test(name)) return Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!zones) {
    zones = new Map();
    for (const zone of Intl.supportedValuesOf?.('timeZone') || []) {
      zones.set(zone.toLowerCase(), zone);
      zones.set(zone.split('/').at(-1).toLowerCase().replaceAll('_', ' '), zone);
    }
    for (const [zone, aliases] of [
      ['UTC', 'utc|gmt'], ['America/Chicago', 'chicago|austin|houston|dallas|ct|central time'],
      ['America/New_York', 'nyc|new york|boston|washington dc|miami|et|eastern time'],
      ['America/Los_Angeles', 'la|los angeles|san francisco|seattle|pt|pacific time'],
      ['America/Denver', 'denver|mt|mountain time'], ['Europe/London', 'london|uk'],
      ['Europe/Paris', 'paris'], ['Asia/Tokyo', 'tokyo|japan|jst'], ['Asia/Shanghai', 'beijing|shanghai'],
      ['Asia/Kolkata', 'kolkata|mumbai|delhi|new delhi|india|bengaluru'], ['Australia/Sydney', 'sydney'],
    ]) for (const alias of aliases.split('|')) zones.set(alias, zone);
  }
  return zones.get(name);
}

// Convert an instant to a wall clock expressed numerically on a UTC scale.
// Check the offsets on both sides of a clock change to identify gaps and
// repeated times. Never silently interpret a nonexistent time as an hour later.
function wallClock(zone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  });
  return instant => {
    const parts = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, Number(part.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  };
}

function display(instant, zone, withTime) {
  return new Date(instant).toLocaleString('en-US', withTime
    ? { timeZone: zone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }
    : { timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
}
const locationName = zone => zone.split('/').at(-1).replaceAll('_', ' ');
function zoneOffset(zone, now) {
  return wallClock(zone)(now) - now.getTime();
}

function formatDifference(ms) {
  if (!ms) return 'the same time';
  const minutes = Math.round(Math.abs(ms) / 60000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const value = hours ? hours + (hours === 1 ? ' hour' : ' hours') + (rest ? ' ' + rest + (rest === 1 ? ' minute' : ' minutes') : '') : rest + (rest === 1 ? ' minute' : ' minutes');
  return { ahead: ms > 0, value };
}

function compareZones(text, now) {
  const pair = /^(?:what(?:'s| is) (?:the )?)?(?:time difference|time gap|time zone difference|difference in time) (?:between|from) (.+?) (?:and|to) (.+?)$/.exec(text)
    || /^(?:compare )?(?:the )?(?:time|time zones?|clocks?) (?:in )?(.+?) (?:and|vs\.?|versus|with) (.+?)$/.exec(text)
    || /^(?:how many hours? (?:ahead|behind) is )(.+?) (?:than|compared to|from) (.+?)$/.exec(text);
  if (!pair) return;
  const left = resolveZone(pair[1].replace(/\b(?:time|now)\b/g, '').trim());
  const right = resolveZone(pair[2].replace(/\b(?:time|now)\b/g, '').trim());
  if (!left || !right) return;
  const diff = formatDifference(zoneOffset(left, now) - zoneOffset(right, now));
  const leftName = locationName(left);
  const rightName = locationName(right);
  let value;
  if (typeof diff === 'string') value = leftName + ' and ' + rightName + ' share ' + diff;
  else value = leftName + ' is ' + diff.value + (diff.ahead ? ' ahead of ' : ' behind ') + rightName;
  return { kind: 'clock', label: 'Time zones', value,
    detail: display(now, left, true) + ' in ' + leftName + ' · ' + display(now, right, true) + ' in ' + rightName };
}

function twoClocks(text, now) {
  const match = /^(?:what time is it|what(?:'s| is) the time|current time) (?:in|for) (.+?) (?:and|vs\.?|versus) (.+?)$/.exec(text);
  if (!match) return;
  const left = resolveZone(match[1].trim());
  const right = resolveZone(match[2].trim());
  if (!left || !right) return;
  const diff = formatDifference(zoneOffset(left, now) - zoneOffset(right, now));
  const leftName = locationName(left);
  const rightName = locationName(right);
  return { kind: 'clock', label: 'World clock',
    value: display(now, left, true) + ' · ' + display(now, right, true),
    detail: leftName + ' vs ' + rightName + (typeof diff === 'string' ? ' · same time' : ' · ' + leftName + ' is ' + diff.value + (diff.ahead ? ' ahead' : ' behind')) };
}

function clockAnswer(text, now) {
  if (/^(?:what(?:'s| is) )?(?:the )?(?:local |current )?time(?: is it)?(?: now| right now)?$/.test(text) || /^what time is it$/.test(text)) {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return { kind: 'clock', label: 'Local time', value: display(now, zone, true), detail: 'Local time · ' + display(now, zone, false) };
  }
  const compared = compareZones(text, now) || twoClocks(text, now);
  if (compared) return compared;
  const current = /^(?:what )?(?:the )?(?:local |current )?time(?: is it)? in (.+?)(?: now| right now)?$/.exec(text)
    || /^(.+?) (?:local )?time(?: now)?$/.exec(text);
  if (current) {
    const zone = resolveZone(current[1]);
    if (!zone) return;
    return { kind: 'clock', label: 'World clock', value: display(now, zone, true),
      detail: locationName(zone) + ' · ' + display(now, zone, false) };
  }
  const match = /^(?:convert )?(\d{1,2})(?::(\d\d))?\s*(am|pm)?(?: (?:in )?(.+?))? (?:to|in) ([a-z_/ ]+?)(?: (?:on )?(\d{4}-\d\d-\d\d|today|tomorrow))?$/.exec(text);
  if (!match || !match[3] && !match[2]) return;
  const [, hours, minutes, meridiem, source, destination, requested] = match;
  const from = resolveZone(source);
  const to = resolveZone(destination);
  if (!from || !to || Number(minutes) > 59 || Number(hours) > (meridiem ? 12 : 23) || (meridiem && !Number(hours))) return;
  const hour = meridiem ? Number(hours) % 12 + (meridiem === 'pm' ? 12 : 0) : Number(hours);
  const wall = wallClock(from);
  const date = asDate(requested || 'today', Math.floor(wall(now) / day) * day);
  if (date === undefined) return;
  const desired = date + (hour * 60 + Number(minutes || 0)) * 60000;
  const offsets = new Set([-day, 0, day].map(diff => wall(desired + diff) - (desired + diff)));
  const readings = [...offsets].map(offset => desired - offset).filter(instant => wall(instant) === desired).sort((a, b) => a - b);
  const label = 'Time conversion';
  if (!readings.length) return { kind: 'clock', label, value: 'That time is skipped',
    detail: 'Clocks change in ' + locationName(from) + ' on ' + readable(date) + '. Choose a different time.' };
  const detail = readings.map(instant => display(instant, from, true) + ' in ' + locationName(from) + ' → ' + locationName(to)
    + ' · ' + display(instant, to, false)).join(' / ');
  return { kind: 'clock', label, value: readings.map(instant => display(instant, to, true)).join(' or '), detail };
}

export function timeAnswer(text, now = new Date()) {
  if (text.length > 120) return;
  if (/\b(?:days?|weeks?|date|next)\b/.test(text)) {
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const result = dateAnswer(text, today);
    if (result) return result;
  }
  if (/\btime\b|\d(?::\d\d| ?[ap]m)/.test(text)) return clockAnswer(text, now);
}
