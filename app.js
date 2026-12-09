import * as db from './db.js';
import * as ai from './ai.js';
import { speak, stopSpeaking, Recorder, recognizeOnce, LongRecognizer, canRecognize, compare, words, englishVoices } from './speech.js';
import { CATEGORIES, QUESTIONS } from './opic-bank.js';

const MAIN = ['Rachel', 'Ross', 'Monica', 'Chandler', 'Joey', 'Phoebe'];
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const view = $('#view');

// ---------------- helpers ----------------
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
/** Display a script line: stage directions in parentheses shown dimmed. */
function fmtLine(text) {
  return esc(text).replace(/\(([^)]*)\)/g, '<span class="dir">($1)</span>');
}
/** Spoken part only (no stage directions). */
function clean(text) {
  return String(text).replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
}
function spClass(sp) { return MAIN.includes(sp) ? `sp-${sp}` : 'sp-other'; }

let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}
function setHeader(title, { back = false, right = '' } = {}) {
  $('#title').textContent = title;
  $('#backBtn').hidden = !back;
  $('#topRight').innerHTML = right;
}
$('#backBtn').onclick = () => history.length > 1 ? history.back() : go('#/home');
function go(hash) { location.hash = hash; }
const sleep = ms => new Promise(r => setTimeout(r, ms));
function busy(btn, on, label) {
  if (!btn) return;
  if (on) { btn.dataset.label = btn.innerHTML; btn.innerHTML = `<span class="spinner"></span> ${label || ''}`; btn.disabled = true; }
  else { btn.innerHTML = btn.dataset.label || btn.innerHTML; btn.disabled = false; }
}
function aiErr(e) { toast(e instanceof ai.AIError ? e.message : ('오류: ' + (e.message || e)), 4000); console.error(e); }
function fmtSec(s) { return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; }

// action registry: elements with data-act="name" call actions[name](el, event)
let actions = {};
let sheetActions = {};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const name = el.dataset.act;
  const inSheet = !!el.closest('#sheet');
  const fn = (inSheet ? sheetActions[name] : actions[name]) || actions[name] || sheetActions[name];
  if (fn) { e.preventDefault(); fn(el, e); }
});

// cleanup hooks run when leaving a view
let cleanups = [];
function onLeave(fn) { cleanups.push(fn); }
function runCleanups() { cleanups.forEach(f => { try { f(); } catch (e) { console.error(e); } }); cleanups = []; }

// ---------------- bottom sheet ----------------
function openSheet(html, acts = {}) {
  sheetActions = acts;
  const sh = $('#sheet');
  sh.innerHTML = `<div class="grip"></div>${html}`;
  sh.hidden = false;
  $('#sheetBackdrop').hidden = false;
  sh.scrollTop = 0;
}
let sheetCleanup = null;
function closeSheet() {
  $('#sheet').hidden = true;
  $('#sheetBackdrop').hidden = true;
  sheetActions = {};
  if (sheetCleanup) { sheetCleanup(); sheetCleanup = null; }
}
$('#sheetBackdrop').onclick = closeSheet;

