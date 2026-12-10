export const AUDIO_STATIONS = [
  { id: 'evening', title: 'Evening Orbit', subtitle: 'Warm ambient · a little room to think', frequency: 130.81 },
  { id: 'focus', title: 'Soft Focus', subtitle: 'Quiet textures · find your flow', frequency: 146.83 },
  { id: 'morning', title: 'Morning Light', subtitle: 'Airy tones · a fresh beginning', frequency: 174.61 },
];

let audioContext;
let master;
let voices = [];
let soundNodes = [];
let pendingToggle;
const state = { playing: false, volume: 0.35, station: 'evening', error: null, loading: false };
const listeners = new Set();

try {
  const saved = JSON.parse(globalThis.localStorage?.getItem('orbit.audio') || 'null');
  if (saved && typeof saved.volume === 'number' && Number.isFinite(saved.volume)) {
    state.volume = Math.max(0, Math.min(1, saved.volume));
  }
  if (AUDIO_STATIONS.some(station => station.id === saved?.station)) state.station = saved.station;
} catch { /* Listening still works when preferences cannot be read. */ }

function savePreferences() {
  try {
    globalThis.localStorage?.setItem('orbit.audio', JSON.stringify({ volume: state.volume, station: state.station }));
  } catch { /* Audio controls remain available without browser storage. */ }
}

export function getAudioState() {
  return { ...state, ...AUDIO_STATIONS.find(station => station.id === state.station), station: state.station };
}

function emit() { listeners.forEach(listener => listener(getAudioState())); }

export function subscribeAudio(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function stopVoices() {
  voices.forEach(voice => { try { voice.stop(); } catch {} });
  soundNodes.forEach(node => { try { node.disconnect(); } catch {} });
  voices = [];
  soundNodes = [];
}

function makeSound() {
  stopVoices();
  const station = AUDIO_STATIONS.find(item => item.id === state.station);
  const filter = audioContext.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 1100;
  filter.connect(master);
  soundNodes.push(filter);
  [1, 1.5, 2, 2.5].forEach((ratio, index) => {
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = station.frequency * ratio;
    oscillator.detune.value = [-5, 3, -2, 5][index];
    gain.gain.value = [0.065, 0.035, 0.02, 0.015][index];
    oscillator.connect(gain);
    gain.connect(filter);
    soundNodes.push(oscillator, gain);
    oscillator.start();
    voices.push(oscillator);
    const drift = audioContext.createOscillator();
    const driftGain = audioContext.createGain();
    drift.frequency.value = 0.08 + index * 0.027;
    driftGain.gain.value = 0.008;
    drift.connect(driftGain);
    driftGain.connect(gain.gain);
    soundNodes.push(drift, driftGain);
    drift.start();
    voices.push(drift);
  });
}

export function toggleAudio() {
  // A second click while resume is pending shares the first operation.
  if (pendingToggle) return pendingToggle;
  pendingToggle = changePlayback().finally(() => { pendingToggle = undefined; });
  return pendingToggle;
}

async function changePlayback() {
  state.error = null;
  state.loading = true;
  emit();
  try {
    if (!audioContext || audioContext.state === 'closed') {
      const AudioContextClass = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AudioContextClass) throw new Error('unsupported');
      stopVoices();
      audioContext = new AudioContextClass();
      master = audioContext.createGain();
      master.gain.value = 0;
      master.connect(audioContext.destination);
      audioContext.onstatechange = () => {
        if (audioContext.state !== 'running' && state.playing) {
          state.playing = false;
          master.gain.value = 0;
          state.error = 'Audio was interrupted. Press play to listen again.';
          emit();
        }
      };
    }
    if (state.playing) {
      master.gain.setTargetAtTime(0, audioContext.currentTime, 0.18);
      state.playing = false;
    } else {
      await audioContext.resume();
      if (audioContext.state !== 'running') throw new Error('not-running');
      if (!voices.length) makeSound();
      master.gain.setTargetAtTime(state.volume, audioContext.currentTime, 0.18);
      state.playing = true;
    }
  } catch (error) {
    state.playing = false;
    if (master) master.gain.value = 0;
    stopVoices();
    state.error = error.message === 'unsupported'
      ? 'Audio is not supported in this browser.'
      : 'Audio could not start. Press play to try again.';
  } finally {
    state.loading = false;
    emit();
  }
  return state.playing;
}

export function setVolume(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return false;
  state.volume = Math.max(0, Math.min(1, number));
  if (master && state.playing) master.gain.setTargetAtTime(state.volume, audioContext.currentTime, 0.1);
  savePreferences();
  emit();
  return true;
}

export function setStation(id) {
  if (!AUDIO_STATIONS.some(station => station.id === id)) return false;
  if (id === state.station) return true;
  state.station = id;
  state.error = null;
  try {
    if (audioContext && voices.length) makeSound();
  } catch {
    stopVoices();
    state.playing = false;
    state.error = 'This sound could not start. Press play to try again.';
  }
  savePreferences();
  emit();
  return true;
}
