// Text-to-speech, microphone recording and speech recognition helpers.
import { settings } from './db.js';

export const FEMALE = new Set(['Rachel', 'Monica', 'Phoebe', 'Janice', 'Emily', 'Carol', 'Susan', 'Mrs. Geller',
  'Amy', 'Mona', 'Kathy', 'Janine', 'Elizabeth', 'Jill', 'Erica', 'Joanna', 'Ursula', 'Charlie', 'Woman', 'Julie',
  'Bonnie', 'Estelle', 'Judy', 'Sandra', 'Ella', 'Nurse', 'Waitress', 'Barbara', 'Leslie', 'Fake Monica', 'Kate',
  'Tag\'s Girlfriend', 'Cecilia', 'Phoebe Sr.', 'Alice', 'Mrs. Bing', 'Aurora', 'Celia', 'Kristen', 'Rachel\'s Mom']);

// ---------- TTS ----------
let voices = [];
function loadVoices() {
  voices = (window.speechSynthesis?.getVoices() || []).filter(v => /^en[-_]/i.test(v.lang));
  return voices;
}
if ('speechSynthesis' in window) {
  loadVoices();
  speechSynthesis.onvoiceschanged = loadVoices;
}
export function englishVoices() {
  if (!voices.length) loadVoices();
  // en-US first
  return [...voices].sort((a, b) => (b.lang.includes('US') - a.lang.includes('US')) || a.name.localeCompare(b.name));
}
function guessFemale(v) { return /female|woman|samantha|zira|aria|jenny|sfg|tpc|iog|-f\d|#female/i.test(v.name + v.voiceURI); }
function guessMale(v) { return /male|man|david|guy|davis|iom|tpd|sfg-?m|-m\d|#male/i.test(v.name + v.voiceURI) && !guessFemale(v); }

export async function pickVoice(speaker) {
  const s = await settings();
  const list = englishVoices();
  const female = !speaker || FEMALE.has(speaker);
  const wanted = female ? s.voiceF : s.voiceM;
  let v = list.find(x => x.voiceURI === wanted);
  // Accent mix: give some characters a different English locale (UK, Australia...) so they stand apart.
  if (!v && s.accentMix && speaker) {
    const loc = ACCENT[speaker] || pickBy(speaker, ['en-US', 'en-US', 'en-GB', 'en-AU', 'en-CA']);
    v = list.find(x => x.lang.replace('_', '-') === loc && (female ? !guessMale(x) : !guessFemale(x)))
      || list.find(x => x.lang.replace('_', '-') === loc);
  }
  if (!v) v = list.find(x => x.lang.replace('_', '-') === 'en-US' && (female ? guessFemale(x) : guessMale(x)));
  if (!v) v = list.find(x => x.lang.replace('_', '-') === 'en-US') || list[0];
  return v || null;
}

// Android Chrome usually exposes only ONE voice per language, so male/female voices can't be chosen.
// Pitch and speed still work, so every character gets their own pitch/speed "profile".
const PROFILE = {
  Rachel: { pitch: 1.2, rate: 1.0 }, Monica: { pitch: 1.05, rate: 1.06 }, Phoebe: { pitch: 1.45, rate: 0.95 },
  Ross: { pitch: 0.78, rate: 0.95 }, Joey: { pitch: 0.6, rate: 1.0 }, Chandler: { pitch: 0.92, rate: 1.08 },
};
const ACCENT = { Rachel: 'en-US', Monica: 'en-US', Ross: 'en-US', Joey: 'en-US', Phoebe: 'en-AU', Chandler: 'en-GB' };
function pickBy(name, arr) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return arr[h % arr.length];
}
export function voiceProfile(speaker) {
  if (!speaker) return { pitch: 1, rate: 1 };
  if (PROFILE[speaker]) return PROFILE[speaker];
  const female = FEMALE.has(speaker);
  return {
    pitch: pickBy(speaker, female ? [1.12, 1.3, 1.0, 1.38] : [0.7, 0.85, 0.65, 0.95]),
    rate: pickBy(speaker + '~', [0.96, 1.0, 1.04]),
  };
}

let speakToken = 0;
/** Speak text; resolves when finished (or cancelled). Returns duration in ms. */
export async function speak(text, { speaker = '', rate } = {}) {
  if (!('speechSynthesis' in window)) throw new Error('이 브라우저는 음성 읽기를 지원하지 않아요.');
  const s = await settings();
  stopSpeaking();
  const my = ++speakToken;
  const v = await pickVoice(speaker);
  // Android Chrome can cut off long utterances, so speak sentence chunks in sequence.
  const chunks = splitForTts(text);
  const t0 = performance.now();
  for (const c of chunks) {
    if (my !== speakToken) break;
    await new Promise(resolve => {
      const u = new SpeechSynthesisUtterance(c);
      if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'en-US';
      const pf = s.voiceVariety === false ? { pitch: 1, rate: 1 } : voiceProfile(speaker);
      u.pitch = pf.pitch;
      u.rate = Math.min(2, (rate || s.rate || 0.9) * pf.rate);
      u.onend = u.onerror = () => resolve();
      speechSynthesis.speak(u);
    });
  }
  return performance.now() - t0;
}
export function stopSpeaking() {
  speakToken++;
  if ('speechSynthesis' in window) speechSynthesis.cancel();
}
function splitForTts(text) {
  const parts = text.match(/[^.!?]+[.!?]*["')\]]*\s*/g) || [text];
  const out = [];
  let buf = '';
  for (const p of parts) {
    if ((buf + p).length > 180 && buf) { out.push(buf.trim()); buf = ''; }
    buf += p;
  }
  if (buf.trim()) out.push(buf.trim());
  return out.length ? out : [text];
}

// ---------- Recording ----------
export class Recorder {
  constructor() { this.rec = null; this.stream = null; this.chunks = []; this.url = null; }
  get active() { return !!this.rec && this.rec.state === 'recording'; }
  async start() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('이 브라우저에서는 녹음을 쓸 수 없어요.');
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.chunks = [];
    this.rec = new MediaRecorder(this.stream);
    this.rec.ondataavailable = e => { if (e.data.size) this.chunks.push(e.data); };
    this.done = new Promise(resolve => {
      this.rec.onstop = () => {
        if (this.url) URL.revokeObjectURL(this.url);
        this.blob = new Blob(this.chunks, { type: this.rec.mimeType || 'audio/webm' });
        this.url = URL.createObjectURL(this.blob);
        this.stream.getTracks().forEach(t => t.stop());
        resolve(this.url);
      };
    });
    this.rec.start();
  }
  async stop() {
    if (!this.rec || this.rec.state === 'inactive') return this.url;
    this.rec.stop();
    return this.done;
  }
  play() {
    if (!this.url) return null;
    const a = new Audio(this.url);
    a.play();
    return a;
  }
}

// ---------- Speech recognition ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canRecognize = !!SR;

/** One-shot recognition of a short utterance. Resolves with transcript ('' if nothing). */
export function recognizeOnce() {
  return new Promise((resolve, reject) => {
    if (!SR) return reject(new Error('이 브라우저는 음성 인식을 지원하지 않아요. Chrome을 써 주세요.'));
    const r = new SR();
    r.lang = 'en-US';
    r.interimResults = false;
    r.maxAlternatives = 3;
    let best = '';
    r.onresult = e => { best = Array.from(e.results).map(x => x[0].transcript).join(' '); };
    r.onerror = e => {
      if (e.error === 'no-speech') resolve('');
      else if (e.error === 'not-allowed') reject(new Error('마이크 권한을 허용해 주세요.'));
      else reject(new Error('음성 인식 오류: ' + e.error));
    };
    r.onend = () => resolve(best);
    r.start();
  });
}

/** Long-form recognition (OPIc answers). Restarts itself when the browser stops it after silence. */
export class LongRecognizer {
  constructor(onUpdate) { this.onUpdate = onUpdate; this.finalText = ''; this.running = false; }
  start() {
    if (!SR) throw new Error('이 브라우저는 음성 인식을 지원하지 않아요. Chrome을 써 주세요.');
    this.running = true;
    this._spawn();
  }
  _spawn() {
    const r = new SR();
    this.r = r;
    r.lang = 'en-US';
    r.continuous = true;
    r.interimResults = true;
    let sessionFinal = '';
    r.onresult = e => {
      let interim = '';
      sessionFinal = '';
      for (let i = 0; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) sessionFinal += t + ' ';
        else interim += t;
      }
      this.onUpdate?.((this.finalText + sessionFinal + interim).trim());
    };
    r.onerror = e => { if (e.error === 'not-allowed') { this.running = false; this.onError?.(new Error('마이크 권한을 허용해 주세요.')); } };
    r.onend = () => {
      this.finalText += sessionFinal;
      if (this.running) setTimeout(() => this.running && this._spawn(), 150);
      else this.onUpdate?.(this.finalText.trim());
    };
    r.start();
  }
  stop() {
    this.running = false;
    try { this.r?.stop(); } catch (e) { /* already stopped */ }
    return new Promise(resolve => setTimeout(() => resolve(this.finalText.trim()), 600));
  }
}

// ---------- scoring ----------
const NUM = { zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10' };
export function words(text) {
  return text.toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9' ]+/g, ' ')
    .split(/\s+/)
    .map(w => w.replace(/^'+|'+$/g, ''))
    .map(w => NUM[w] || w)
    .filter(Boolean);
}
/** Compare target vs spoken. Returns {score, marks:[{w, ok}]} marks over target words. */
export function compare(target, spoken) {
  const a = words(target), b = words(spoken);
  const n = a.length, m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    dp[i][j] = a[i] === b[j] || a[i].replace(/'/g, '') === b[j].replace(/'/g, '') ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ok = new Array(n).fill(false);
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j] || a[i].replace(/'/g, '') === b[j].replace(/'/g, '')) { ok[i] = true; i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  const hit = ok.filter(Boolean).length;
  const score = n ? Math.round((hit / Math.max(n, m * 0.8)) * 100) : 0;
  return { score: Math.min(100, score), marks: a.map((w, k) => ({ w, ok: ok[k] })) };
}