// ---------------- router ----------------
const routes = [
  [/^#\/home$/, viewHome, 'home'],
  [/^#\/friends$/, viewSeasons, 'friends'],
  [/^#\/search$/, viewSearch, 'friends'],
  [/^#\/season\/(\d+)$/, viewSeason, 'friends'],
  [/^#\/ep\/([\w-]+)(?:\/(\d+))?$/, viewEpisode, 'friends'],
  [/^#\/review$/, viewReview, 'review'],
  [/^#\/saved$/, viewSaved, 'review'],
  [/^#\/session\/(speak|write)$/, viewSession, 'review'],
  [/^#\/write\/([\w-]+)\/(\d+)$/, viewWriteLine, 'review'],
  [/^#\/random$/, viewRandomWrite, 'review'],
  [/^#\/opic$/, viewOpic, 'opic'],
  [/^#\/opic\/notes$/, viewOpicNotes, 'opic'],
  [/^#\/opic\/topic\/(\d+)$/, viewOpicTopic, 'opic'],
  [/^#\/opic\/q\/([\w-]+)$/, viewOpicQuestion, 'opic'],
  [/^#\/opic\/practice\/([\w-]+)$/, viewOpicPractice, 'opic'],
  [/^#\/settings$/, viewSettings, 'settings'],
];

async function route() {
  runCleanups();
  closeSheet();
  stopSpeaking();
  const h = location.hash || '#/home';
  for (const [re, fn, tab] of routes) {
    const m = h.match(re);
    if (m) {
      $$('#tabs a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
      actions = {};
      view.innerHTML = '';
      window.scrollTo(0, 0);
      try { await fn(...m.slice(1)); } catch (e) { console.error(e); view.innerHTML = `<div class="card">문제가 생겼어요: ${esc(e.message)}</div>`; }
      return;
    }
  }
  go('#/home');
}
window.addEventListener('hashchange', route);

// ================= HOME =================
async function viewHome() {
  setHeader('English Lab');
  const [s, nEp, saved, streak, last] = await Promise.all([
    db.settings(), db.count('episodes'), db.all('saved'), db.streak(), db.get('kv', 'lastPos'),
  ]);
  const now = Date.now();
  const due = saved.filter(x => x.due <= now).length;
  let lastHtml = '';
  if (last && nEp) {
    const ep = (await db.episodeIndex()).find(e => e.id === last.ep);
    if (ep) lastHtml = `<a class="card" style="display:block;text-decoration:none;color:inherit" href="#/ep/${ep.id}/${last.idx}">
      <div class="small muted">이어서 보기</div><b>${esc(ep.id)}. ${esc(ep.title)}</b>
      <div class="progress" style="margin-top:8px"><i style="width:${Math.min(100, Math.round(last.idx / ep.n * 100))}%"></i></div></a>`;
  }
  view.innerHTML = `
    ${!nEp ? `<div class="card"><h2>👋 시작하기</h2><p class="small">먼저 <b>설정 → 프렌즈 대본 불러오기</b>에서 대본 파일(friends_all.json)을 넣어 주세요.</p><a class="btn primary block" href="#/settings">설정으로 가기</a></div>` : ''}
    ${!s.apiKey ? `<div class="card"><h2>🤖 AI 기능 켜기</h2><p class="small">뜻 풀이, 작문 첨삭, OPIc 스크립트에는 Claude API 키가 필요해요. 없어도 쉐도잉과 복습은 쓸 수 있어요.</p><a class="btn soft block" href="#/settings">API 키 넣기</a></div>` : ''}
    <div class="grid2">
      <div class="card center"><div class="big-num">${streak}</div><div class="small muted">🔥 연속 학습일</div></div>
      <a class="card center" style="text-decoration:none;color:inherit" href="#/review"><div class="big-num">${due}</div><div class="small muted">🔁 오늘 복습할 문장</div></a>
    </div>
    ${lastHtml}
    <div class="list">
      <a href="#/friends" class="chev">📺 프렌즈 쉐도잉<span class="meta">${nEp}편</span></a>
      <a href="#/session/speak" class="chev">🗣 말하기 복습<span class="meta">${due}개</span></a>
      <a href="#/random" class="chev">✍️ 랜덤 작문 연습</a>
      <a href="#/opic" class="chev">🎤 OPIc 스크립트<span class="meta">목표 ${esc(s.opicLevel)}</span></a>
    </div>
    <p class="small muted center">문장장 ${saved.length}개</p>`;
}

// ================= FRIENDS: seasons =================
async function viewSeasons() {
  setHeader('프렌즈', { right: `<a class="btn sm" href="#/search">🔍 검색</a>` });
  const idx = await db.episodeIndex();
  if (!idx.length) {
    view.innerHTML = `<div class="empty">아직 대본이 없어요.<br><br><a class="btn primary" href="#/settings">설정에서 대본 불러오기</a></div>`;
    return;
  }
  const seasons = [...new Set(idx.map(e => e.season))];
  view.innerHTML = `<div class="list">${seasons.map(s => {
    const n = idx.filter(e => e.season === s).length;
    return `<a href="#/season/${s}" class="chev">시즌 ${s}<span class="meta">${n}편</span></a>`;
  }).join('')}</div>`;
}

async function viewSeason(s) {
  s = Number(s);
  setHeader(`시즌 ${s}`, { back: true });
  const [idx, saved, prog] = await Promise.all([db.episodeIndex(), db.allKeys('saved'), db.get('kv', 'epProgress')]);
  const savedBy = {};
  saved.forEach(k => { const ep = String(k).split(':')[0]; savedBy[ep] = (savedBy[ep] || 0) + 1; });
  const p = prog || {};
  view.innerHTML = `<div class="list">${idx.filter(e => e.season === s).map(e => `
    <a href="#/ep/${e.id}">
      <div class="grow"><div><b>${esc(e.id)}</b> ${esc(e.title.replace(/^The One /i, '… '))}</div>
      ${p[e.id] ? `<div class="progress" style="margin-top:6px"><i style="width:${Math.min(100, Math.round(p[e.id] / e.n * 100))}%"></i></div>` : ''}</div>
      <span class="meta">${savedBy[e.id] ? `★${savedBy[e.id]}` : ''}</span>
    </a>`).join('')}</div>`;
}

// ================= FRIENDS: search =================
async function viewSearch() {
  setHeader('대사 검색', { back: true });
  view.innerHTML = `
    <input type="search" id="q" placeholder="예: how you doin, on a break" autofocus>
    <p class="small muted">영어 대사에서 찾아요. 두 단어 이상이면 그 순서대로 들어간 대사를 찾아요.</p>
    <div id="res"></div>`;
  const input = $('#q');
  let timer;
  input.oninput = () => { clearTimeout(timer); timer = setTimeout(run, 300); };
  async function run() {
    const q = input.value.trim().toLowerCase();
    const res = $('#res');
    if (q.length < 2) { res.innerHTML = ''; return; }
    const eps = await db.allEpisodes();
    const out = [];
    outer: for (const e of eps) {
      for (let i = 0; i < e.lines.length; i++) {
        const [sp, t] = e.lines[i];
        if (sp && t.toLowerCase().includes(q)) {
          out.push({ e, i, sp, t });
          if (out.length >= 200) break outer;
        }
      }
    }
    const re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig');
    res.innerHTML = out.length ? `<p class="small muted">${out.length >= 200 ? '200개 이상' : out.length + '개'}</p><div class="list">${out.map(r => `
      <a href="#/ep/${r.e.id}/${r.i}"><div><div class="small muted">${esc(r.e.id)} · <span class="${spClass(r.sp)}">${esc(r.sp)}</span></div>
      ${esc(r.t).replace(re, m => `<mark>${m}</mark>`)}</div></a>`).join('')}</div>` : '<div class="empty">결과가 없어요</div>';
  }
}

// ================= FRIENDS: episode =================
async function viewEpisode(id, lineArg) {
  const ep = await db.get('episodes', id);
  if (!ep) { setHeader('에피소드', { back: true }); view.innerHTML = '<div class="empty">에피소드를 찾을 수 없어요.</div>'; return; }
  setHeader(`${ep.id}. ${ep.title.replace(/^The One /i, '… ')}`, { back: true });
  const savedKeys = new Set((await db.allKeys('saved')).filter(k => String(k).startsWith(id + ':')));
  const speakers = MAIN.filter(m => ep.lines.some(l => l[0] === m));
  const st = { filter: '', selected: lineArg ? Number(lineArg) : -1, playing: false, token: 0, gap: true, hideMine: true, mode: 'listen' };

  view.innerHTML = `
    <div class="player">
      <div class="chips" id="chips">
        <span class="chip on" data-act="filter" data-sp="">전체</span>
        ${speakers.map(s => `<span class="chip" data-act="filter" data-sp="${s}">${s}</span>`).join('')}
      </div>
      <div class="row">
        <button class="btn primary" data-act="play" id="playBtn">▶ 연속 재생</button>
        <select id="mode" style="width:auto;flex:1">
          <option value="listen">듣고 따라하기</option>
          <option value="role">역할극 (선택한 인물 = 나)</option>
        </select>
      </div>
      <div class="row small muted" style="margin-top:6px">
        <label><input type="checkbox" id="gap" checked> 따라할 시간 주기</label>
        <label><input type="checkbox" id="hideMine" checked> 역할극에서 내 대사 가리기</label>
      </div>
    </div>
    <div class="script" id="script">${ep.lines.map((l, i) => l[0]
      ? `<div class="ln${savedKeys.has(`${id}:${i}`) ? ' saved' : ''}" data-i="${i}" data-act="line"><span class="sp ${spClass(l[0])}">${esc(l[0])}</span><span class="tx">${fmtLine(l[1])}</span></div>`
      : `<div class="ln note" data-i="${i}">${esc(l[1])}</div>`).join('')}</div>`;

  const lineEls = $$('.ln', $('#script'));
  const elAt = i => lineEls[i];
  $('#gap').onchange = e => { st.gap = e.target.checked; };
  $('#hideMine').onchange = e => { st.hideMine = e.target.checked; applyFilter(); };
  $('#mode').onchange = e => { st.mode = e.target.value; applyFilter(); };

  function applyFilter() {
    lineEls.forEach((el, i) => {
      const sp = ep.lines[i][0];
      el.classList.toggle('dim', !!st.filter && !!sp && sp !== st.filter && st.mode === 'listen');
      el.classList.toggle('hidden-text', st.mode === 'role' && st.hideMine && !!st.filter && sp === st.filter);
    });
  }
  function mark(i) {
    lineEls.forEach(el => el.classList.remove('cur'));
    if (i >= 0 && elAt(i)) {
      elAt(i).classList.add('cur');
      elAt(i).scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  // remember reading position
  let posTimer;
  const savePos = async i => {
    clearTimeout(posTimer);
    posTimer = setTimeout(async () => {
      await db.put('kv', { ep: id, idx: i }, 'lastPos');
      const prog = (await db.get('kv', 'epProgress')) || {};
      if (!prog[id] || i > prog[id]) { prog[id] = i; await db.put('kv', prog, 'epProgress'); }
    }, 800);
  };
  const onScroll = () => {
    const mid = window.innerHeight * 0.4;
    const el = lineEls.find(x => x.getBoundingClientRect().bottom > mid);
    if (el) savePos(Number(el.dataset.i));
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onLeave(() => { window.removeEventListener('scroll', onScroll); st.token++; st.playing = false; });

  actions.filter = el => {
    st.filter = el.dataset.sp;
    $$('#chips .chip').forEach(c => c.classList.toggle('on', c === el));
    if (st.mode === 'role' && !st.filter) toast('역할극은 위에서 내가 맡을 인물을 골라 주세요.');
    applyFilter();
  };
  actions.line = el => {
    const i = Number(el.dataset.i);
    st.selected = i;
    if (st.playing) stopPlay();
    mark(i);
    openLineSheet(ep, i, savedKeys, () => { lineEls.forEach((x, k) => x.classList.toggle('saved', savedKeys.has(`${id}:${k}`))); }, j => { st.selected = j; mark(j); });
  };
  actions.play = () => (st.playing ? stopPlay() : startPlay());

  function stopPlay() {
    st.playing = false;
    st.token++;
    stopSpeaking();
    $('#playBtn').textContent = '▶ 연속 재생';
  }
  async function startPlay() {
    if (st.mode === 'role' && !st.filter) { toast('역할극은 위에서 내가 맡을 인물을 먼저 골라 주세요.'); return; }
    st.playing = true;
    const my = ++st.token;
    $('#playBtn').textContent = '⏸ 멈춤';
    let start = st.selected >= 0 ? st.selected : (() => {
      const top = lineEls.find(x => x.getBoundingClientRect().top > 120);
      return top ? Number(top.dataset.i) : 0;
    })();
    db.logActivity('shadow');
    for (let i = start; i < ep.lines.length; i++) {
      if (my !== st.token) return;
      const [sp, text] = ep.lines[i];
      if (!sp) continue;
      const spoken = clean(text);
      if (!spoken) continue;
      if (st.mode === 'listen' && st.filter && sp !== st.filter) continue;
      st.selected = i;
      mark(i);
      savePos(i);
      if (st.mode === 'role' && sp === st.filter) {
        // my turn: wait long enough to say it
        const wait = 1500 + words(spoken).length * 450;
        await sleep(wait);
        if (my !== st.token) return;
        if (st.hideMine) { elAt(i).classList.remove('hidden-text'); await speak(spoken, { speaker: sp }); elAt(i).classList.add('hidden-text'); }
        await sleep(300);
        continue;
      }
      const dur = await speak(spoken, { speaker: sp });
      if (my !== st.token) return;
      if (st.mode === 'listen' && st.gap) await sleep(Math.min(9000, dur * 1.1 + 600));
      else await sleep(250);
    }
    if (my === st.token) stopPlay();
  }

  applyFilter();
  if (st.selected >= 0) setTimeout(() => mark(st.selected), 50);
}

// ---------- line sheet (shadowing tools for one line) ----------
async function openLineSheet(ep, i, savedKeys, onSavedChange, onMove) {
  const rec = new Recorder();
  sheetCleanup = () => { rec.stop(); stopSpeaking(); };
  const [sp, raw] = ep.lines[i];
  const text = clean(raw);
  const key = `${ep.id}:${i}`;
  const tr = await db.get('trans', key);

  const html = `
    <div class="row between small muted"><span><span class="${spClass(sp)}"><b>${esc(sp)}</b></span> · ${esc(ep.id)}</span>
      <span><button class="btn sm" data-act="prev">‹ 이전</button> <button class="btn sm" data-act="next">다음 ›</button></span></div>
    <div class="sheet-line">${fmtLine(raw)}</div>
    <div class="tools">
      <button class="btn" data-act="say"><b>🔊</b>듣기</button>
      <button class="btn" data-act="slow"><b>🐢</b>느리게</button>
      <button class="btn" data-act="rec" id="recBtn"><b>🎙</b>녹음</button>
      <button class="btn" data-act="mine" id="mineBtn" disabled><b>▶</b>내 녹음</button>
      <button class="btn" data-act="check" ${canRecognize ? '' : 'disabled'}><b>🗣</b>발음 체크</button>
      <button class="btn" data-act="save" id="saveBtn"><b>${savedKeys.has(key) ? '★' : '☆'}</b>${savedKeys.has(key) ? '저장됨' : '문장장'}</button>
    </div>
    <div id="checkRes"></div>
    <div class="row" style="margin-top:10px">
      <button class="btn soft grow" data-act="mean" id="meanBtn">💡 뜻 · 표현 풀이</button>
      <a class="btn soft grow" href="#/write/${ep.id}/${i}">✍️ 작문 연습</a>
    </div>
    <div id="meanRes">${tr ? meaningHtml(tr) : ''}</div>`;

  const move = dir => {
    let j = i + dir;
    while (j >= 0 && j < ep.lines.length && !ep.lines[j][0]) j += dir;
    if (j < 0 || j >= ep.lines.length) return;
    rec.stop();
    onMove?.(j);
    openLineSheet(ep, j, savedKeys, onSavedChange, onMove);
  };

  openSheet(html, {
    prev: () => move(-1),
    next: () => move(1),
    say: () => { speak(text, { speaker: sp }); db.logActivity('shadow'); },
    slow: () => speak(text, { speaker: sp, rate: 0.65 }),
    rec: async el => {
      if (rec.active) {
        await rec.stop();
        el.classList.remove('rec'); el.innerHTML = '<b>🎙</b>다시 녹음';
        $('#mineBtn').disabled = false;
        rec.play();
      } else {
        try { stopSpeaking(); await rec.start(); el.classList.add('rec'); el.innerHTML = '<b>⏹</b>멈추기'; }
        catch (e) { toast('마이크를 쓸 수 없어요: ' + e.message); }
      }
    },
    mine: () => rec.play(),
    check: async el => {
      stopSpeaking();
      busy(el, true, '말해 보세요');
      try {
        const heard = await recognizeOnce();
        $('#checkRes').innerHTML = checkHtml(text, heard);
        db.logActivity('shadow');
      } catch (e) { toast(e.message); }
      busy(el, false);
    },
    save: async el => {
      if (savedKeys.has(key)) {
        await db.del('saved', key); savedKeys.delete(key);
        el.innerHTML = '<b>☆</b>문장장'; toast('문장장에서 뺐어요');
      } else {
        const t = await db.get('trans', key);
        await db.put('saved', newCard({ id: key, en: text, speaker: sp, ep: ep.id, idx: i, ko: t?.ko || '', notes: t?.notes || [] }));
        savedKeys.add(key);
        el.innerHTML = '<b>★</b>저장됨'; toast('문장장에 저장했어요');
      }
      onSavedChange?.();
    },
    mean: async el => {
      busy(el, true, '풀이 중…');
      try {
        const t = await translateEpLine(ep, i);
        $('#meanRes').innerHTML = meaningHtml(t);
      } catch (e) { aiErr(e); }
      busy(el, false);
    },
  });
}

function checkHtml(target, heard) {
  if (!heard) return `<div class="result warn small">아무것도 못 들었어요. 마이크 가까이에서 다시 해 보세요.</div>`;
  const { score, marks } = compare(target, heard);
  const cls = score >= 85 ? 'good' : score >= 60 ? 'warn' : 'bad';
  return `<div class="result ${cls}">
    <div class="row between"><b>${score}점</b><span class="small muted">빨간 단어 = 인식 안 됨</span></div>
    <div style="margin:6px 0">${marks.map(m => `<span class="${m.ok ? 'w-ok' : 'w-miss'}">${esc(m.w)}</span>`).join(' ')}</div>
    <div class="small muted">들린 문장: “${esc(heard)}”</div></div>`;
}

function meaningHtml(t) {
  return `<div class="result info"><div style="font-size:17px">${esc(t.ko)}</div>
    ${(t.notes || []).length ? `<div style="margin-top:8px">${t.notes.map(n => `<div class="note-item small"><b>${esc(n.expr)}</b> — ${esc(n.meaning)}</div>`).join('')}</div>` : ''}</div>`;
}

async function translateEpLine(ep, i) {
  const key = `${ep.id}:${i}`;
  const cached = await db.get('trans', key);
  if (cached) return cached;
  const ctx = [];
  for (let k = Math.max(0, i - 6); k <= Math.min(ep.lines.length - 1, i + 2); k++) {
    if (k === i) continue;
    const [s, t] = ep.lines[k];
    ctx.push(s ? `${s}: ${t}` : `[${t}]`);
  }
  const [sp, raw] = ep.lines[i];
  const res = await ai.translateLine({ speaker: sp, text: raw, context: ctx.join('\n') });
  await db.put('trans', res, key);
  const card = await db.get('saved', key);
  if (card && !card.ko) { card.ko = res.ko; card.notes = res.notes; await db.put('saved', card); }
  return res;
}

// ================= SRS =================
function newCard(fields) {
  return { created: Date.now(), due: Date.now(), interval: 0, ease: 2.5, reps: 0, lapses: 0, ko: '', notes: [], ...fields };
}
function startOfDay(addDays = 0) {
  const d = new Date(); d.setHours(4, 0, 0, 0); // a "day" starts at 4am
  if (new Date().getHours() < 4) d.setDate(d.getDate() - 1);
  d.setDate(d.getDate() + addDays);
  return d.getTime();
}
function schedule(card, grade) { // grade: 1 again, 2 hard, 3 good, 4 easy
  const c = { ...card };
  if (grade === 1) {
    c.reps = 0; c.lapses++; c.interval = 0; c.ease = Math.max(1.3, c.ease - 0.2);
    c.due = Date.now() + 10 * 60 * 1000;
    return c;
  }
  c.reps++;
  if (c.reps === 1) c.interval = grade === 4 ? 3 : 1;
  else if (c.reps === 2) c.interval = grade === 2 ? 2 : grade === 4 ? 6 : 3;
  else c.interval = Math.max(c.interval + 1, Math.round(c.interval * c.ease * (grade === 2 ? 0.6 : grade === 4 ? 1.3 : 1)));
  if (grade === 2) c.ease = Math.max(1.3, c.ease - 0.15);
  if (grade === 4) c.ease += 0.15;
  c.due = startOfDay(c.interval);
  return c;
}
function intervalLabel(card, grade) {
  const c = schedule(card, grade);
  return grade === 1 ? '10분' : `${c.interval}일`;
}

// ================= REVIEW tab =================
async function viewReview() {
  setHeader('복습');
  const saved = await db.all('saved');
  const now = Date.now();
  const due = saved.filter(x => x.due <= now);
  const noKo = due.filter(x => !x.ko).length;
  view.innerHTML = `
    <div class="card center">
      <div class="big-num">${due.length}</div><div class="muted small">오늘 복습할 문장 (전체 ${saved.length}개)</div>
      <div class="grid2" style="margin-top:12px">
        <a class="btn primary" href="#/session/speak" ${due.length ? '' : 'disabled'}>🗣 말하기 복습</a>
        <a class="btn primary" href="#/session/write" ${due.length ? '' : 'disabled'}>✍️ 작문 복습</a>
      </div>
      ${noKo ? `<p class="small muted">한국어 뜻이 없는 문장 ${noKo}개는 복습할 때 AI가 채워요.</p>` : ''}
    </div>
    <div class="list">
      <a href="#/saved" class="chev">⭐ 문장장 전체 보기<span class="meta">${saved.length}개</span></a>
      <a href="#/random" class="chev">🎲 랜덤 작문 연습<span class="meta">프렌즈 대사로</span></a>
      <a data-act="addPhrase" href="#" class="chev">➕ 문장 직접 추가</a>
    </div>
    <p class="small muted">· 말하기 복습: 한국어 뜻을 보고 영어로 말하면 음성 인식으로 확인해요.<br>· 작문 복습: 한국어 뜻을 보고 영어로 쓰면 AI가 첨삭해요.<br>· 기억 정도(다시/어려움/좋음/쉬움)에 따라 다음 복습일이 정해져요.</p>`;
  actions.addPhrase = () => addPhraseSheet();
}

function addPhraseSheet() {
  openSheet(`<h2 style="margin:4px 0 10px">문장 직접 추가</h2>
    <label class="field"><span>영어 문장</span><textarea id="apEn" placeholder="외우고 싶은 영어 문장"></textarea></label>
    <label class="field"><span>한국어 뜻 (비워두면 AI가 채워요)</span><input type="text" id="apKo"></label>
    <button class="btn primary block" data-act="apSave">저장</button>`, {
    apSave: async el => {
      const en = $('#apEn').value.trim();
      if (!en) return toast('영어 문장을 넣어 주세요');
      let ko = $('#apKo').value.trim(), notes = [];
      if (!ko) {
        busy(el, true, 'AI 번역 중…');
        try { const r = await ai.translateFree(en); ko = r.ko; notes = r.notes; } catch (e) { aiErr(e); }
        busy(el, false);
      }
      await db.put('saved', newCard({ id: 'c:' + Date.now(), en, ko, notes, speaker: '' }));
      closeSheet(); toast('저장했어요'); route();
    },
  });
}

async function viewSaved() {
  setHeader('문장장', { back: true });
  const saved = (await db.all('saved')).sort((a, b) => b.created - a.created);
  view.innerHTML = `<input type="search" id="q" placeholder="문장장에서 찾기"><div style="height:10px"></div><div id="list"></div>`;
  const render = () => {
    const q = $('#q').value.trim().toLowerCase();
    const items = saved.filter(x => !q || x.en.toLowerCase().includes(q) || (x.ko || '').includes(q));
    $('#list').innerHTML = items.length ? `<div class="list">${items.map(x => `
      <a href="#" data-act="open" data-id="${esc(x.id)}"><div class="grow"><div>${esc(x.en)}</div><div class="small muted">${esc(x.ko || '뜻 없음')}</div></div>
      <span class="meta">${x.due <= Date.now() ? '<span class="badge warn">복습</span>' : `${Math.max(1, Math.round((x.due - Date.now()) / 864e5))}일 후`}</span></a>`).join('')}</div>`
      : '<div class="empty">저장한 문장이 없어요.<br>프렌즈 대본에서 대사를 누르고 ☆ 문장장을 눌러 보세요.</div>';
  };
  $('#q').oninput = render;
  render();
  actions.open = async el => {
    const c = saved.find(x => x.id === el.dataset.id);
    openSheet(`
      <div class="small muted">${c.speaker ? `<span class="${spClass(c.speaker)}"><b>${esc(c.speaker)}</b></span> · ` : ''}${c.ep ? esc(c.ep) : '직접 추가'}</div>
      <div class="sheet-line">${esc(c.en)}</div>
      ${c.ko ? meaningHtml(c) : ''}
      <div class="row" style="margin-top:12px">
        <button class="btn" data-act="say">🔊 듣기</button>
        ${c.ep ? `<a class="btn" href="#/ep/${c.ep}/${c.idx}">📺 대본에서 보기</a>` : ''}
        <button class="btn danger" data-act="remove">🗑 삭제</button>
      </div>
      <p class="small muted">복습 ${c.reps}회 · 틀림 ${c.lapses}회 · 다음 복습 ${new Date(c.due).toLocaleDateString()}</p>`, {
      say: () => speak(c.en, { speaker: c.speaker }),
      remove: async () => { await db.del('saved', c.id); closeSheet(); toast('삭제했어요'); route(); },
    });
  };
}

// ---------- review session ----------
async function viewSession(mode) {
  setHeader(mode === 'speak' ? '말하기 복습' : '작문 복습', { back: true });
  const now = Date.now();
  let queue = (await db.all('saved')).filter(x => x.due <= now).sort((a, b) => a.due - b.due);
  const total = queue.length;
  let done = 0;
  const rec = new Recorder();
  onLeave(() => rec.stop());

  async function next() {
    if (!queue.length) {
      view.innerHTML = `<div class="card center"><div class="big-num">🎉</div><h2>오늘 복습 끝!</h2><p class="muted">${done}개 복습했어요.</p><a class="btn primary" href="#/home">홈으로</a></div>`;
      return;
    }
    const card = queue[0];
    view.innerHTML = `<div class="progress" style="margin-bottom:12px"><i style="width:${Math.round(done / Math.max(1, total) * 100)}%"></i></div>
      <div class="card"><div class="small muted">${card.speaker ? esc(card.speaker) + ' · ' : ''}${done + 1} / ${total}${queue.length > total - done ? ' (다시 보기 포함)' : ''}</div>
      <div class="flash" id="front">${card.ko ? esc(card.ko) : '<span class="spinner"></span> 뜻 불러오는 중…'}</div>
      <div class="center"><button class="btn sm" data-act="hint">💡 힌트</button></div>
      <div id="hint" class="center muted small" style="margin-top:6px"></div></div>
      <div id="answerArea"></div><div id="after"></div>`;

    if (!card.ko) {
      try {
        if (card.ep) {
          const ep = await db.get('episodes', card.ep);
          const t = ep ? await translateEpLine(ep, card.idx) : await ai.translateFree(card.en);
          card.ko = t.ko; card.notes = t.notes;
        } else {
          const t = await ai.translateFree(card.en); card.ko = t.ko; card.notes = t.notes;
        }
        await db.put('saved', card);
        $('#front').textContent = card.ko;
      } catch (e) { $('#front').innerHTML = `<span class="small muted">뜻을 불러오지 못했어요 (${esc(e.message)}). 영어 문장을 보고 연습하세요.</span>`; }
    }

    actions.hint = () => { $('#hint').textContent = card.en.split(/\s+/).map(w => w[0] + '…').join(' '); };

    if (mode === 'speak') {
      $('#answerArea').innerHTML = `<div class="row"><button class="btn primary grow" data-act="speakAns" ${canRecognize ? '' : 'disabled'}>🎙 영어로 말하기</button>
        <button class="btn grow" data-act="reveal">정답 보기</button></div><div id="checkRes"></div>`;
      actions.speakAns = async el => {
        busy(el, true, '말해 보세요');
        try { const heard = await recognizeOnce(); $('#checkRes').innerHTML = checkHtml(card.en, heard); reveal(); }
        catch (e) { toast(e.message); }
        busy(el, false);
      };
    } else {
      $('#answerArea').innerHTML = `<textarea id="ans" placeholder="영어로 써 보세요"></textarea>
        <div class="row" style="margin-top:8px"><button class="btn primary grow" data-act="aiCheck">🤖 AI 첨삭</button><button class="btn grow" data-act="reveal">정답 보기</button></div><div id="checkRes"></div>`;
      actions.aiCheck = async el => {
        const attempt = $('#ans').value.trim();
        if (!attempt) return toast('먼저 영어로 써 주세요');
        busy(el, true, '첨삭 중…');
        try {
          const r = await ai.correctWriting({ ko: card.ko, reference: card.en, attempt });
          $('#checkRes').innerHTML = correctionHtml(r);
          reveal();
        } catch (e) { aiErr(e); }
        busy(el, false);
      };
    }
    actions.reveal = () => reveal();

    function reveal() {
      if ($('#after').innerHTML) return;
      speak(card.en, { speaker: card.speaker });
      $('#after').innerHTML = `<div class="card"><div class="small muted">정답</div><div style="font-size:19px;margin:4px 0">${esc(card.en)}</div>
        ${(card.notes || []).map(n => `<div class="note-item small"><b>${esc(n.expr)}</b> — ${esc(n.meaning)}</div>`).join('')}
        <div class="row" style="margin-top:8px"><button class="btn sm" data-act="again">🔊 다시 듣기</button><button class="btn sm" data-act="slowly">🐢 느리게</button></div></div>
        <div class="small muted center">얼마나 잘 기억했나요?</div>
        <div class="grid2" style="grid-template-columns:repeat(4,1fr);margin-top:6px">
          <button class="btn" data-act="grade" data-g="1">다시<br><span class="small muted">${intervalLabel(card, 1)}</span></button>
          <button class="btn" data-act="grade" data-g="2">어려움<br><span class="small muted">${intervalLabel(card, 2)}</span></button>
          <button class="btn" data-act="grade" data-g="3">좋음<br><span class="small muted">${intervalLabel(card, 3)}</span></button>
          <button class="btn" data-act="grade" data-g="4">쉬움<br><span class="small muted">${intervalLabel(card, 4)}</span></button>
        </div>`;
      $('#after').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    actions.again = () => speak(card.en, { speaker: card.speaker });
    actions.slowly = () => speak(card.en, { speaker: card.speaker, rate: 0.65 });
    actions.grade = async el => {
      const g = Number(el.dataset.g);
      const updated = schedule(card, g);
      await db.put('saved', updated);
      db.logActivity(mode === 'speak' ? 'review' : 'write');
      queue.shift();
      if (g === 1) queue.push(updated); else done++;
      stopSpeaking();
      next();
    };
  }
  next();
}

function correctionHtml(r) {
  const cls = r.verdict === 'perfect' ? 'good' : r.verdict === 'good' ? 'warn' : 'bad';
  const label = r.verdict === 'perfect' ? '완벽해요! 👏' : r.verdict === 'good' ? '좋아요, 조금만 다듬으면 돼요' : '다시 볼 부분이 있어요';
  return `<div class="result ${cls}"><b>${label}</b>
    ${r.verdict !== 'perfect' ? `<div style="margin-top:6px"><span class="small muted">고친 문장</span><br>${esc(r.corrected)}</div>` : ''}
    <div style="margin-top:6px"><span class="small muted">원어민이라면</span><br>${esc(r.natural)}</div>
    ${(r.points || []).length ? `<ul class="small" style="margin:8px 0 0;padding-left:18px">${r.points.map(p => `<li>${esc(p)}</li>`).join('')}</ul>` : ''}</div>`;
}

// ---------- writing practice from a script line ----------
async function viewWriteLine(id, idx) {
  idx = Number(idx);
  setHeader('작문 연습', { back: true });
  const ep = await db.get('episodes', id);
  if (!ep) { view.innerHTML = '<div class="empty">에피소드를 찾을 수 없어요.</div>'; return; }
  await writeExercise(ep, idx, { onNext: null });
}

async function writeExercise(ep, idx, { onNext }) {
  const [sp, raw] = ep.lines[idx];
  const en = clean(raw);
  const prev = [];
  for (let k = idx - 1; k >= 0 && prev.length < 2; k--) if (ep.lines[k][0]) prev.unshift(ep.lines[k]);
  view.innerHTML = `
    <div class="card">
      <div class="small muted">${esc(ep.id)} · 앞 대사</div>
      ${prev.map(([s, t]) => `<div class="small"><span class="${spClass(s)}"><b>${esc(s)}</b></span> ${esc(clean(t))}</div>`).join('')}
    </div>
    <div class="card"><div class="small muted"><span class="${spClass(sp)}"><b>${esc(sp)}</b></span>의 대사를 영어로 써 보세요</div>
      <div class="flash" id="ko"><span class="spinner"></span></div></div>
    <textarea id="ans" placeholder="영어로 써 보세요"></textarea>
    <div class="row" style="margin-top:8px">
      <button class="btn primary grow" data-act="check">🤖 AI 첨삭</button>
      <button class="btn grow" data-act="show">정답 보기</button>
    </div>
    <div id="res"></div><div id="ansBox"></div>
    <div class="row" style="margin-top:10px">
      <button class="btn grow" data-act="save" id="saveBtn">☆ 문장장에 저장</button>
      ${onNext ? '<button class="btn soft grow" data-act="nextQ">다음 문제 ›</button>' : `<a class="btn soft grow" href="#/ep/${ep.id}/${idx}">📺 대본으로</a>`}
    </div>`;
  let tr = null;
  try {
    tr = await translateEpLine(ep, idx);
    $('#ko').textContent = tr.ko;
  } catch (e) {
    $('#ko').innerHTML = `<span class="small">${esc(e.message)}</span>`;
  }
  const key = `${ep.id}:${idx}`;
  if (await db.get('saved', key)) $('#saveBtn').textContent = '★ 저장됨';

  const show = () => {
    $('#ansBox').innerHTML = `<div class="card" style="margin-top:10px"><div class="small muted">원래 대사</div><div style="font-size:18px">${fmtLine(raw)}</div>
      ${tr ? (tr.notes || []).map(n => `<div class="note-item small"><b>${esc(n.expr)}</b> — ${esc(n.meaning)}</div>`).join('') : ''}
      <button class="btn sm" style="margin-top:8px" data-act="say">🔊 듣기</button></div>`;
    speak(en, { speaker: sp });
  };
  actions.say = () => speak(en, { speaker: sp });
  actions.show = show;
  actions.check = async el => {
    const attempt = $('#ans').value.trim();
    if (!attempt) return toast('먼저 영어로 써 주세요');
    if (!tr) return toast('한국어 뜻을 먼저 불러와야 해요');
    busy(el, true, '첨삭 중…');
    try {
      const r = await ai.correctWriting({ ko: tr.ko, reference: en, attempt });
      $('#res').innerHTML = correctionHtml(r);
      db.logActivity('write');
      show();
    } catch (e) { aiErr(e); }
    busy(el, false);
  };
  actions.save = async el => {
    if (await db.get('saved', key)) return toast('이미 저장돼 있어요');
    await db.put('saved', newCard({ id: key, en, speaker: sp, ep: ep.id, idx, ko: tr?.ko || '', notes: tr?.notes || [] }));
    el.textContent = '★ 저장됨';
    toast('문장장에 저장했어요');
  };
  if (onNext) actions.nextQ = onNext;
}

async function viewRandomWrite() {
  setHeader('랜덤 작문', { back: true });
  const eps = await db.allEpisodes();
  if (!eps.length) { view.innerHTML = '<div class="empty">먼저 설정에서 대본을 불러와 주세요.</div>'; return; }
  const pick = () => {
    for (let tries = 0; tries < 500; tries++) {
      const ep = eps[Math.floor(Math.random() * eps.length)];
      const i = Math.floor(Math.random() * ep.lines.length);
      const [sp, t] = ep.lines[i];
      if (!MAIN.includes(sp)) continue;
      const n = words(clean(t)).length;
      if (n >= 5 && n <= 14 && !/[()]/.test(t)) return { ep, i };
    }
    return { ep: eps[0], i: 1 };
  };
  const run = () => { const { ep, i } = pick(); writeExercise(ep, i, { onNext: run }); };
  run();
}

// ================= OPIc =================
async function opicQuestions() {
  const custom = (await db.get('kv', 'opicCustom')) || [];
  const notes = (await db.get('kv', 'opicNotes')) || { topics: [] };
  const noteQs = notes.topics.flatMap(t => t.items.map(it => ({ id: it.id, cat: 'note', topic: t.name, en: '', ko: it.title, note: it.script })));
  return [...QUESTIONS, ...custom, ...noteQs];
}
async function opicProfile() {
  return (await db.get('kv', 'opicProfile')) || '';
}
/** The question text to read out: built-in text, or the one saved/generated for a note. */
function questionText(q, rec) { return q.en || rec?.question || ''; }

async function viewOpic() {
  const s = await db.settings();
  setHeader('OPIc 스크립트');
  const [qs, scripts, notes, profile] = await Promise.all([opicQuestions(), db.all('opic'), db.get('kv', 'opicNotes'), opicProfile()]);
  const byQ = Object.fromEntries(scripts.map(x => [x.qid, x]));
  const doneN = scripts.filter(x => x.script).length;
  actions.profile = () => openSheet(`<h2 style="margin:4px 0 6px">내 배경 정보</h2>
    <p class="small muted">AI가 스크립트를 만들 때 참고해요. 설문 선택, 직업, 사는 곳, 가족, 취미 등을 자유롭게 적어 주세요.</p>
    <textarea id="pf" style="min-height:200px">${esc(profile)}</textarea>
    <button class="btn primary block" style="margin-top:8px" data-act="savePf">저장</button>`, {
    savePf: async () => { await db.put('kv', $('#pf').value.trim(), 'opicProfile'); closeSheet(); toast('저장했어요'); route(); },
  });
  view.innerHTML = `
    <div class="card row between">
      <div><div class="small muted">목표 등급</div>
        <select id="lvl" style="width:auto">${['IM2', 'IM3', 'IH', 'AL'].map(l => `<option ${l === s.opicLevel ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="center"><div class="big-num">${doneN}</div><div class="small muted">스크립트 완성</div></div>
    </div>
    ${notes ? `<div class="list"><a href="#/opic/notes" class="chev">📒 ${esc(notes.title || '내 OPIc 노트')}<span class="meta">${notes.topics.reduce((n, t) => n + t.items.length, 0)}개</span></a>
      <a href="#" data-act="profile" class="chev">🙋 내 배경 정보 (AI 참고용)<span class="meta">${profile ? '입력됨' : '비어 있음'}</span></a></div>`
    : `<div class="card small">📒 내 OPIc 노트가 있으면 <a href="#/settings">설정</a>에서 불러올 수 있어요.</div>`}
    <h3 style="margin:16px 4px 6px;font-size:14px" class="muted">기본 질문</h3>
    ${CATEGORIES.map(c => {
      const list = qs.filter(q => q.cat === c.id);
      if (!list.length) return '';
      return `<h3 style="margin:16px 4px 6px;font-size:14px" class="muted">${esc(c.name)}</h3><div class="list">${list.map(q => {
        const sc = byQ[q.id];
        return `<a href="#/opic/q/${q.id}"><div class="grow"><div class="small">${esc(q.ko)}</div></div>
          <span class="meta">${sc?.script ? '<span class="badge good">✓</span>' : ''}${sc?.practices?.length ? ` 🎤${sc.practices.length}` : ''}</span></a>`;
      }).join('')}</div>`;
    }).join('')}
    <button class="btn block" style="margin-top:14px" data-act="addQ">➕ 내 질문 추가</button>`;
  $('#lvl').onchange = e => db.saveSettings({ opicLevel: e.target.value });
  actions.addQ = () => openSheet(`<h2 style="margin:4px 0 10px">질문 추가</h2>
    <label class="field"><span>분류</span><select id="nqCat">${CATEGORIES.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
    <label class="field"><span>영어 질문</span><textarea id="nqEn" placeholder="Tell me about..."></textarea></label>
    <label class="field"><span>한국어 요약</span><input type="text" id="nqKo"></label>
    <button class="btn primary block" data-act="saveQ">추가</button>`, {
    saveQ: async () => {
      const en = $('#nqEn').value.trim();
      if (!en) return toast('영어 질문을 넣어 주세요');
      const custom = (await db.get('kv', 'opicCustom')) || [];
      custom.push({ id: 'u' + Date.now(), cat: $('#nqCat').value, en, ko: $('#nqKo').value.trim() || en, custom: true });
      await db.put('kv', custom, 'opicCustom');
      closeSheet(); route();
    },
  });
}

async function viewOpicNotes() {
  const notes = await db.get('kv', 'opicNotes');
  setHeader(notes?.title || '내 OPIc 노트', { back: true });
  if (!notes) { view.innerHTML = '<div class="empty">설정에서 OPIc 노트 파일을 불러와 주세요.</div>'; return; }
  const scripts = Object.fromEntries((await db.all('opic')).map(x => [x.qid, x]));
  view.innerHTML = `
    <input type="search" id="q" placeholder="노트에서 찾기 (예: hanok, 재활용)">
    <div style="height:10px"></div><div id="res"></div>`;
  const render = () => {
    const q = $('#q').value.trim().toLowerCase();
    if (!q) {
      $('#res').innerHTML = `<div class="list">${notes.topics.map((t, i) => {
        const practiced = t.items.filter(it => scripts[it.id]?.practices?.length).length;
        return `<a href="#/opic/topic/${i}" class="chev"><span class="grow">${esc(t.name)}</span><span class="meta">${practiced ? `🎤${practiced} · ` : ''}${t.items.length}개</span></a>`;
      }).join('')}</div>`;
      return;
    }
    const hits = notes.topics.flatMap(t => t.items.filter(it => (it.title + ' ' + it.script + ' ' + t.name).toLowerCase().includes(q)).map(it => ({ t, it })));
    $('#res').innerHTML = hits.length ? `<div class="list">${hits.slice(0, 100).map(({ t, it }) => `
      <a href="#/opic/q/${it.id}"><div><div class="small muted">${esc(t.name)}</div>${esc(it.title)}</div></a>`).join('')}</div>` : '<div class="empty">결과가 없어요</div>';
  };
  $('#q').oninput = render;
  render();
}

async function viewOpicTopic(i) {
  const notes = await db.get('kv', 'opicNotes');
  const t = notes?.topics[Number(i)];
  if (!t) { setHeader('노트', { back: true }); view.innerHTML = '<div class="empty">주제를 찾을 수 없어요.</div>'; return; }
  setHeader(t.name, { back: true });
  const scripts = Object.fromEntries((await db.all('opic')).map(x => [x.qid, x]));
  view.innerHTML = `<div class="list">${t.items.map(it => {
    const r = scripts[it.id];
    return `<a href="#/opic/q/${it.id}"><div class="grow"><div>${esc(it.title)}</div>
      <div class="small muted">${esc(it.script.slice(0, 70))}…</div></div>
      <span class="meta">${r?.question ? '❓' : ''}${r?.practices?.length ? ` 🎤${r.practices.length}` : ''}</span></a>`;
  }).join('')}</div>`;
}

async function viewOpicQuestion(qid) {
  setHeader('OPIc 질문', { back: true });
  const q = (await opicQuestions()).find(x => x.id === qid);
  if (!q) { view.innerHTML = '<div class="empty">질문을 찾을 수 없어요.</div>'; return; }
  const s = await db.settings();
  const rec = (await db.get('opic', qid)) || { qid, script: q.note || '', keys: [], tips: [], practices: [] };
  const persist = async () => { rec.updated = Date.now(); await db.put('opic', rec); };
  const profile = await opicProfile();

  const qCard = q.cat === 'note' ? `
    <div class="card">
      <div class="small muted">📒 ${esc(q.topic)}</div>
      <div style="font-size:17px;font-weight:600">${esc(q.ko)}</div>
      <div id="qtext" style="margin-top:8px">${rec.question ? `${esc(rec.question)}${rec.questionKo ? `<div class="small muted">${esc(rec.questionKo)}</div>` : ''}` : '<span class="small muted">실제 시험처럼 들을 질문이 아직 없어요.</span>'}</div>
      <div class="row" style="margin-top:10px">
        <button class="btn sm" data-act="playQ" ${rec.question ? '' : 'disabled'} id="playQBtn">🔊 질문 듣기</button>
        <button class="btn sm soft" data-act="makeQ">🤖 ${rec.question ? '질문 다시 만들기' : '예상 질문 만들기'}</button>
        <button class="btn sm" data-act="resetNote">↺ 노트 원본으로</button>
      </div>
    </div>` : `
    <div class="card">
      <div style="font-size:17px">${esc(q.en)}</div>
      <div class="small muted" style="margin-top:6px">${esc(q.ko)}</div>
      <div class="row" style="margin-top:10px"><button class="btn sm" data-act="playQ">🔊 질문 듣기</button>
      ${q.custom ? '<button class="btn sm danger" data-act="delQ">질문 삭제</button>' : ''}</div>
    </div>`;

  view.innerHTML = `${qCard}
    <div class="card">
      <div class="row between"><h2 style="margin:0">내 스크립트</h2><span class="small muted" id="wc"></span></div>
      <p class="small muted" style="margin:4px 0 8px">영어로 써도 되고, 한국어로 하고 싶은 말을 적어도 돼요. AI가 목표 등급(<b>${esc(s.opicLevel)}</b>)에 맞게 만들어 줘요.</p>
      <textarea id="script" style="min-height:200px">${esc(rec.script)}</textarea>
      <div class="row" style="margin-top:8px">
        <button class="btn primary grow" data-act="aiScript">🤖 AI로 만들기 · 다듬기</button>
        <button class="btn grow" data-act="playScript">🔊 스크립트 듣기</button>
      </div>
      <div id="aiRes"></div>
      <div id="keys">${keysHtml(rec)}</div>
    </div>
    <a class="btn primary block" href="#/opic/practice/${qid}">🎤 실전 연습 (스크립트 없이 말하기)</a>
    ${rec.practices?.length ? `<h3 class="muted" style="font-size:14px;margin:16px 4px 6px">연습 기록</h3><div class="list">${rec.practices.slice().reverse().map(p => `
      <div class="item"><div class="grow"><div class="small">${esc(p.transcript.slice(0, 120))}${p.transcript.length > 120 ? '…' : ''}</div>
      <div class="small muted">${new Date(p.date).toLocaleDateString()} · ${fmtSec(p.secs)}${p.level ? ` · 예상 ${esc(p.level)}` : ''}</div></div></div>`).join('')}</div>` : ''}`;

  const ta = $('#script');
  const wc = () => { $('#wc').textContent = `${words(ta.value).length}단어 · 약 ${fmtSec(words(ta.value).length / 2.2)}`; };
  wc();
  let saveTimer;
  ta.oninput = () => { wc(); clearTimeout(saveTimer); saveTimer = setTimeout(() => { rec.script = ta.value; persist(); }, 600); };
  onLeave(() => { clearTimeout(saveTimer); if (rec.script !== ta.value) { rec.script = ta.value; persist(); } });

  actions.playQ = () => questionText(q, rec) ? speak(questionText(q, rec), { speaker: 'Monica' }) : toast('먼저 예상 질문을 만들어 주세요');
  actions.makeQ = async el => {
    busy(el, true, '만드는 중…');
    try {
      const r = await ai.opicQuestionFor({ title: q.ko, topic: q.topic, script: ta.value.trim() || q.note });
      rec.question = r.question; rec.questionKo = r.ko;
      await persist();
      $('#qtext').innerHTML = `${esc(r.question)}<div class="small muted">${esc(r.ko)}</div>`;
      $('#playQBtn').disabled = false;
    } catch (e) { aiErr(e); }
    busy(el, false);
  };
  actions.resetNote = async () => {
    ta.value = q.note; rec.script = q.note; wc(); await persist();
    toast('노트 원본 스크립트로 되돌렸어요');
  };
  actions.playScript = () => ta.value.trim() ? speak(ta.value, { speaker: s.voiceForMe === 'm' ? 'Joey' : 'Rachel' }) : toast('스크립트가 비어 있어요');
  actions.delQ = async () => {
    const custom = ((await db.get('kv', 'opicCustom')) || []).filter(x => x.id !== qid);
    await db.put('kv', custom, 'opicCustom');
    await db.del('opic', qid);
    go('#/opic');
  };
  actions.aiScript = async el => {
    busy(el, true, '만드는 중…');
    try {
      const r = await ai.opicScript({ question: questionText(q, rec) || q.ko, draft: ta.value.trim(), level: s.opicLevel, profile });
      $('#aiRes').innerHTML = `<div class="result info"><div class="small muted">AI 스크립트 (${esc(s.opicLevel)})</div>
        <pre class="script-text">${esc(r.script)}</pre>
        ${(r.tips || []).length ? `<ul class="small" style="padding-left:18px">${r.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
        <div class="row"><button class="btn primary sm" data-act="useAi">이걸로 바꾸기</button><button class="btn sm" data-act="playAi">🔊 듣기</button></div></div>`;
      actions.useAi = async () => {
        rec.script = r.script; rec.keys = r.key_expressions; rec.tips = r.tips;
        ta.value = r.script; wc(); await persist();
        $('#aiRes').innerHTML = ''; $('#keys').innerHTML = keysHtml(rec);
        toast('스크립트를 바꿨어요');
      };
      actions.playAi = () => speak(r.script, { speaker: 'Rachel' });
    } catch (e) { aiErr(e); }
    busy(el, false);
  };
}

function keysHtml(rec) {
  if (!rec.keys?.length) return '';
  return `<h3>핵심 표현</h3>${rec.keys.map(k => `<div class="note-item small"><b>${esc(k.en)}</b> — ${esc(k.ko)}</div>`).join('')}`;
}

async function viewOpicPractice(qid) {
  setHeader('실전 연습', { back: true });
  const q = (await opicQuestions()).find(x => x.id === qid);
  if (!q) { view.innerHTML = '<div class="empty">질문을 찾을 수 없어요.</div>'; return; }
  const s = await db.settings();
  const rec = (await db.get('opic', qid)) || { qid, script: '', keys: [], tips: [], practices: [] };
  const qt = questionText(q, rec);
  if (!qt) {
    view.innerHTML = `<div class="card center"><p>이 노트에는 아직 들을 질문이 없어요.<br>스크립트 화면에서 <b>🤖 예상 질문 만들기</b>를 먼저 눌러 주세요.</p>
      <a class="btn primary" href="#/opic/q/${qid}">스크립트 화면으로</a></div>`;
    return;
  }
  const audio = new Recorder();
  let recog = null, timer = null, t0 = 0, secs = 0, replays = 0;
  onLeave(() => { clearInterval(timer); recog?.stop(); audio.stop(); });

  view.innerHTML = `
    <div class="card center">
      <p class="small muted" style="margin-top:0">실제 시험처럼 질문을 듣고 바로 대답해 보세요. 질문은 한 번 더 들을 수 있어요.</p>
      <button class="btn primary" data-act="listen" id="listenBtn">🔊 질문 듣기</button>
      <button class="btn" data-act="showQ">질문 글로 보기</button>
      <div id="qtext" class="small" style="margin-top:8px"></div>
    </div>
    <div class="card center">
      <div class="timer" id="timer">0:00</div>
      <div class="small muted">권장 답변 시간 1:00 ~ 2:00</div>
      <button class="btn primary block" style="margin-top:10px" data-act="toggle" id="recBtn">🎙 답변 시작</button>
    </div>
    <div id="live" class="card small muted" hidden></div>
    <div id="post"></div>`;

  actions.listen = async el => {
    if (replays >= 2) return toast('실제 시험에서는 질문을 두 번까지만 들을 수 있어요');
    replays++;
    el.textContent = replays >= 2 ? '🔊 (다시 듣기 끝)' : '🔊 한 번 더 듣기';
    await speak(qt, { speaker: 'Monica', rate: 0.95 });
  };
  actions.showQ = () => { $('#qtext').textContent = qt; };
  actions.toggle = async el => {
    if (!recog) {
      if (!canRecognize) return toast('이 브라우저는 음성 인식을 지원하지 않아요. Chrome을 써 주세요.');
      stopSpeaking();
      $('#live').hidden = false;
      $('#live').textContent = '듣고 있어요…';
      recog = new LongRecognizer(t => { $('#live').textContent = t || '듣고 있어요…'; });
      recog.onError = e => toast(e.message);
      try { recog.start(); } catch (e) { toast(e.message); recog = null; return; }
      try { await audio.start(); } catch (e) { console.warn('recording unavailable', e); }
      t0 = Date.now();
      timer = setInterval(() => { secs = (Date.now() - t0) / 1000; $('#timer').textContent = fmtSec(secs); }, 250);
      el.classList.add('rec'); el.textContent = '⏹ 답변 끝내기';
    } else {
      clearInterval(timer);
      secs = (Date.now() - t0) / 1000;
      el.disabled = true; el.classList.remove('rec'); el.textContent = '처리 중…';
      const transcript = await recog.stop();
      await audio.stop();
      el.hidden = true;
      $('#live').hidden = true;
      showPost(transcript);
    }
  };

  function showPost(transcript) {
    $('#post').innerHTML = `
      <div class="card">
        <div class="row between"><h2 style="margin:0">내 답변</h2><span class="small muted">${fmtSec(secs)} · ${words(transcript).length}단어</span></div>
        <p class="small muted">음성 인식 결과예요. 잘못 들린 부분은 고쳐도 돼요.</p>
        <textarea id="tr" style="min-height:140px">${esc(transcript)}</textarea>
        <div class="row" style="margin-top:8px">
          ${audio.url ? '<button class="btn grow" data-act="playMine">▶ 내 목소리 듣기</button>' : ''}
          <button class="btn primary grow" data-act="feedback">🤖 AI 피드백</button>
        </div>
        <div id="fb"></div>
      </div>
      ${(rec.script || q.note) ? `<div class="card"><h2>내 스크립트와 비교</h2><pre class="script-text small">${esc(rec.script || q.note)}</pre></div>` : ''}
      <div class="row"><button class="btn grow" data-act="retry">↻ 다시 연습</button><a class="btn grow" href="#/opic/q/${qid}">스크립트로</a></div>`;
    const entry = { date: Date.now(), secs: Math.round(secs), transcript };
    rec.practices = [...(rec.practices || []), entry].slice(-10);
    db.put('opic', rec);
    db.logActivity('opic');
    actions.playMine = () => audio.play();
    actions.retry = () => route();
    actions.feedback = async el => {
      const tr = $('#tr').value.trim();
      if (words(tr).length < 5) return toast('답변이 너무 짧아요');
      entry.transcript = tr;
      busy(el, true, '분석 중…');
      try {
        const r = await ai.opicFeedback({ question: qt, transcript: tr, seconds: Math.round(secs), level: s.opicLevel });
        entry.level = r.estimated_level;
        await db.put('opic', rec);
        $('#fb').innerHTML = `<div class="result info">
          <div>예상 등급 <b style="font-size:20px">${esc(r.estimated_level)}</b> <span class="small muted">(목표 ${esc(s.opicLevel)})</span></div>
          <h3>잘한 점</h3><ul class="small" style="padding-left:18px;margin:0">${r.good.map(g => `<li>${esc(g)}</li>`).join('')}</ul>
          ${r.fixes.length ? `<h3>고칠 점</h3>${r.fixes.map(f => `<div class="note-item small"><s class="muted">${esc(f.wrong)}</s> → <b>${esc(f.better)}</b><br>${esc(f.why)}</div>`).join('')}` : ''}
          <h3>더 좋은 답변</h3><pre class="script-text small">${esc(r.improved)}</pre>
          <div class="row" style="margin-top:8px"><button class="btn sm" data-act="playImp">🔊 듣기</button><button class="btn sm" data-act="useImp">내 스크립트로 저장</button></div></div>`;
        actions.playImp = () => speak(r.improved, { speaker: 'Rachel' });
        actions.useImp = async () => { rec.script = r.improved; await db.put('opic', rec); toast('스크립트로 저장했어요'); };
      } catch (e) { aiErr(e); }
      busy(el, false);
    };
  }
}

// ================= SETTINGS =================
async function viewSettings() {
  setHeader('설정');
  const s = await db.settings();
  const nEp = await db.count('episodes');
  const notes = await db.get('kv', 'opicNotes');
  const notesInfo = notes ? `${notes.title || '노트'} ${notes.topics.reduce((n, t) => n + t.items.length, 0)}개` : '';
  const voices = englishVoices();
  const vOpts = sel => `<option value="">자동 선택</option>${voices.map(v => `<option value="${esc(v.voiceURI)}" ${v.voiceURI === sel ? 'selected' : ''}>${esc(v.name)} (${esc(v.lang)})</option>`).join('')}`;
  view.innerHTML = `
    <div class="card">
      <h2>📺 프렌즈 대본</h2>
      <p class="small muted">${nEp ? `${nEp}편이 들어 있어요.` : '아직 없어요.'} PC에서 만든 <b>friends_all.json</b> 파일을 골라 주세요. 대본은 이 휴대폰 안에만 저장돼요.</p>
      <input type="file" id="epFile" accept=".json,application/json" multiple hidden>
      <div class="row"><button class="btn primary grow" data-act="pickEp">대본 파일 불러오기</button>
      ${nEp ? '<button class="btn danger" data-act="clearEp">삭제</button>' : ''}</div>
      <div id="impMsg" class="small muted" style="margin-top:6px"></div>
    </div>

    <div class="card">
      <h2>📒 OPIc 노트</h2>
      <p class="small muted">${notesInfo ? `${esc(notesInfo)}가 들어 있어요.` : '아직 없어요.'} PC에서 만든 <b>opic_ih.json</b> 파일을 골라 주세요. 다시 불러와도 연습 기록과 고친 스크립트는 남아요.</p>
      <input type="file" id="noteFile" accept=".json,application/json" hidden>
      <div class="row"><button class="btn primary grow" data-act="pickNote">노트 파일 불러오기</button>
      ${notesInfo ? '<button class="btn danger" data-act="clearNote">삭제</button>' : ''}</div>
      <div id="noteMsg" class="small muted" style="margin-top:6px"></div>
    </div>

    <div class="card">
      <h2>🤖 Claude API</h2>
      <label class="field"><span>API 키 (이 휴대폰에만 저장돼요)</span><input type="password" id="key" value="${esc(s.apiKey)}" placeholder="sk-ant-..." autocomplete="off"></label>
      <label class="field"><span>모델</span><select id="model">${ai.MODELS.map(m => `<option value="${m.id}" ${m.id === s.model ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></label>
      <div class="row"><button class="btn primary grow" data-act="saveKey">저장</button><button class="btn grow" data-act="testKey">연결 테스트</button></div>
      <p class="small muted">${esc(ai.usageText(s.usage))} <span class="muted">(앱에서 계산한 대략적인 값이에요)</span></p>
    </div>

    <div class="card">
      <h2>🔊 음성</h2>
      <label class="field"><span>기본 말하기 속도: <b id="rateV">${s.rate}</b></span><input type="range" id="rate" min="0.6" max="1.2" step="0.05" value="${s.rate}" style="width:100%"></label>
      <label class="field"><span>여자 인물 목소리</span><select id="voiceF">${vOpts(s.voiceF)}</select></label>
      <label class="field"><span>남자 인물 목소리</span><select id="voiceM">${vOpts(s.voiceM)}</select></label>
      <div class="row"><button class="btn grow" data-act="testF">여자 목소리 듣기</button><button class="btn grow" data-act="testM">남자 목소리 듣기</button></div>
      ${!voices.length ? '<p class="small muted">영어 음성이 안 보이면 휴대폰 설정 → 텍스트 음성 변환에서 Google 영어(미국) 음성을 설치해 주세요.</p>' : ''}
    </div>

    <div class="card">
      <h2>💾 백업</h2>
      <p class="small muted">문장장, 번역, OPIc 스크립트, 학습 기록을 파일로 저장하거나 되살려요. (API 키와 대본은 빠져요)</p>
      <input type="file" id="bkFile" accept=".json,application/json" hidden>
      <div class="row"><button class="btn grow" data-act="export">백업 파일 만들기</button><button class="btn grow" data-act="pickBk">백업 되살리기</button></div>
    </div>
    <p class="small muted center">English Lab · 개인 학습용</p>`;

  actions.pickEp = () => $('#epFile').click();
  $('#epFile').onchange = async e => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const msg = $('#impMsg');
    try {
      let total = 0;
      for (const f of files) {
        msg.textContent = `${f.name} 읽는 중…`;
        const data = JSON.parse(await f.text());
        const seasons = data.seasons || (data.episodes ? [data] : null);
        if (!seasons) throw new Error(`${f.name}: 대본 파일 형식이 아니에요`);
        const recs = [];
        for (const sea of seasons) sea.episodes.forEach((ep, k) => recs.push({ id: ep.id, season: sea.season, order: k, title: ep.title, lines: ep.lines }));
        await db.putMany('episodes', recs);
        total += recs.length;
      }
      db.invalidateEpisodeIndex();
      msg.textContent = `✅ ${total}편을 불러왔어요.`;
      toast('대본을 불러왔어요');
      setTimeout(route, 900);
    } catch (err) { msg.textContent = '❌ ' + err.message; }
  };
  actions.pickNote = () => $('#noteFile').click();
  $('#noteFile').onchange = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    const msg = $('#noteMsg');
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.topics)) throw new Error('OPIc 노트 파일 형식이 아니에요');
      await db.put('kv', data, 'opicNotes');
      if (data.survey && !(await opicProfile())) {
        await db.put('kv', `[OPIc 설문 선택]\n${data.survey}`, 'opicProfile');
      }
      const n = data.topics.reduce((k, t) => k + t.items.length, 0);
      msg.textContent = `✅ 주제 ${data.topics.length}개, 스크립트 ${n}개를 불러왔어요.`;
      toast('OPIc 노트를 불러왔어요');
      setTimeout(route, 900);
    } catch (err) { msg.textContent = '❌ ' + err.message; }
  };
  actions.clearNote = async () => {
    if (!confirm('OPIc 노트를 지울까요? (연습 기록은 남아요)')) return;
    await db.del('kv', 'opicNotes'); route();
  };
  actions.clearEp = async () => {
    if (!confirm('불러온 대본을 모두 지울까요? (문장장과 번역은 남아요)')) return;
    await db.clear('episodes'); db.invalidateEpisodeIndex(); route();
  };
  actions.saveKey = async () => {
    await db.saveSettings({ apiKey: $('#key').value.trim(), model: $('#model').value });
    toast('저장했어요');
  };
  actions.testKey = async el => {
    await db.saveSettings({ apiKey: $('#key').value.trim(), model: $('#model').value });
    busy(el, true, '확인 중…');
    try { const r = await ai.testKey(); toast('✅ 연결됐어요: ' + r.text); } catch (e) { aiErr(e); }
    busy(el, false);
  };
  $('#rate').oninput = e => { $('#rateV').textContent = e.target.value; };
  $('#rate').onchange = e => db.saveSettings({ rate: Number(e.target.value) });
  $('#voiceF').onchange = e => db.saveSettings({ voiceF: e.target.value });
  $('#voiceM').onchange = e => db.saveSettings({ voiceM: e.target.value });
  actions.testF = () => speak("Hi, I'm Rachel. Isn't this just the best day ever?", { speaker: 'Rachel' });
  actions.testM = () => speak("How you doin'? I'm Joey, and I don't share food!", { speaker: 'Joey' });

  actions.export = async () => {
    const { apiKey, ...rest } = await db.settings();
    const data = {
      app: 'english-lab', version: 1, exported: new Date().toISOString(),
      settings: rest,
      saved: await db.all('saved'),
      opic: await db.all('opic'),
      trans: await db.entries('trans'),
      log: await db.entries('log'),
      kv: (await db.entries('kv')).filter(([k]) => k !== 'settings'),
    };
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `english-lab-backup-${db.today()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  actions.pickBk = () => $('#bkFile').click();
  $('#bkFile').onchange = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (d.app !== 'english-lab') throw new Error('English Lab 백업 파일이 아니에요');
      await db.putMany('saved', d.saved || []);
      await db.putMany('opic', d.opic || []);
      await db.putMany('trans', d.trans || []);
      await db.putMany('log', d.log || []);
      await db.putMany('kv', d.kv || []);
      if (d.settings) await db.saveSettings({ ...d.settings, apiKey: (await db.settings()).apiKey });
      toast('백업을 되살렸어요');
      route();
    } catch (err) { toast('❌ ' + err.message, 4000); }
  };
}

// ---------------- boot ----------------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW registration failed', e));
}
if (navigator.storage?.persist) navigator.storage.persist();
route();
