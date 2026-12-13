// IndexedDB wrapper. Stores:
//  kv        : settings and small state, key -> value
//  episodes  : {id, season, order, title, lines:[[speaker,text],...]}
//  saved     : saved phrases (SRS cards), keyPath id
//  trans     : AI translation cache, key "epId:idx" -> {ko, notes}
//  opic      : OPIc scripts per question, keyPath qid
//  log       : study activity per day, key "YYYY-MM-DD" -> {shadow, review, write, opic}

const DB_NAME = 'english-lab';
const DB_VER = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('episodes')) {
        const s = db.createObjectStore('episodes', { keyPath: 'id' });
        s.createIndex('season', 'season');
      }
      if (!db.objectStoreNames.contains('saved')) {
        const s = db.createObjectStore('saved', { keyPath: 'id' });
        s.createIndex('due', 'due');
      }
      if (!db.objectStoreNames.contains('trans')) db.createObjectStore('trans');
      if (!db.objectStoreNames.contains('opic')) db.createObjectStore('opic', { keyPath: 'qid' });
      if (!db.objectStoreNames.contains('log')) db.createObjectStore('log');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function wrap(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function store(name, mode = 'readonly') {
  const db = await open();
  return db.transaction(name, mode).objectStore(name);
}

export async function get(name, key) { return wrap((await store(name)).get(key)); }
export async function put(name, value, key) {
  const s = await store(name, 'readwrite');
  return wrap(key === undefined ? s.put(value) : s.put(value, key));
}
export async function del(name, key) { return wrap((await store(name, 'readwrite')).delete(key)); }
export async function all(name) { return wrap((await store(name)).getAll()); }
export async function allKeys(name) { return wrap((await store(name)).getAllKeys()); }
export async function count(name) { return wrap((await store(name)).count()); }
export async function clear(name) { return wrap((await store(name, 'readwrite')).clear()); }

export async function entries(name) {
  const s = await store(name);
  const [keys, vals] = await Promise.all([wrap(s.getAllKeys()), wrap(s.getAll())]);
  return keys.map((k, i) => [k, vals[i]]);
}

export async function putMany(name, values) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(name, 'readwrite');
    const s = tx.objectStore(name);
    for (const v of values) {
      if (Array.isArray(v) && v.length === 2 && name !== 'episodes' && name !== 'saved' && name !== 'opic') s.put(v[1], v[0]);
      else s.put(v);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// episodes without loading their lines (for lists)
let epIndexCache = null;
export async function episodeIndex() {
  if (epIndexCache) return epIndexCache;
  const eps = await all('episodes');
  epIndexCache = eps
    .map(e => ({ id: e.id, season: e.season, order: e.order, title: e.title, n: e.lines.length }))
    .sort((a, b) => a.season - b.season || a.order - b.order);
  return epIndexCache;
}
export function invalidateEpisodeIndex() { epIndexCache = null; allEpCache = null; }

let allEpCache = null;
export async function allEpisodes() {
  if (!allEpCache) {
    allEpCache = (await all('episodes')).sort((a, b) => a.season - b.season || a.order - b.order);
  }
  return allEpCache;
}

// ---- settings ----
const DEFAULTS = {
  apiKey: '',
  model: 'claude-opus-5-5',
  rate: 0.9,
  voiceF: '',
  voiceM: '',
  voiceVariety: true,
  accentMix: false,
  showKo: true,
  opicLevel: 'IH',
  usage: { inTok: 0, outTok: 0, usd: 0, month: '' },
};
let settingsCache = null;
export async function settings() {
  if (!settingsCache) settingsCache = { ...DEFAULTS, ...((await get('kv', 'settings')) || {}) };
  return settingsCache;
}
export async function saveSettings(patch) {
  const s = await settings();
  Object.assign(s, patch);
  await put('kv', s, 'settings');
  return s;
}

// ---- activity log / streak ----
export function today(d = new Date()) {
  const z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
export async function logActivity(kind) {
  const k = today();
  const rec = (await get('log', k)) || {};
  rec[kind] = (rec[kind] || 0) + 1;
  await put('log', rec, k);
}
export async function streak() {
  const keys = new Set(await allKeys('log'));
  let n = 0;
  const d = new Date();
  if (!keys.has(today(d))) d.setDate(d.getDate() - 1); // today not studied yet: count up to yesterday
  while (keys.has(today(d))) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
