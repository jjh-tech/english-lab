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
/** Scroll el into the part of the screen not covered by a sticky box (video, controls) or the bottom tabs. */
function scrollToVisible(el, cover) {
  if (!el) return;
  const top = Math.max(0, cover ? cover.getBoundingClientRect().bottom : 0);
  const tabs = $('#tabs');
  const bottom = tabs && !tabs.hidden ? tabs.getBoundingClientRect().top : window.innerHeight;
  const r = el.getBoundingClientRect();
  const room = Math.max(0, bottom - top - r.height);
  const want = top + Math.min(room / 3, 80); // a little below the sticky box
  if (r.top >= top && r.bottom <= bottom && Math.abs(r.top - want) < room) return; // already fully visible
  window.scrollBy({ top: r.top - want, behavior: 'smooth' });
}
function fmtSec(s) { return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; }

// action registry: elements with data-act="name" call actions[name](el, event)
let actions = {};
let sheetActions = {};
document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const name = el.dataset.act;
  const inSheet = !!el.closest('#sheet');
  const fn = (inSheet ? sheetActions[name] : actions[name]) || actions[name] || sheetActions[name] || globalActions[name];
  if (fn) { e.preventDefault(); fn(el, e); }
});

// actions that work on every screen
const globalActions = { toggleKo: () => toggleKo() };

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
  if (sheetCleanup) { const f = sheetCleanup; sheetCleanup = null; try { f(); } catch (e) { console.error(e); } }
}
$('#sheetBackdrop').onclick = closeSheet;

// ---------------- router ----------------
const routes = [
  [/^#\/home$/, viewHome, 'home'],
  [/^#\/friends$/, viewSeasons, 'friends'],
  [/^#\/search$/, viewSearch, 'friends'],
  [/^#\/season\/(\d+)$/, viewSeason, 'friends'],
  [/^#\/ep\/([\w-]+)(?:\/(\d+))?$/, viewEpisode, 'friends'],
  [/^#\/yt$/, viewYtList, 'friends'],
  [/^#\/yt\/(\w+)(?:\/(\w+))?$/, viewYtClip, 'friends'],
  [/^#\/side$/, viewSideList, 'friends'],
  [/^#\/side\/(\w+)$/, viewSide, 'friends'],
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
      <a href="#/yt" class="chev">🎬 유튜브 따라 말하기</a>
      <a href="#/side" class="chev">🍿 영화 옆에 두고 보기</a>
      <a href="#/session/speak" class="chev">🗣 말하기 복습<span class="meta">${due}개</span></a>
      <a href="#/random" class="chev">✍️ 랜덤 작문 연습</a>
      <a href="#/opic" class="chev">🎤 OPIc 스크립트<span class="meta">목표 ${esc(s.opicLevel)}</span></a>
    </div>
    <p class="small muted center">문장장 ${saved.length}개</p>`;
}

// ================= FRIENDS: seasons =================
async function viewSeasons() {
  setHeader('프렌즈', { right: `<a class="btn sm" href="#/yt">🎬 유튜브</a> <a class="btn sm" href="#/search">🔍 검색</a>` });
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
  const s0 = await db.settings();
  setHeader(`${ep.id}. ${ep.title.replace(/^The One /i, '… ')}`, { back: true,
    right: `${koBtnHtml(s0.showKo !== false)} <button class="btn sm" data-act="ytSearch" title="유튜브 영상">🎬</button>` });
  const ko = (await db.get('kv', 'ko:' + id)) || [];
  // videos of this episode in story order (where their scene is in the script; unknown ones last)
  const epClips = (await ytClips()).filter(c => c.ep === id).sort((x, y) => (x.start ?? 1e9) - (y.start ?? 1e9));
  const ytLines = new Set(epClips.flatMap(c => c.segs.filter(g => g.idx != null).map(g => g.idx)));
  let vidClip = epClips.find(c => c.id === s0.epClip?.[id]) || epClips[0] || null;
  let vidShow = s0.epVideoShow !== false;
  const savedKeys = new Set((await db.allKeys('saved')).filter(k => String(k).startsWith(id + ':')));
  const speakers = MAIN.filter(m => ep.lines.some(l => l[0] === m));
  const st = { filter: '', selected: lineArg ? Number(lineArg) : -1, playing: false, token: 0, gap: true, hideMine: true, mode: 'listen',
    view: vidClip && !lineArg ? (s0.epView || 'focus') : 'full' };

  view.innerHTML = `
    <div class="player">
      ${vidClip ? `<div class="row between small" style="margin-bottom:6px">
          ${epClips.length > 1 ? `<select id="vidSel" style="width:auto;flex:1;padding:4px 8px">${epClips.map((c, k) => `<option value="${c.id}"${c === vidClip ? ' selected' : ''}>🎬 ${esc(c.title || '영상 ' + (k + 1))}</option>`).join('')}</select>` : `<span class="muted grow" style="overflow:hidden;white-space:nowrap;text-overflow:ellipsis">🎬 ${esc(vidClip.title || '연결한 영상')}</span>`}
          <button class="btn sm" data-act="vidToggle" id="vidTog">${vidShow ? '영상 숨기기 ▲' : '영상 보기 ▼'}</button>
          <a class="btn sm" id="vidGo" href="#/yt/${vidClip.id}">연습 화면</a></div>
        <div class="yt-wrap ep-vid" id="vidWrap"${vidShow ? '' : ' hidden'}><div id="ytp"></div></div>
        <div id="ytErr"></div>
        <div class="seg-tabs" id="viewTabs">
          <button class="btn sm" data-act="epView" data-v="focus">🎯 현재 대사</button>
          <button class="btn sm" data-act="epView" data-v="full">📜 전체 대본</button></div>
        <div class="row small est-speed" id="estSpeed" hidden><span class="muted">이 영상 속도</span>
          <button class="btn sm" data-act="estSpeed" data-d="-0.1">🐢 −</button><b id="estPct"></b><button class="btn sm" data-act="estSpeed" data-d="0.1">+ 🐇</button>
          <button class="btn sm" data-act="estClear" id="estClear" hidden></button></div>`
      : `<button class="btn soft block small" data-act="ytSearch" style="margin-bottom:8px">🎬 이 화 유튜브 영상 연결하기</button>`}
      <div id="ctrlBox">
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
    </div>
    <div id="focus" class="focus"></div>
    ${koDone(ko, ep.lines.length) ? '' : `<div class="card small kobar" id="koBar">${canTranslate
      ? `<div class="row between"><span id="koMsg">${ko.length ? '한글 해석이 일부만 있어요.' : '이 화는 아직 한글 해석이 없어요.'}</span>
         <button class="btn sm primary" data-act="makeKo" id="makeKoBtn">${ko.length ? '이어서 만들기' : '한글 해석 만들기'}</button></div>`
      : '<span class="muted">이 화는 한글 해석이 없어요. PC 크롬에서 해석을 만든 뒤 설정 → 🇰🇷 한글 해석에서 파일로 옮겨 주세요.</span>'}</div>`}
    <div class="script" id="script">${ep.lines.map((l, i) => l[0]
      ? `<div class="ln${savedKeys.has(`${id}:${i}`) ? ' saved' : ''}${ytLines.has(i) ? ' has-yt' : ''}" data-i="${i}" data-act="line"><span class="sp ${spClass(l[0])}">${esc(l[0])}</span><span class="tx">${fmtLine(l[1])}</span><span class="ko">${esc(ko[i] || '')}</span></div>`
      : `<div class="ln note" data-i="${i}">${esc(l[1])}<span class="ko">${esc(ko[i] || '')}</span></div>`).join('')}</div>`;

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
      scrollToVisible(elAt(i), $('.player'));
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
    if (tapAnchor(i)) return;
    st.selected = i;
    if (st.playing) stopPlay();
    mark(i);
    openLineSheet(ep, i, savedKeys, () => { lineEls.forEach((x, k) => x.classList.toggle('saved', savedKeys.has(`${id}:${k}`))); }, j => { st.selected = j; mark(j); });
  };
  actions.play = () => (st.playing ? stopPlay() : startPlay());
  actions.ytSearch = () => { if (st.playing) stopPlay(); ytEpisodeSheet(ep); };

  // ---- the linked YouTube video, right on the script screen ----
  let vp = null, vReady = false, vLeft = false, vSegTimer = null, lastFollow = -1;
  const vidStopSeg = () => { if (vSegTimer) { clearInterval(vSegTimer); vSegTimer = null; } };
  async function mountVid() {
    vReady = false; vidStopSeg();
    try { vp?.destroy(); } catch { /* gone */ }
    vp = null;
    if (!vidClip) return;
    const box = $('#vidWrap'); if (!box) return;
    box.innerHTML = '<div id="ytp"></div>';
    try {
      const YT = await loadYT();
      if (vLeft || !$('#ytp')) return;
      vp = new YT.Player('ytp', {
        videoId: vidClip.v,
        playerVars: YT_VARS,
        events: {
          onReady: () => { vReady = true; },
          onError: e => { const b = $('#ytErr'); if (b) b.innerHTML = `<div class="result bad small" style="margin:6px 0">${esc(ytErrMsg(e.data))}</div>`; },
        },
      });
    } catch (e) { const b = $('#ytErr'); if (b) b.innerHTML = `<div class="result bad small" style="margin:6px 0">${esc(e.message)}</div>`; }
  }
  epVid = {
    segFor: i => vidClip?.segs.find(g => g.idx === i) || null,
    clipId: () => vidClip?.id,
    play(seg, r = 1) {
      if (!vReady) { toast('영상이 아직 준비 중이에요'); return; }
      if (st.playing) stopPlay();
      vidStopSeg();
      vp.setPlaybackRate(r); vp.seekTo(seg.s, true); vp.playVideo();
      const k = vidClip.segs.indexOf(seg);
      if (k >= 0 && k !== focusK) { focusK = k; renderFocus(); }
      const t0 = Date.now();
      vSegTimer = setInterval(() => {
        const t = vp.getCurrentTime();
        if (t >= seg.e || Date.now() - t0 > 30000) { vidStopSeg(); vp.pauseVideo(); lastT = vp.getCurrentTime(); }
      }, 40);
    },
    stop() { vidStopSeg(); if (vReady && vp.getPlayerState() === 1) vp.pauseVideo(); },
  };
  // ---- 🎯 current line view: big, readable line that follows the video ----
  let focusK = -1;
  const segLine = g => {
    if (!g) return null;
    const sc = g.idx != null ? clean(ep.lines[g.idx][1]) : '';
    const main = g.text || sc;
    return { sp: g.sp || (g.idx != null ? ep.lines[g.idx][0] : ''), main, sc: sc && normText(sc) !== normText(main) ? sc : '',
      ko: g.ko || (g.idx != null ? ko[g.idx] || '' : '') };
  };
  // the scene of the script a video shows (clip.start = a line inside it), for videos without timings yet
  const EST_RATE = 2.3; // words (+2 per line for the pause) per second, a natural sitcom pace with laughs
  const lineWeight = i => words(clean(ep.lines[i][1])).length + 2;
  const isBreak = i => !ep.lines[i][0] && /^\W*(scene|cut|closing|opening|commercial|end\b|time lapse|later|flashback|back to)/i.test(ep.lines[i][1]);
  function sceneOf(c) {
    if (!c || c.start == null || !ep.lines[c.start]) return null;
    let a = c.start; while (a > 0 && !isBreak(a) && c.start - a < 40) a--;
    if (c.dur > 0) { // a video can run past its scene: show as many lines as fit in its length
      let b = a, w = 0;
      while (b + 1 < ep.lines.length && w < c.dur * EST_RATE * 1.6 && b - a < 150) { b++; if (ep.lines[b][0]) w += lineWeight(b); }
      return { a, b, at: c.start };
    }
    let b = c.start + 1; while (b < ep.lines.length && !isBreak(b) && b - c.start < 45) b++;
    return { a, b: b - 1, at: c.start };
  }
  function markScene() {
    lineEls.forEach(el => el.classList.remove('scene'));
    const sc = !vidClip?.segs.length && sceneOf(vidClip);
    if (!sc) return null;
    for (let i = sc.a; i <= sc.b; i++) elAt(i)?.classList.add('scene');
    return sc;
  }
  // ---- no timings yet: guess the line being spoken from the video time. Every video talks at its own pace, so
  // the lines the user taps (clip.anchors = [{ i: line, t: seconds }]) and the pace buttons (clip.pace) are kept per video:
  // between two taps the line moves evenly from one to the other, outside them it goes on at the pace the taps show ----
  const est = { sc: null, idx: [], cum: [], total: 0, pts: [], rate: EST_RATE, pivot: null, cur: -1 };
  function estReset() {
    const sc = !vidClip?.segs.length && sceneOf(vidClip);
    Object.assign(est, { sc: sc || null, idx: [], cum: [], total: 0, pivot: null, cur: -1 });
    if (!sc) return;
    for (let i = sc.a; i <= sc.b; i++) {
      if (!ep.lines[i][0]) continue;
      est.idx.push(i); est.cum.push(est.total);
      est.total += lineWeight(i);
    }
    estFit();
  }
  function estFit() {
    est.pts = (vidClip.anchors || []).map(p => ({ t: p.t, w: est.cum[est.idx.indexOf(p.i)] }))
      .filter(p => p.w != null).sort((x, y) => x.t - y.t);
    const f = est.pts[0], l = est.pts[est.pts.length - 1];
    const seen = est.pts.length > 1 && l.t - f.t > 4 ? Math.min(6, Math.max(1, (l.w - f.w) / (l.t - f.t))) : EST_RATE;
    est.rate = seen * (vidClip.pace || 1);
  }
  function estW(t) {
    const p = est.pts, n = p.length;
    if (est.pivot && t >= est.pivot.t) return est.pivot.w + (t - est.pivot.t) * est.rate;
    if (!n) return (t - 1.5) * est.rate;
    if (t <= p[0].t) return p[0].w - (p[0].t - t) * est.rate;
    for (let k = 1; k < n; k++) {
      if (t < p[k].t) return p[k - 1].w + (p[k].w - p[k - 1].w) * (t - p[k - 1].t) / (p[k].t - p[k - 1].t);
    }
    return p[n - 1].w + (t - p[n - 1].t) * est.rate;
  }
  function estAt(t) {
    if (!est.idx.length) return -1;
    const w = estW(t) + 1e-6;
    let k = 0;
    while (k + 1 < est.cum.length && est.cum[k + 1] <= w) k++;
    return est.idx[k];
  }
  function estAnchor(i, t) {
    if (!est.idx.includes(i)) return false;
    // a new tap wins over older ones that say otherwise
    const keep = (vidClip.anchors || []).filter(p => Math.abs(p.t - t) >= 1.5 && (p.t < t ? p.i < i : p.i > i));
    vidClip.anchors = [...keep, { i, t: Math.round(t * 10) / 10 }].sort((x, y) => x.t - y.t);
    if (keep.length) vidClip.pace = 1; // the taps now tell the pace
    est.pivot = null;
    estFit(); estSave(); estUi();
    return true;
  }
  let estSaving = Promise.resolve();
  function estSave() {
    const { id: cid, anchors, pace } = vidClip;
    estSaving = estSaving.then(async () => {
      const list = await ytClips();
      const c = list.find(x => x.id === cid);
      if (!c) return;
      c.anchors = anchors || []; c.pace = pace || 1;
      await db.put('kv', list, 'ytClips');
    }).catch(e => toast('속도를 저장하지 못했어요: ' + e.message, 4000));
  }
  function estUi() {
    const box = $('#estSpeed');
    if (!box) return;
    box.hidden = !est.sc;
    if (!est.sc) return;
    $('#estPct').textContent = Math.round(est.rate / EST_RATE * 100) + '%';
    const n = est.pts.length, b = $('#estClear');
    b.hidden = !n && (vidClip.pace || 1) === 1;
    b.textContent = n ? `📍 ${n}곳 맞춤 · 지우기` : '처음으로';
  }
  function showEst(i) {
    if (i < 0) return;
    if (st.view === 'focus') {
      const list = $('#focus .scene-list');
      if (!list) return;
      list.querySelectorAll('.ln.cur').forEach(x => x.classList.remove('cur'));
      const el = list.querySelector(`.ln[data-i="${i}"]`);
      if (el) { el.classList.add('cur'); list.scrollTo({ top: el.offsetTop - list.offsetTop - list.clientHeight / 3, behavior: 'smooth' }); }
    } else mark(i);
  }
  const vidPlaying = () => vReady && vp?.getPlayerState?.() === 1;
  // tapping a line while the video plays = "this line is being spoken now"
  function tapAnchor(i) {
    if (!est.sc || !vidPlaying() || i < est.sc.a || i > est.sc.b) return false;
    if (!estAnchor(i, vp.getCurrentTime())) return false;
    est.cur = i; showEst(i);
    toast(est.pts.length > 1 ? `📍 ${est.pts.length}곳 맞춤 — 이 영상 속도를 기억했어요` : '📍 맞췄어요. 조금 뒤에 한 번 더 누르면 속도까지 맞아요', 2000);
    return true;
  }
  function renderFocus() {
    const box = $('#focus');
    if (!box || st.view !== 'focus') return;
    const segs = vidClip?.segs || [];
    if (!segs.length) {
      const sc = sceneOf(vidClip);
      if (!sc) {
        box.innerHTML = `<div class="empty small">아직 영상과 맞춘 대사가 없어요.<br><a class="btn sm primary" style="margin-top:10px" href="#/yt/${vidClip.id}">연습 화면 → 📋 스크립트 붙여 넣기</a></div>`;
        return;
      }
      const rows = [], curI = est.cur >= 0 ? est.cur : sc.at;
      for (let i = sc.a; i <= sc.b; i++) {
        const l = ep.lines[i];
        rows.push(l[0]
          ? `<div class="ln${i === curI ? ' cur' : ''}" data-act="sceneLine" data-i="${i}"><span class="sp ${spClass(l[0])}">${esc(l[0])}</span><span class="tx">${fmtLine(l[1])}</span>${ko[i] ? `<span class="ko">${esc(ko[i])}</span>` : ''}</div>`
          : `<div class="ln note">${esc(l[1])}</div>`);
      }
      box.innerHTML = `
        <div class="small muted" style="margin:4px 0 8px">🎬 이 영상의 장면이에요. ▶ 영상을 틀면 대본이 <b>대략</b> 따라 내려가요.<br>
          어긋나면 재생 중에 <b>지금 들리는 대사를 누르세요</b> — 두세 번 누르면 이 영상의 속도를 기억해서 다음에도 그대로 따라가요. (멈춘 상태에서 누르면 듣기·녹음 도구)<br>
          스크립트를 붙여 넣으면 한 줄 한 줄 정확하게 맞출 수 있어요.</div>
        <div class="scene-list">${rows.join('')}</div>
        <div class="row f-btns">
          <button class="btn grow" data-act="epView" data-v="full">📜 전체 대본에서 보기</button>
          <a class="btn primary grow" href="#/yt/${vidClip.id}">📋 스크립트 붙여 넣기</a></div>`;
      const cur = box.querySelector('.ln.cur');
      if (cur) setTimeout(() => cur.scrollIntoView({ block: 'center' }), 50);
      return;
    }
    const k = Math.max(0, focusK);
    const side = (g, cls) => { const L = segLine(g); return L ? `<div class="f-side ${cls}"><b class="${spClass(L.sp)}">${esc(L.sp)}</b> ${esc(L.main)}</div>` : '<div class="f-side"></div>'; };
    const L = segLine(segs[k]);
    box.innerHTML = `
      ${side(segs[k - 1], 'prev')}
      <div class="f-cur${focusK < 0 ? ' waiting' : ''}" data-act="focusTools">
        ${L.sp ? `<div class="f-sp ${spClass(L.sp)}">${esc(L.sp)}</div>` : ''}
        <div class="f-tx">${esc(L.main)}</div>
        ${L.ko ? `<div class="f-ko">${esc(L.ko)}</div>` : ''}
        ${L.sc ? `<div class="f-sc">📜 대본: ${esc(L.sc)}</div>` : ''}
      </div>
      ${side(segs[k + 1], 'next')}
      <div class="row f-btns">
        <button class="btn grow" data-act="fPrev" ${k <= 0 ? 'disabled' : ''}>⏮ 이전</button>
        <button class="btn primary grow" data-act="fAgain">🔁 다시</button>
        <button class="btn grow" data-act="fSlow">🐢 느리게</button>
        <button class="btn grow" data-act="fNext" ${k >= segs.length - 1 ? 'disabled' : ''}>다음 ⏭</button>
      </div>
      <div class="small muted center">${k + 1} / ${segs.length} · 대사를 누르면 녹음·문장장 도구가 나와요</div>`;
  }
  function applyView() {
    const focus = st.view === 'focus' && !!vidClip;
    view.classList.toggle('focus-mode', focus);
    $$('#viewTabs [data-act=epView]').forEach(b => b.classList.toggle('primary', b.dataset.v === (focus ? 'focus' : 'full')));
    const sc = markScene();
    estUi();
    if (focus) renderFocus();
    else if (lastFollow >= 0) setTimeout(() => mark(lastFollow), 50);
    else if (sc && est.cur >= 0) setTimeout(() => mark(est.cur), 50);
    else if (sc && st.selected < 0) setTimeout(() => scrollToVisible(elAt(sc.a), $('.player')), 50);
  }
  actions.estSpeed = el => {
    if (!est.sc) return;
    // keep the line we are on, go on from here at the new pace
    const t = vReady ? vp.getCurrentTime() : 0, w = estW(t);
    const learned = est.rate / (vidClip.pace || 1);
    const pct = Math.min(2.5, Math.max(0.4, Math.round((est.rate / EST_RATE + Number(el.dataset.d)) * 10) / 10));
    vidClip.pace = pct * EST_RATE / learned;
    estFit();
    const last = est.pts[est.pts.length - 1];
    est.pivot = t > 1.5 && (!last || t > last.t) ? { t, w } : null;
    estSave(); estUi();
  };
  actions.estClear = () => {
    if (!est.sc || (vidClip.anchors?.length && !confirm('이 영상에 맞춰 둔 속도와 위치를 지울까요?'))) return;
    vidClip.anchors = []; vidClip.pace = 1; est.pivot = null;
    estFit(); estSave(); estUi();
  };
  actions.sceneLine = el => {
    const i = Number(el.dataset.i);
    if (tapAnchor(i)) return;
    epVid?.stop();
    openLineSheet(ep, i, savedKeys, () => { lineEls.forEach((x, k) => x.classList.toggle('saved', savedKeys.has(`${id}:${k}`))); }, j => { st.selected = j; mark(j); });
  };
  onLeave(() => view.classList.remove('focus-mode'));
  actions.epView = el => {
    st.view = el.dataset.v;
    if (st.view === 'focus' && st.playing) stopPlay();
    db.saveSettings({ epView: st.view });
    applyView();
  };
  const focusSeg = () => vidClip?.segs[Math.max(0, focusK)];
  actions.fAgain = () => { const g = focusSeg(); if (g) epVid.play(g); };
  actions.fSlow = () => { const g = focusSeg(); if (g) epVid.play(g, 0.5); };
  actions.fPrev = () => { const g = vidClip?.segs[Math.max(0, focusK) - 1]; if (g) { focusK--; renderFocus(); epVid.play(g); } };
  actions.fNext = () => { const g = vidClip?.segs[Math.max(0, focusK) + 1]; if (g) { focusK = Math.max(0, focusK) + 1; renderFocus(); epVid.play(g); } };
  actions.focusTools = () => {
    const g = focusSeg();
    if (!g) return;
    if (g.idx == null) { go(`#/yt/${vidClip.id}/${g.id}`); return; }
    epVid.stop();
    openLineSheet(ep, g.idx, savedKeys, () => { lineEls.forEach((x, k) => x.classList.toggle('saved', savedKeys.has(`${id}:${k}`))); }, j => { st.selected = j; mark(j); });
  };

  // while the video plays, follow it (big current line, or highlight in the full script)
  let lastT = -1;
  const follow = setInterval(() => {
    if (!vReady || !vidClip || vSegTimer || $('#sheet') && !$('#sheet').hidden) return; // one line playing: stay on it
    const t = vp.getCurrentTime();
    if (Math.abs(t - lastT) < 0.05) return; // paused and not moved
    lastT = t;
    if (!vidClip.segs.length) { // no timings: estimate
      if (!est.sc || !vidPlaying()) return;
      const i = estAt(t);
      if (i !== est.cur) { est.cur = i; showEst(i); }
      return;
    }
    let k = -1;
    vidClip.segs.forEach((x, j) => { if (x.s <= t + 0.05) k = j; });
    if (k === focusK) return;
    focusK = k;
    const g = vidClip.segs[k];
    if (st.view === 'focus') renderFocus();
    else if (g && g.idx != null && g.idx !== lastFollow) { lastFollow = g.idx; mark(g.idx); }
    if (g?.idx != null) lastFollow = g.idx;
  }, 250);
  onLeave(() => { vLeft = true; clearInterval(follow); vidStopSeg(); epVid = null; try { vp?.destroy(); } catch { /* gone */ } });
  actions.vidToggle = async () => {
    vidShow = !vidShow;
    $('#vidWrap').hidden = !vidShow;
    $('#vidTog').textContent = vidShow ? '영상 숨기기 ▲' : '영상 보기 ▼';
    if (!vidShow) epVid?.stop();
    db.saveSettings({ epVideoShow: vidShow });
  };
  if ($('#vidSel')) $('#vidSel').onchange = async e => {
    vidClip = epClips.find(c => c.id === e.target.value);
    $('#vidGo').href = '#/yt/' + vidClip.id;
    db.saveSettings({ epClip: { ...(s0.epClip || {}), [id]: vidClip.id } });
    lastFollow = -1; focusK = -1; lastT = -1; st.selected = -1;
    estReset();
    applyView();
    mountVid();
  };
  mountVid();
  let koStop = false;
  onLeave(() => { koStop = true; });
  actions.makeKo = async el => {
    el.disabled = true;
    const total = ep.lines.length;
    try {
      await translateEpisode(ep, (i, t) => {
        const span = elAt(i)?.querySelector('.ko');
        if (span) span.textContent = t;
        if (i % 5 === 0) { const m = $('#koMsg'); if (m) m.textContent = `번역 중… ${Math.round(i / total * 100)}%`; }
      }, () => koStop);
      if (!koStop) { $('#koBar')?.remove(); toast('한글 해석을 만들었어요'); }
    } catch (e) { toast('번역 기능을 쓸 수 없어요: ' + e.message, 4000); el.disabled = false; }
  };

  function stopPlay() {
    st.playing = false;
    st.token++;
    stopSpeaking();
    $('#playBtn').textContent = '▶ 연속 재생';
  }
  async function startPlay() {
    if (st.mode === 'role' && !st.filter) { toast('역할극은 위에서 내가 맡을 인물을 먼저 골라 주세요.'); return; }
    epVid?.stop();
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
  estReset();
  applyView();
  if (st.selected >= 0) setTimeout(() => mark(st.selected), 50);
}

// ---------- line sheet (shadowing tools for one line) ----------
async function openLineSheet(ep, i, savedKeys, onSavedChange, onMove) {
  const rec = new Recorder();
  sheetCleanup = () => { rec.stop(); stopSpeaking(); epVid?.stop(); };
  const [sp, raw] = ep.lines[i];
  const text = clean(raw);
  const key = `${ep.id}:${i}`;
  const tr = await db.get('trans', key);
  const mko = ((await db.get('kv', 'ko:' + ep.id)) || [])[i] || '';
  const vSeg = epVid?.segFor(i) || null;
  let ytHit = null;
  for (const c of await ytClips()) {
    const g = c.ep === ep.id && c.segs.find(x => x.idx === i);
    if (g) { ytHit = { c, g }; break; }
  }

  const html = `
    <div class="row between small muted"><span><span class="${spClass(sp)}"><b>${esc(sp)}</b></span> · ${esc(ep.id)}</span>
      <span><button class="btn sm" data-act="prev">‹ 이전</button> <button class="btn sm" data-act="next">다음 ›</button></span></div>
    <div class="sheet-line">${fmtLine(raw)}</div>
    ${mko ? `<div class="ko" style="margin:-6px 0 12px">${esc(mko)}</div>` : ''}
    <div class="tools">
      <button class="btn" data-act="say"><b>🔊</b>듣기</button>
      <button class="btn" data-act="slow"><b>🐢</b>느리게</button>
      <button class="btn" data-act="rec" id="recBtn"><b>🎙</b>녹음</button>
      <button class="btn" data-act="mine" id="mineBtn" disabled><b>▶</b>내 녹음</button>
      <button class="btn" data-act="check" ${canRecognize ? '' : 'disabled'}><b>🗣</b>발음 체크</button>
      <button class="btn" data-act="save" id="saveBtn"><b>${savedKeys.has(key) ? '★' : '☆'}</b>${savedKeys.has(key) ? '저장됨' : '문장장'}</button>
    </div>
    <div id="checkRes"></div>
    ${vSeg && vSeg.text && normText(vSeg.text) !== normText(text) ? `<div class="small" style="margin:8px 0 0">🎬 영상 속 대사: <b>${esc(vSeg.text)}</b></div>` : ''}
    ${vSeg ? `<div class="row" style="margin-top:10px"><button class="btn primary grow" data-act="vPlay">🎬 영상으로 듣기</button><button class="btn grow" data-act="vSlow">🎬🐢 느리게</button></div>` : ''}
    ${ytHit ? `<a class="btn ${vSeg ? 'soft' : 'primary'} block" style="margin-top:8px" href="#/yt/${ytHit.c.id}/${ytHit.g.id}">🎙 영상 목소리로 따라하기·녹음</a>` : ''}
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
    say: () => { epVid?.stop(); speak(text, { speaker: sp }); db.logActivity('shadow'); },
    vPlay: () => { stopSpeaking(); epVid?.play(vSeg); db.logActivity('shadow'); },
    vSlow: () => { stopSpeaking(); epVid?.play(vSeg, 0.5); },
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
        await db.put('saved', newCard({ id: key, en: text, speaker: sp, ep: ep.id, idx: i, ko: t?.ko || mko, notes: t?.notes || [] }));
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
        ${c.yt ? `<a class="btn" href="#/yt/${c.yt.clip}/${c.yt.seg}">🎬 영상으로 듣기</a>` : ''}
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
      <h2>🇰🇷 한글 해석</h2>
      <p class="small muted">해석이 다 된 편: <b id="koCount">…</b> / ${nEp}편<br>
      ${canTranslate ? '크롬에 들어 있는 무료 번역 기능으로 이 기기 안에서 만들어요. 기계 번역이라 말장난·속어는 어색할 수 있어요.'
        : '이 브라우저에는 번역 기능이 없어요. PC 크롬에서 만든 해석 파일(friends_ko.json)을 불러와 주세요.'}</p>
      <label class="field"><span><input type="checkbox" id="showKo" ${s.showKo !== false ? 'checked' : ''}> 대본에 한글 해석 보이기 (화면 위 '한글' 버튼으로도 켜고 꺼요)</span></label>
      ${canTranslate && nEp ? `<div class="row"><button class="btn primary grow" data-act="koAll" id="koAllBtn">전체 해석 만들기</button></div>
      <p class="small muted" id="koAllMsg">228편 전체는 PC에서 1시간 남짓 걸려요. 이 화면을 연 채로 두세요. 멈췄다가 다시 누르면 이어서 해요.</p>` : ''}
      <input type="file" id="koFile" accept=".json,application/json" hidden>
      <div class="row"><button class="btn grow" data-act="koExport">해석 파일 내보내기</button><button class="btn grow" data-act="koImport">해석 파일 불러오기</button></div>
    </div>

    <div class="card">
      <h2>🎬 영상 연결 주고받기</h2>
      <p class="small muted">유튜브 영상 목록, 연결된 에피소드, 대사 타이밍만 파일로 옮겨요. 문장장·학습 기록·OPIc 같은 개인 기록은 들어가지 않아요.<br>
      불러올 때 이 폰에 이미 있는 영상은 그대로 두고 새 영상만 더해요. (타이밍이 비어 있는 영상만 채워 넣어요)</p>
      <input type="file" id="ytFile" accept=".json,application/json" hidden>
      <div class="row"><button class="btn grow" data-act="ytExport">영상 연결 내보내기</button><button class="btn grow" data-act="ytImport">영상 연결 불러오기</button></div>
      <div class="row" style="margin-top:8px"><button class="btn sm grow" data-act="ytClear">🗑 이 폰의 영상 모두 지우기</button></div>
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
      <label class="field" style="margin-top:10px"><span><input type="checkbox" id="voiceVariety" ${s.voiceVariety !== false ? 'checked' : ''}> 인물마다 목소리 높낮이·빠르기 다르게</span></label>
      <label class="field"><span><input type="checkbox" id="accentMix" ${s.accentMix ? 'checked' : ''}> 억양도 섞기 (챈들러 영국식, 피비 호주식 등)</span></label>
      <div class="row"><button class="btn grow" data-act="testSix">👥 6명 목소리 차례로 듣기</button></div>
      <p class="small muted">안드로이드 크롬은 영어 목소리를 언어별로 하나씩만 줘서, 목소리 자체 대신 높낮이와 빠르기로 인물을 구분해요.</p>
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
  // ---- Korean translation ----
  (async () => {
    let n = 0;
    for (const e of await db.episodeIndex()) if (koDone(await db.get('kv', 'ko:' + e.id), e.n)) n++;
    const el = $('#koCount'); if (el) el.textContent = n;
  })();
  $('#showKo').onchange = e => setShowKo(e.target.checked);
  let koRun = null;
  onLeave(() => { if (koRun) koRun.stop = true; });
  actions.koAll = async el => {
    if (koRun) { koRun.stop = true; return; }
    const run = koRun = { stop: false };
    el.textContent = '⏹ 멈추기';
    const msg = $('#koAllMsg');
    try {
      const idx = await db.episodeIndex();
      const total = idx.reduce((n, e) => n + e.n, 0);
      let doneLines = 0, newLines = 0, finished = 0;
      const t0 = performance.now();
      for (const e of idx) {
        if (run.stop) break;
        const have = await db.get('kv', 'ko:' + e.id);
        if (koDone(have, e.n)) { doneLines += e.n; finished++; continue; }
        doneLines += (have || []).filter(x => x != null).length;
        const ep = await db.get('episodes', e.id);
        await translateEpisode(ep, () => {
          newLines++; doneLines++;
          if (newLines % 10 === 0) {
            const left = (total - doneLines) * ((performance.now() - t0) / newLines) / 60000;
            msg.textContent = `${e.id}편 번역 중… 전체 ${Math.floor(doneLines / total * 100)}% · 약 ${Math.ceil(left)}분 남음`;
          }
        }, () => run.stop);
        if (!run.stop) { finished++; const c = $('#koCount'); if (c) c.textContent = finished; }
      }
      msg.textContent = run.stop ? '멈췄어요. 다시 누르면 이어서 해요.' : '✅ 전체 해석을 만들었어요. 휴대폰에서 쓰려면 "해석 파일 내보내기"를 눌러 주세요.';
    } catch (e) { msg.textContent = '❌ 번역 기능을 쓸 수 없어요: ' + e.message; }
    koRun = null;
    el.textContent = '전체 해석 만들기';
  };
  actions.koExport = async () => {
    const eps = {};
    for (const [k, v] of await db.entries('kv')) if (String(k).startsWith('ko:')) eps[k.slice(3)] = v;
    if (!Object.keys(eps).length) { toast('아직 만든 해석이 없어요'); return; }
    const blob = new Blob([JSON.stringify({ app: 'english-lab-ko', version: 1, eps })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'friends_ko.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(`${Object.keys(eps).length}편 해석을 friends_ko.json으로 저장했어요`);
  };
  actions.koImport = () => $('#koFile').click();
  $('#koFile').onchange = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (d.app !== 'english-lab-ko' || !d.eps) throw new Error('한글 해석 파일(friends_ko.json)이 아니에요');
      await db.putMany('kv', Object.entries(d.eps).map(([id, arr]) => ['ko:' + id, arr]));
      toast(`${Object.keys(d.eps).length}편 해석을 불러왔어요`);
      route();
    } catch (err) { toast('❌ ' + err.message, 4000); }
  };
  actions.ytExport = async () => {
    const clips = (await ytClips()).map(({ id, v, title, ep, segs, created, start, dur, anchors, pace }) => ({ id, v, title, ep, segs, created, start, dur, anchors, pace }));
    if (!clips.length) { toast('아직 추가한 영상이 없어요'); return; }
    const blob = new Blob([JSON.stringify({ app: 'english-lab-yt', version: 1, clips })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `english-lab-videos-${db.today()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    const timed = clips.filter(c => c.segs?.length).length;
    toast(`영상 ${clips.length}개 (타이밍 있는 영상 ${timed}개)를 저장했어요`);
  };
  actions.ytImport = () => $('#ytFile').click();
  $('#ytFile').onchange = async e => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (d.app !== 'english-lab-yt' || !Array.isArray(d.clips)) throw new Error('영상 연결 파일이 아니에요');
      const list = await ytClips();
      let added = 0, filled = 0, kept = 0;
      for (const c of d.clips) {
        if (!c || !c.v) continue;
        const mine = list.find(x => x.v === c.v);
        if (!mine) {
          const n = { id: list.some(x => x.id === c.id) ? uid() : (c.id || uid()), v: c.v, title: c.title || '',
            ep: c.ep || '', segs: Array.isArray(c.segs) ? c.segs : [], created: c.created || Date.now() };
          if (Number.isInteger(c.start)) n.start = c.start;
          if (c.dur > 0) n.dur = c.dur;
          if (Array.isArray(c.anchors)) n.anchors = c.anchors;
          if (c.pace > 0) n.pace = c.pace;
          list.push(n);
          added++;
        } else {
          let changed = false;
          if (!mine.ep && c.ep) { mine.ep = c.ep; changed = true; }
          if (mine.start == null && Number.isInteger(c.start) && mine.ep === c.ep) { mine.start = c.start; changed = true; }
          if (!mine.segs?.length && c.segs?.length) { mine.segs = c.segs; changed = true; }
          if (!mine.anchors?.length && c.anchors?.length && mine.ep === c.ep) { mine.anchors = c.anchors; mine.pace = c.pace || 1; changed = true; }
          if (!mine.title && c.title) mine.title = c.title;
          if (!mine.dur && c.dur > 0) mine.dur = c.dur;
          if (changed) filled++; else kept++;
        }
      }
      await db.put('kv', list, 'ytClips');
      toast(`새 영상 ${added}개 추가${filled ? `, 기존 영상 ${filled}개 정보 채움` : ''}${kept ? `, 이미 있던 ${kept}개는 그대로` : ''}`, 4000);
    } catch (err) { toast('❌ ' + err.message, 4000); }
  };
  actions.ytClear = async () => {
    const list = await ytClips();
    if (!list.length) { toast('지울 영상이 없어요'); return; }
    const timed = list.filter(c => c.segs?.length).length;
    if (!confirm(`이 폰의 영상 ${list.length}개를 모두 지울까요?${timed ? `\n영상과 맞춘 타이밍(${timed}개 영상)도 함께 지워져요.` : ''}\n문장장·학습 기록은 그대로 남아요.`)) return;
    await db.del('kv', 'ytClips');
    toast('영상을 모두 지웠어요');
  };
  $('#voiceVariety').onchange = e => db.saveSettings({ voiceVariety: e.target.checked });
  $('#accentMix').onchange = e => db.saveSettings({ accentMix: e.target.checked });
  actions.testSix = async () => {
    const lines = [['Rachel', "I'm Rachel."], ['Monica', "I'm Monica."], ['Phoebe', "I'm Phoebe."],
      ['Ross', "I'm Ross."], ['Joey', "I'm Joey."], ['Chandler', "Could I BE any more Chandler?"]];
    for (const [sp, t] of lines) { const d = await speak(t, { speaker: sp }); if (d < 50) break; }
  };

  actions.export = async () => {
    const { apiKey, ...rest } = await db.settings();
    const data = {
      app: 'english-lab', version: 1, exported: new Date().toISOString(),
      settings: rest,
      saved: await db.all('saved'),
      opic: await db.all('opic'),
      trans: await db.entries('trans'),
      log: await db.entries('log'),
      kv: (await db.entries('kv')).filter(([k]) => k !== 'settings' && !String(k).startsWith('ko:')),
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

// ================= KOREAN TRANSLATION (Chrome built-in Translator, on-device) =================
const canTranslate = 'Translator' in self;
let translatorP = null;
/** The first call must come from a tap: Chrome may need to download the language model. */
function getTranslator() {
  if (!canTranslate) return Promise.reject(new Error('이 브라우저에는 번역 기능이 없어요'));
  if (!translatorP) {
    translatorP = Translator.create({ sourceLanguage: 'en', targetLanguage: 'ko' })
      .catch(e => { translatorP = null; throw e; });
  }
  return translatorP;
}
async function translateText(t) {
  if (!String(t).trim()) return '';
  const tr = await getTranslator();
  try { return await tr.translate(t); } catch (e) { console.warn('translate failed', t, e); return ''; }
}
function koDone(ko, n) {
  if (!ko || ko.length < n) return false;
  for (let i = 0; i < n; i++) if (ko[i] == null) return false;
  return true;
}
/** Translate every line of an episode that has no translation yet. Saves as it goes, so it can resume. */
async function translateEpisode(ep, onLine, isCancelled) {
  await getTranslator();
  const key = 'ko:' + ep.id;
  const ko = (await db.get('kv', key)) || [];
  let since = 0;
  for (let i = 0; i < ep.lines.length; i++) {
    if (isCancelled?.()) break;
    if (ko[i] != null) continue;
    ko[i] = await translateText(ep.lines[i][1]);
    onLine?.(i, ko[i]);
    if (++since >= 40) { since = 0; await db.put('kv', ko, key); }
  }
  await db.put('kv', ko, key);
  return ko;
}
function koBtnHtml(on) { return `<button class="btn sm" data-act="toggleKo">${on ? '한글 ON' : '한글 OFF'}</button>`; }
async function setShowKo(on) {
  await db.saveSettings({ showKo: on });
  document.body.classList.toggle('hide-ko', !on);
  $$('[data-act=toggleKo]').forEach(b => { b.textContent = on ? '한글 ON' : '한글 OFF'; });
  const cb = $('#showKo'); if (cb) cb.checked = on;
}
async function toggleKo() { await setShowKo((await db.settings()).showKo === false); }

// ================= YOUTUBE SHADOWING (played in YouTube's own embedded player, nothing downloaded) =================
let ytApiP = null;
let epVid = null; // controller for the video on the script screen (set while it is open)
const YT_VARS = { playsinline: 1, rel: 0, modestbranding: 1, cc_load_policy: 1, cc_lang_pref: 'en', hl: 'en' };
function loadYT() {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!ytApiP) {
    ytApiP = new Promise((resolve, reject) => {
      window.onYouTubeIframeAPIReady = () => resolve(window.YT);
      const sc = document.createElement('script');
      sc.src = 'https://www.youtube.com/iframe_api';
      sc.onerror = () => { ytApiP = null; sc.remove(); reject(new Error('유튜브를 불러오지 못했어요. 인터넷 연결을 확인해 주세요.')); };
      document.head.appendChild(sc);
    });
  }
  return ytApiP;
}
function parseYtId(url) {
  const t = String(url || '').trim();
  if (/^[\w-]{11}$/.test(t)) return t;
  const m = t.match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/);
  return m ? m[1] : null;
}
function ytErrMsg(code) {
  if (code === 101 || code === 150) return '이 영상은 올린 사람이 다른 앱에서 재생하지 못하게 막아 두었어요. 다른 영상을 골라 주세요.';
  if (code === 100) return '영상을 찾을 수 없어요. 삭제됐거나 비공개일 수 있어요.';
  if (code === 2) return '유튜브 링크가 올바르지 않아요.';
  return '영상을 재생할 수 없어요 (오류 ' + code + ').';
}
async function ytClips() { return (await db.get('kv', 'ytClips')) || []; }
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
function fmtT(t) { const m = Math.floor(t / 60); return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`; }

async function addYtClip(url, epId = '') {
  const v = parseYtId(url);
  if (!v) { toast('유튜브 링크가 아니에요'); return null; }
  const list = await ytClips();
  let c = list.find(x => x.v === v);
  if (!c) { c = { id: uid(), v, title: '', ep: epId, segs: [], created: Date.now() }; list.unshift(c); }
  else if (epId && !c.ep) c.ep = epId;
  await db.put('kv', list, 'ytClips');
  return c;
}
const normText = t => String(t).toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

// ---- YouTube "Show transcript" text (or .srt / .vtt) -> timed lines ----
const TS_RE = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/;
function tsSec(m) { return (+(m[1] || 0)) * 3600 + (+m[2]) * 60 + (+m[3]) + (m[4] ? +('0.' + m[4].padStart(3, '0')) : 0); }
/** Returns [{s, e|null, text}] sorted by time. e is known only for .srt/.vtt. */
function parseTranscript(raw) {
  const out = [];
  let curItem = null;
  const tidy = t => t.replace(/<[^>]+>/g, ' ').replace(/\[[^\]]*\]|\([^)]*\)|♪+|^>>\s*|^-\s+/g, ' ').replace(/\s+/g, ' ').trim();
  for (let line of String(raw).replace(/\r/g, '').split('\n')) {
    line = line.trim();
    if (!line || /^WEBVTT|^NOTE\b|^\d+$/.test(line)) continue;
    // accessibility labels the transcript panel copies along: "3 seconds", "1 minute, 2 seconds", "1분 2초"
    if (/^(\d+\s*(hours?|minutes?|seconds?)[,\s]*)+$/i.test(line) || /^(\d+\s*(시간|분|초)\s*)+$/.test(line)) continue;
    const arrow = line.match(/^(\S+)\s*-->\s*(\S+)/);
    if (arrow) {
      const a = arrow[1].match(TS_RE), b = arrow[2].match(TS_RE);
      if (a && b) { curItem = { s: tsSec(a), e: tsSec(b), text: '' }; out.push(curItem); continue; }
    }
    const m = line.match(TS_RE);
    if (m && (line.length === m[0].length || /^\s/.test(line.slice(m[0].length)))) {
      curItem = { s: tsSec(m), e: null, text: '' };
      out.push(curItem);
      line = line.slice(m[0].length);
    }
    if (!curItem) continue; // text before the first time stamp (panel title, search box…)
    const t = tidy(line);
    if (t) curItem.text = curItem.text ? curItem.text + ' ' + t : t;
  }
  return out.filter(x => x.text).sort((a, b) => a.s - b.s);
}
/** Which episode is this transcript from? Counts caption pieces found word for word in each episode. */
async function guessEpisode(items) {
  const probes = items.map(x => normText(x.text)).filter(t => t.split(' ').length >= 4).slice(0, 40);
  if (probes.length < 2) return null;
  let best = null;
  for (const e of await db.allEpisodes()) {
    const full = ' ' + e.lines.filter(l => l[0]).map(l => normText(clean(l[1]))).join(' ') + ' ';
    const hits = probes.filter(p => full.includes(' ' + p + ' ')).length;
    if (!best || hits > best.hits) best = { ep: e, hits };
  }
  return best && best.hits >= 2 && best.hits >= probes.length * 0.15 ? best.ep : null;
}
/**
 * Caption pieces -> segments. Pieces that belong to the same script line are joined,
 * the line's speaker is attached, and the video's own wording is kept as the text.
 */
function alignTranscript(items, ep, offset = 0) {
  const toks = t => normText(t).split(' ').filter(Boolean);
  const lines = ep ? ep.lines.map((l, i) => (l[0] && clean(l[1]) ? { i, sp: l[0], set: new Set(toks(clean(l[1]))) } : null)).filter(Boolean) : [];
  const score = (ct, L) => {
    if (!ct.length) return 0;
    const common = ct.filter(w => L.set.has(w)).length;
    if (ct.length === 1) return common && L.set.size <= 2 ? 0.8 : 0;
    return common >= 2 ? common / ct.length : 0;
  };
  let p = 0;
  const pieces = items.map((it, k) => {
    const e = it.e ?? Math.min(items[k + 1] ? items[k + 1].s : it.s + 4, it.s + Math.max(2, toks(it.text).length * 0.5 + 1.5));
    const piece = { s: it.s, e, text: it.text, idx: null, sp: '' };
    if (!lines.length) return piece;
    const ct = toks(it.text);
    let best = null;
    // stay on the current line if it fits, else look ahead (and a little back)
    for (let j = Math.max(0, p - 3); j < Math.min(lines.length, p + 30); j++) {
      const sc = score(ct, lines[j]) - (j < p ? 0.15 : 0) - (j - p) * 0.004;
      if (sc >= 0.55 && (!best || sc > best.sc)) best = { j, sc };
    }
    if (best) { p = best.j; piece.idx = lines[best.j].i; piece.sp = lines[best.j].sp; }
    return piece;
  });
  // join neighbours that are the same script line
  const segs = [];
  for (const pc of pieces) {
    const last = segs[segs.length - 1];
    if (last && pc.idx != null && last.idx === pc.idx && pc.s - last.e < 2.5) { last.text += ' ' + pc.text; last.e = Math.max(last.e, pc.e); continue; }
    segs.push({ ...pc });
  }
  // panel time stamps are whole seconds: start a bit early, never overlap the next start by much
  return segs.map((g, k) => {
    const s = Math.max(0, g.s + offset - (items[0]?.e == null ? 0.3 : 0));
    let e = g.e + offset + 0.2;
    if (segs[k + 1]) e = Math.min(e, segs[k + 1].s + offset + 0.3);
    return { id: uid(), s: +s.toFixed(2), e: +Math.max(s + 0.6, e).toFixed(2), idx: g.idx, sp: g.sp, text: g.text, ko: '', src: 'tr',
      ...(g.idx != null && ep ? { st: clean(ep.lines[g.idx][1]) } : {}) };
  });
}

async function viewYtList() {
  setHeader('유튜브 따라 말하기', { back: true });
  const clips = await ytClips();
  view.innerHTML = `
    <div class="card">
      <h2>🎬 영상 추가</h2>
      <p class="small muted">유튜브에서 프렌즈 영상을 찾아 <b>공유 → 링크 복사</b>를 한 뒤 아래에 붙여 넣어 주세요. 영상은 내려받지 않고 유튜브 플레이어로 바로 재생해요. 인터넷이 연결되어 있어야 해요.</p>
      <input type="text" id="ytUrl" placeholder="https://youtu.be/..." autocomplete="off">
      <div class="row" style="margin-top:8px"><button class="btn primary grow" data-act="add">추가</button><button class="btn grow" data-act="find">유튜브에서 찾기</button></div>
      <p class="small muted" style="margin:8px 0 0">💡 대본을 보다가 위의 🎬 버튼으로 추가하면 그 화와 바로 연결돼요.</p>
    </div>
    ${clips.length ? `<div class="list">${clips.map(c => `<a href="#/yt/${c.id}" class="chev"><div class="grow"><div>${esc(c.title || '(제목은 영상을 열면 채워져요)')}</div>
      <div class="small muted">${c.ep ? `📜 ${esc(c.ep)}화 · ` : ''}구간 ${c.segs.length}개</div></div></a>`).join('')}</div>`
      : '<div class="empty">아직 추가한 영상이 없어요.</div>'}`;
  actions.find = () => window.open('https://www.youtube.com/results?search_query=' + encodeURIComponent('friends scene'), '_blank');
  actions.add = async () => { const c = await addYtClip($('#ytUrl').value); if (c) go('#/yt/' + c.id); };
  $('#ytUrl').onkeydown = e => { if (e.key === 'Enter') actions.add(); };
}

/** Sheet from the episode screen: videos linked to this episode, or add one. */
async function ytEpisodeSheet(ep) {
  const all = await ytClips();
  const linked = all.filter(c => c.ep === ep.id);
  const loose = all.filter(c => !c.ep);
  openSheet(`
    <h3 style="margin-top:0">🎬 ${esc(ep.id)}화 유튜브 영상</h3>
    ${linked.length ? `<div class="list">${linked.map(c => `<a href="#/yt/${c.id}" class="chev"><div class="grow">${esc(c.title || '영상')}<div class="small muted">구간 ${c.segs.length}개</div></div></a>`).join('')}</div>` : ''}
    ${loose.length ? `<p class="small muted" style="margin-bottom:6px">아직 화가 정해지지 않은 영상 — 누르면 이 화와 연결돼요</p>
      <div class="list">${loose.map(c => `<a href="#" data-act="attach" data-id="${c.id}"><div class="grow">🔗 ${esc(c.title || c.v)}<div class="small muted">구간 ${c.segs.length}개</div></div></a>`).join('')}</div>` : ''}
    <p class="small muted">유튜브에서 이 화 장면을 찾아 <b>공유 → 링크 복사</b> 후 붙여 넣으면 이 화의 대본과 바로 연결돼요.</p>
    <button class="btn block" data-act="find">🔍 유튜브에서 이 화 찾기</button>
    <input type="text" id="epYtUrl" placeholder="https://youtu.be/..." autocomplete="off" style="margin-top:8px">
    <button class="btn primary block" style="margin-top:8px" data-act="addHere">이 화와 연결해서 추가</button>`, {
    find: () => window.open('https://www.youtube.com/results?search_query=' + encodeURIComponent('friends ' + ep.title), '_blank'),
    addHere: async () => { const c = await addYtClip($('#epYtUrl').value, ep.id); if (c) { closeSheet(); toast('연결했어요. 대본 위에 영상이 나와요'); route(); } },
    attach: async el => {
      const list = await ytClips();
      const c = list.find(x => x.id === el.dataset.id);
      if (!c) return;
      c.ep = ep.id;
      await db.put('kv', list, 'ytClips');
      closeSheet(); toast('연결했어요. 대본 위에 영상이 나와요'); route();
    },
  });
}

async function viewYtClip(cid, segArg) {
  const clip = (await ytClips()).find(c => c.id === cid);
  if (!clip) { setHeader('유튜브', { back: true }); view.innerHTML = '<div class="empty">영상을 찾을 수 없어요.</div>'; return; }
  const s0 = await db.settings();
  const header = () => setHeader(clip.title || '유튜브 따라 말하기', { back: true, right: koBtnHtml(s0.showKo !== false) });
  header();
  let ep = clip.ep ? await db.get('episodes', clip.ep) : null;
  let koArr = clip.ep ? ((await db.get('kv', 'ko:' + clip.ep)) || []) : [];
  const st = { me: '', mode: 'listen', gap: true, hideMine: true, syncOpen: !clip.segs.length, syncRate: s0.syncRate || 0.5 };

  view.innerHTML = `
    <div class="yt-wrap"><div id="ytp"></div></div>
    <div id="ytErr"></div>
    <div class="card">
      <div class="row">
        <button class="btn sm" data-act="back2">⏪ 2초</button>
        <button class="btn sm primary" data-act="pp" id="ppBtn">▶ 재생</button>
        <button class="btn sm" data-act="fwd2">2초 ⏩</button>
        <select id="spd" style="width:auto"><option value="0.5">0.5배</option><option value="0.75">0.75배</option><option value="1" selected>1배</option></select>
        <span class="small muted" id="tNow">0:00.0</span>
      </div>
    </div>
    <div class="card" id="linkCard"></div>
    <div class="card">
      <div class="row between"><h2 style="margin:0">🗣 연습 <span id="segN" class="small muted"></span></h2>
        <button class="btn sm primary" data-act="playAll" id="allBtn">▶ 시작</button></div>
      <div class="chips" id="chips" style="margin-top:8px"></div>
      <select id="mode"><option value="listen">듣고 따라하기</option><option value="role">역할극 (고른 인물 = 나)</option></select>
      <div class="row small muted" style="margin-top:6px">
        <label><input type="checkbox" id="gap" checked> 따라 말할 시간 주기</label>
        <label><input type="checkbox" id="hideMine" checked> 역할극에서 내 대사 가리기</label>
      </div>
      <div id="playMsg" class="center" style="margin-top:6px;font-weight:600"></div>
      <div id="segs"></div>
    </div>
    <div class="center"><button class="btn sm danger" data-act="delClip">이 영상 삭제</button></div>`;

  let player = null, ready = false, markStart = null, cur = null, allTok = 0, allPlaying = false, left = false;
  let cursor = -1, openSync = null;
  const undoStack = [];
  const tick = setInterval(() => { if (ready && $('#tNow')) $('#tNow').textContent = fmtT(player.getCurrentTime() || 0); }, 200);
  onLeave(() => { left = true; allTok++; stopSeg(false); ready = false; clearInterval(tick); try { player?.destroy(); } catch { /* already gone */ } });

  async function saveClip() {
    const list = await ytClips();
    const k = list.findIndex(c => c.id === clip.id);
    if (k >= 0) list[k] = clip; else list.unshift(clip);
    await db.put('kv', list, 'ytClips');
  }
  const rate = () => Number($('#spd')?.value || 1);
  const segByIdx = i => clip.segs.find(g => g.idx === i);
  const spokenAt = i => ep && ep.lines[i] && ep.lines[i][0] && clean(ep.lines[i][1]);
  function nextSpoken(i) {
    for (let j = i + 1; ep && j < ep.lines.length; j++) if (spokenAt(j)) return j;
    return -1;
  }
  function initCursor() {
    if (!ep) { cursor = -1; return; }
    const done = clip.segs.filter(g => g.idx != null).map(g => g.idx);
    if (done.length) { cursor = nextSpoken(Math.max(...done)); return; }
    // a video of one scene: start 🎯 timing at that scene, not at the top of the episode
    let a = clip.start != null && ep.lines[clip.start] ? clip.start : -1;
    if (a > 0) {
      const brk = i => !ep.lines[i][0] && /^\W*(scene|cut|closing|opening|commercial|end\b|time lapse|later|flashback|back to)/i.test(ep.lines[i][1]);
      for (let k = 0; a > 0 && !brk(a) && k < 40; k++) a--;
    }
    cursor = nextSpoken(a - 1 < -1 ? -1 : a - 1);
  }
  initCursor();

  // ---- segment playback ----
  function stopSeg(pause = true) {
    if (cur) { clearInterval(cur.timer); cur.resolve(false); cur = null; }
    if (pause && ready) player.pauseVideo();
  }
  function playSeg(seg, r) {
    stopSeg(false);
    if (!ready) { toast('영상이 아직 준비 중이에요'); return Promise.resolve(false); }
    return new Promise(resolve => {
      const me = { resolve };
      let started = false;
      const t0 = Date.now();
      player.setPlaybackRate(r || rate());
      player.seekTo(seg.s, true);
      player.playVideo();
      me.timer = setInterval(() => {
        const t = player.getCurrentTime();
        if (!started) {
          if (t >= seg.s - 0.5 && t < seg.e) started = true;
          else if (Date.now() - t0 > 8000) { clearInterval(me.timer); if (cur === me) cur = null; resolve(false); }
          return;
        }
        if (t >= seg.e) { clearInterval(me.timer); if (cur === me) cur = null; player.pauseVideo(); resolve(true); }
      }, 40);
      cur = me;
    });
  }
  const segDurMs = seg => (seg.e - seg.s) * 1000 / rate();

  // ---- player ----
  try {
    const YT = await loadYT();
    if (left || !$('#ytp')) return;
    player = new YT.Player('ytp', {
      videoId: clip.v,
      playerVars: YT_VARS,
      events: {
        onReady: async () => {
          ready = true;
          const t = player.getVideoData?.()?.title;
          if (t && t !== clip.title) { clip.title = t; await saveClip(); if (!left) header(); }
          const g = segArg && clip.segs.find(x => x.id === segArg);
          if (g && !left) openSeg(g);
        },
        onStateChange: e => { const b = $('#ppBtn'); if (b) b.textContent = e.data === 1 ? '⏸ 멈춤' : '▶ 재생'; },
        onError: e => { const b = $('#ytErr'); if (b) b.innerHTML = `<div class="result bad small" style="margin:0 0 10px">${esc(ytErrMsg(e.data))}</div>`; },
      },
    });
  } catch (e) {
    $('#ytErr').innerHTML = `<div class="result bad small" style="margin:0 0 10px">${esc(e.message)}</div>`;
  }

  actions.pp = () => {
    if (!ready) return;
    stopSeg(false);
    if (player.getPlayerState() === 1) player.pauseVideo();
    else { player.setPlaybackRate(rate()); player.playVideo(); }
  };
  actions.back2 = () => { if (ready) player.seekTo(Math.max(0, player.getCurrentTime() - 2), true); };
  actions.fwd2 = () => { if (ready) player.seekTo(player.getCurrentTime() + 2, true); };
  $('#spd').onchange = () => { if (ready) player.setPlaybackRate(rate()); };

  // ---- link to the script ----
  function renderLink() {
    const box = $('#linkCard');
    if (!ep) {
      box.innerHTML = `<h2>📜 대본과 연결하기</h2>
        <p class="small muted">이 영상이 어느 화의 어느 장면인지 알려 주면, 대본의 대사를 영상 속 실제 목소리에 맞춰 연습할 수 있어요. 대사를 직접 적을 필요가 없어요.</p>
        <button class="btn primary block" data-act="quickPaste">📋 복사한 스크립트 바로 불러오기 (추천)</button>
        <button class="btn sm block" style="margin-top:6px" data-act="paste">❔ 스크립트 복사하는 법 · 직접 붙여 넣기</button>
        <button class="btn block" style="margin-top:8px" data-act="link">🔍 들리는 대사로 장면 찾기</button>
        <details style="margin-top:10px"><summary class="small muted">대본 없이 직접 구간 찍기</summary>
          <button class="btn block" style="margin-top:8px" data-act="mark" id="markBtn">📍 구간 시작 찍기</button>
          <p class="small muted" style="margin:6px 0 0">대사가 시작될 때 <b>시작 찍기</b>, 끝날 때 <b>끝 찍기</b>를 눌러요.</p></details>`;
      return;
    }
    const cl = ep.lines[cursor];
    const clt = cl ? clean(cl[1]) : '';
    box.innerHTML = `
      <div class="row between"><b class="small">📜 ${esc(ep.id)}. ${esc(ep.title)}</b><button class="btn sm" data-act="link">바꾸기</button></div>
      <div class="row" style="margin-top:8px"><button class="btn sm primary grow" data-act="quickPaste">📋 복사한 스크립트 바로 불러오기</button><button class="btn sm" data-act="paste">❔ 방법</button></div>
      <button class="btn sm block" style="margin-top:8px" data-act="toggleSync">${st.syncOpen ? '🎯 대본 맞추기 닫기 ▲' : '🎯 대본 맞추기 열기 ▼'}</button>
      ${st.syncOpen ? `
      <p class="small muted" style="margin:8px 0">① 아래 대본에서 영상 속 첫 대사를 누르고 ② 🎯를 눌러 영상을 틀고 ③ <b>그 대사가 들리기 시작할 때마다 🎯</b>를 눌러요. 누를 때마다 다음 대사로 넘어가요. 장면이 끝나면 ⏹. PC에서는 <b>스페이스바</b>로도 🎯를 누를 수 있어요.</p>
      <div class="row small" style="margin-bottom:8px"><span class="muted">맞출 때 영상 속도</span>
        ${[0.5, 0.75, 1].map(r => `<span class="chip${st.syncRate === r ? ' on' : ''}" data-act="syncSpeed" data-r="${r}">${r === 1 ? '보통' : r + '배'}${r === 0.5 ? ' (추천)' : ''}</span>`).join('')}</div>
      <div class="row">
        <button class="btn primary grow sync-btn" data-act="syncTap">🎯 ${cl ? `<span><b>${esc(cl[0])}</b> ${esc(clt.slice(0, 40))}${clt.length > 40 ? '…' : ''}</span>` : '대본에서 대사를 골라 주세요'}</button>
        <button class="btn" data-act="syncEnd">⏹</button>
        <button class="btn" data-act="syncUndo" ${undoStack.length ? '' : 'disabled'}>↩</button>
      </div>
      <div class="sync-box" id="syncBox">${ep.lines.map((l, i) => {
        if (!l[0]) return `<div class="ln note">${esc(l[1])}</div>`;
        const g = segByIdx(i);
        return `<div class="ln${i === cursor ? ' cur' : ''}" data-act="pickLine" data-i="${i}"><span class="sp ${spClass(l[0])}">${esc(l[0])}</span><span class="tx">${fmtLine(l[1])}</span>${g ? ` <span class="badge good">⏱ ${fmtT(g.s)}</span>` : ''}</div>`;
      }).join('')}</div>` : ''}`;
    if (st.syncOpen) {
      const sb = $('#syncBox');
      const el = sb.querySelector(`[data-i="${cursor}"]`);
      if (el) sb.scrollTop = el.offsetTop - sb.clientHeight / 3;
    }
  }
  actions.toggleSync = () => { st.syncOpen = !st.syncOpen; renderLink(); };
  actions.syncSpeed = el => {
    st.syncRate = Number(el.dataset.r);
    db.saveSettings({ syncRate: st.syncRate });
    if (ready && player.getPlayerState() === 1) player.setPlaybackRate(st.syncRate);
    renderLink();
  };
  // PC: space bar = 🎯 while the sync panel is open (not while typing)
  const onKey = e => {
    if (e.code !== 'Space' || !st.syncOpen || !ep || !$('#sheet').hidden) return;
    if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(document.activeElement?.tagName || '')) document.activeElement.blur();
    e.preventDefault();
    actions.syncTap();
  };
  document.addEventListener('keydown', onKey);
  onLeave(() => document.removeEventListener('keydown', onKey));
  actions.pickLine = el => {
    cursor = Number(el.dataset.i);
    openSync = null;
    const g = segByIdx(cursor);
    if (g && ready && player.getPlayerState() !== 1) player.seekTo(Math.max(0, g.s - 1), true);
    renderLink();
  };
  actions.syncTap = async () => {
    if (!ready) { toast('영상이 아직 준비 중이에요'); return; }
    if (!spokenAt(cursor)) { toast('대본에서 시작할 대사를 먼저 눌러 주세요'); return; }
    if (player.getPlayerState() !== 1) {
      player.setPlaybackRate(st.syncRate); player.playVideo();
      toast(`영상을 ${st.syncRate === 1 ? '' : st.syncRate + '배로 '}틀었어요. 그 대사가 들리기 시작할 때 🎯를 누르세요`);
      return;
    }
    if (player.getPlaybackRate() !== st.syncRate) player.setPlaybackRate(st.syncRate);
    // people tap ~0.3 s after hearing the line start; at slow speed that is less video time
    const t = Math.max(0, player.getCurrentTime() - 0.3 * player.getPlaybackRate());
    const step = { prevOpen: openSync, prevOpenE: openSync?.e, cursor };
    if (openSync) openSync.e = +Math.min(Math.max(openSync.s + 0.4, t + 0.05), openSync.s + 15).toFixed(2);
    const [sp, raw] = ep.lines[cursor];
    const text = clean(raw);
    step.replaced = segByIdx(cursor) || null;
    if (step.replaced) clip.segs = clip.segs.filter(g => g !== step.replaced);
    const seg = { id: uid(), s: +t.toFixed(2), e: +(t + Math.max(1.5, words(text).length * 0.4)).toFixed(2), idx: cursor, sp, text, ko: koArr[cursor] || '' };
    step.seg = seg;
    undoStack.push(step);
    clip.segs.push(seg);
    clip.segs.sort((a, b) => a.s - b.s);
    openSync = seg;
    cursor = nextSpoken(cursor);
    renderLink(); renderSegs(); renderChips();
    await saveClip();
  };
  actions.syncEnd = async () => {
    if (ready) player.pauseVideo();
    if (!openSync) return;
    if (ready) openSync.e = +Math.max(openSync.s + 0.4, player.getCurrentTime() + 0.1).toFixed(2);
    openSync = null;
    renderSegs();
    await saveClip();
    toast('맞추기를 멈췄어요. 아래 🗣 연습에서 연습해 보세요');
  };
  actions.syncUndo = async () => {
    const step = undoStack.pop();
    if (!step) return;
    clip.segs = clip.segs.filter(g => g !== step.seg);
    if (step.replaced) clip.segs.push(step.replaced);
    clip.segs.sort((a, b) => a.s - b.s);
    if (step.prevOpen) step.prevOpen.e = step.prevOpenE;
    openSync = step.prevOpen;
    cursor = step.cursor;
    if (ready) player.seekTo(Math.max(0, (step.prevOpen ? step.prevOpen.s : step.seg.s) - 0.5), true);
    renderLink(); renderSegs(); renderChips();
    await saveClip();
  };

  actions.link = async () => {
    const idx = await db.episodeIndex();
    if (!idx.length) { toast('먼저 설정에서 프렌즈 대본을 불러와 주세요'); return; }
    openSheet(`
      <h3 style="margin-top:0">📜 어느 장면인가요?</h3>
      <p class="small muted">영상에서 들리는 대사 한 구절을 영어로 적어 주세요. 대본에서 찾아 드려요.</p>
      <input type="search" id="lq" placeholder="예: there's nothing to tell" autocomplete="off">
      <div id="lres" style="margin-top:8px"></div>
      <details style="margin-top:10px"><summary class="small muted">에피소드 직접 고르기</summary>
        <select id="lep" style="margin-top:8px"><option value="">고르세요</option>${idx.map(e => `<option value="${e.id}">${esc(e.id)}. ${esc(e.title)}</option>`).join('')}</select></details>`, {
      pick: el => linkTo(el.dataset.ep, Number(el.dataset.i)),
    });
    let timer;
    $('#lq').oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const q = normText($('#lq')?.value || '');
        const res = $('#lres');
        if (!res) return;
        if (q.length < 3) { res.innerHTML = ''; return; }
        const out = [];
        outer: for (const e of await db.allEpisodes()) {
          for (let i = 0; i < e.lines.length; i++) {
            const [sp, t] = e.lines[i];
            if (sp && normText(t).includes(q)) { out.push({ e, i, sp, t }); if (out.length >= 30) break outer; }
          }
        }
        res.innerHTML = out.length ? `<div class="list">${out.map(r => `
          <a href="#" data-act="pick" data-ep="${r.e.id}" data-i="${r.i}"><div><div class="small muted">${esc(r.e.id)}. ${esc(r.e.title)} · <span class="${spClass(r.sp)}">${esc(r.sp)}</span></div>${esc(r.t)}</div></a>`).join('')}</div>`
          : '<div class="empty small">못 찾았어요. 다른 구절로 적어 보세요.</div>';
      }, 300);
    };
    $('#lep').onchange = e => { if (e.target.value) linkTo(e.target.value, -1); };
    $('#lq').focus();
  };
  async function linkTo(epId, i) {
    if (clip.ep && clip.ep !== epId && clip.segs.some(g => g.idx != null)) {
      if (!confirm('다른 화로 바꾸면 대본에 맞춘 구간이 지워져요. 바꿀까요?')) return;
      clip.segs = clip.segs.filter(g => g.idx == null);
    }
    if (clip.ep !== epId) { delete clip.start; delete clip.anchors; delete clip.pace; }
    clip.ep = epId;
    ep = await db.get('episodes', epId);
    koArr = (await db.get('kv', 'ko:' + epId)) || [];
    cursor = i >= 0 ? i : nextSpoken(-1);
    st.syncOpen = true; openSync = null; undoStack.length = 0;
    await saveClip();
    closeSheet();
    renderLink(); renderSegs(); renderChips();
    toast('연결했어요. 영상을 틀고 그 대사가 들리기 시작할 때 🎯를 누르세요', 4000);
  }

  async function importTranscript(items, offset = 0, replace = true) {
    try {
      if (!ep) {
        const g = await guessEpisode(items);
        if (g) {
          clip.ep = g.id; ep = g; koArr = (await db.get('kv', 'ko:' + g.id)) || [];
          toast(`${g.id}화 "${g.title}"로 보여서 연결했어요`, 3500);
        }
      }
      const segs = alignTranscript(items, ep, offset);
      if (canTranslate) {
        for (const g of segs) { g.ko = await translateText(g.text); if (left) return; }
      } else for (const g of segs) if (g.idx != null) g.ko = koArr[g.idx] || '';
      clip.segs = [...(replace ? [] : clip.segs), ...segs].sort((a, b) => a.s - b.s);
      openSync = null; undoStack.length = 0; st.syncOpen = false;
      initCursor();
      await saveClip();
      closeSheet();
      renderLink(); renderSegs(); renderChips();
      const matched = segs.filter(g => g.idx != null).length;
      toast(`대사 ${segs.length}개를 불러왔어요${ep ? ` (대본과 맞춘 것 ${matched}개)` : ''}`, 4000);
    } catch (e) { toast('불러오지 못했어요: ' + e.message, 4000); console.error(e); }
  }
  actions.quickPaste = async el => {
    if (allPlaying) stopAll();
    let text = '';
    try { text = await navigator.clipboard.readText(); }
    catch { toast('복사한 내용을 읽지 못했어요. 붙여 넣기 허용을 눌러 주세요. 안 되면 직접 붙여 넣어 주세요', 4500); actions.paste(); return; }
    const items = parseTranscript(text);
    if (!items.length) {
      toast(text.trim() ? '복사한 내용에 시간(0:03 같은)이 붙은 스크립트가 없어요. 방법을 확인해 주세요' : '복사한 내용이 없어요. 유튜브에서 스크립트를 먼저 복사해 주세요', 4500);
      actions.paste();
      if (text.trim() && $('#trText')) { $('#trText').value = text; $('#trText').oninput(); }
      return;
    }
    if (clip.segs.length && !confirm(`대사 ${items.length}줄을 찾았어요. 지금 있는 구간 ${clip.segs.length}개를 지우고 바꿀까요?`)) return;
    busy(el, true, '맞추는 중…');
    await importTranscript(items);
    busy(el, false);
  };

  // ---- paste the video's own transcript ----
  actions.paste = () => {
    if (allPlaying) stopAll();
    openSheet(`
      <h3 style="margin-top:0">📋 유튜브 스크립트 붙여 넣기</h3>
      <p class="small muted" style="margin-top:0">영상에서 <b>실제로 나오는 대사</b>와 시간을 한 번에 가져와요. 🎯를 누를 필요가 없어요.</p>
      <ol class="small muted" style="padding-left:18px;margin:0 0 8px">
        <li><b>PC</b> 유튜브에서 이 영상을 열고, 영상 아래 설명의 <b>…더보기 → 스크립트 표시</b></li>
        <li>오른쪽 스크립트 칸의 첫 줄부터 마지막 줄까지 <b>드래그해서 복사</b> (Ctrl+C)</li>
        <li>아래에 붙여 넣기 (Ctrl+V)</li></ol>
      <button class="btn sm" data-act="openYt">유튜브에서 이 영상 열기 ↗</button>
      <textarea id="trText" style="min-height:140px;margin-top:8px" placeholder="0:03&#10;How you doin'?&#10;0:05&#10;..."></textarea>
      <div id="trInfo" class="small muted" style="margin:6px 0"></div>
      <label class="field"><span>시간 보정 (자막이 소리보다 빠르거나 늦으면)</span>
        <select id="trOff">${[-1, -0.5, 0, 0.5, 1].map(v => `<option value="${v}"${v === 0 ? ' selected' : ''}>${v === 0 ? '그대로' : (v > 0 ? v + '초 늦게' : -v + '초 빠르게')}</option>`).join('')}</select></label>
      ${clip.segs.length ? `<label class="small" style="display:block;margin:6px 0"><input type="checkbox" id="trReplace" checked> 지금 있는 구간 ${clip.segs.length}개를 지우고 바꾸기</label>` : ''}
      <button class="btn primary block" data-act="trGo" id="trGo">불러오기</button>
      <p class="small muted" style="margin-bottom:0">💡 스크립트 칸의 시간은 초 단위라 ±1초쯤 어긋날 수 있어요. 대사를 눌러 −0.2초/+0.2초로 다듬으면 돼요. .srt/.vtt 자막 파일 내용도 붙여 넣을 수 있어요.</p>`, {
      openYt: () => window.open('https://www.youtube.com/watch?v=' + clip.v, '_blank'),
      trGo: async el => {
        const items = parseTranscript($('#trText').value);
        if (!items.length) { toast('시간(0:03 같은)이 붙은 스크립트를 못 찾았어요. 스크립트 칸을 통째로 복사해 주세요', 4000); return; }
        busy(el, true, '맞추는 중…');
        await importTranscript(items, Number($('#trOff').value), !($('#trReplace') && !$('#trReplace').checked));
        busy(el, false);
      },
    });
    let tmr;
    $('#trText').oninput = () => {
      clearTimeout(tmr);
      tmr = setTimeout(() => {
        const items = parseTranscript($('#trText')?.value || '');
        const box = $('#trInfo'); if (!box) return;
        box.textContent = items.length ? `✅ 대사 ${items.length}줄 인식 (${fmtT(items[0].s)} ~ ${fmtT(items[items.length - 1].s)})` : ($('#trText').value.trim() ? '⚠️ 시간이 붙은 줄을 못 찾았어요' : '');
      }, 250);
    };
    $('#trText').focus();
  };

  // ---- manual marking (no script) ----
  actions.mark = async el => {
    if (!ready) { toast('영상이 아직 준비 중이에요'); return; }
    const t = player.getCurrentTime();
    if (markStart == null) {
      markStart = Math.max(0, t - 0.3);
      el.textContent = `📍 구간 끝 찍기 (시작 ${fmtT(markStart)})`;
      el.classList.add('soft');
      if (player.getPlayerState() !== 1) player.playVideo();
      return;
    }
    if (t <= markStart + 0.4) { toast('끝은 시작보다 뒤여야 해요'); return; }
    const seg = { id: uid(), s: +markStart.toFixed(2), e: +(t + 0.1).toFixed(2), text: '', ko: '' };
    markStart = null;
    el.textContent = '📍 구간 시작 찍기';
    el.classList.remove('soft');
    player.pauseVideo();
    clip.segs.push(seg);
    clip.segs.sort((a, b) => a.s - b.s);
    await saveClip();
    renderSegs();
    openSeg(seg);
  };

  // ---- practice ----
  function renderChips() {
    const sps = [...new Set(clip.segs.map(g => g.sp).filter(Boolean))].sort((a, b) => (MAIN.includes(b) ? 1 : 0) - (MAIN.includes(a) ? 1 : 0));
    if (st.me && !sps.includes(st.me)) st.me = '';
    $('#chips').innerHTML = sps.length ? `<span class="chip${st.me ? '' : ' on'}" data-act="who" data-sp="">전체</span>${sps.map(s => `<span class="chip${st.me === s ? ' on' : ''}" data-act="who" data-sp="${esc(s)}">${esc(s)}</span>`).join('')}` : '';
  }
  function renderSegs() {
    $('#segN').textContent = clip.segs.length ? `(구간 ${clip.segs.length}개)` : '';
    $('#segs').innerHTML = clip.segs.length
      ? `<div class="list" style="margin:8px 0 0">${clip.segs.map((g, k) => {
        const mine = st.mode === 'role' && st.hideMine && st.me && g.sp === st.me;
        const dim = st.mode === 'listen' && st.me && g.sp !== st.me;
        return `<a href="#" data-act="seg" data-k="${k}" id="seg-${g.id}" class="${mine ? 'seg-mine' : ''}${dim ? ' dim' : ''}"><div class="grow">
          <div class="small muted">${fmtT(g.s)}${g.sp ? ` · <span class="${spClass(g.sp)}"><b>${esc(g.sp)}</b></span>` : (g.src === 'tr' && ep ? ' · <span class="badge">대본에 없음</span>' : '')}${g.st && normText(g.st) !== normText(g.text) ? ' · <span class="badge warn">대본과 다름</span>' : ''}</div>
          <div class="tx">${g.text ? esc(g.text) : '<span class="muted">(대사를 아직 안 적었어요)</span>'}</div>
          ${g.ko ? `<span class="ko">${esc(g.ko)}</span>` : ''}</div></a>`;
      }).join('')}</div>`
      : `<div class="empty small">${ep ? '아직 맞춘 대사가 없어요. 위의 🎯 대본 맞추기로 시작해 보세요.' : '아직 구간이 없어요. 먼저 위에서 대본과 연결해 보세요.'}</div>`;
  }
  renderLink(); renderChips(); renderSegs();
  actions.seg = el => openSeg(clip.segs[Number(el.dataset.k)]);
  actions.who = el => { st.me = el.dataset.sp; renderChips(); renderSegs(); };
  $('#mode').onchange = e => { st.mode = e.target.value; if (st.mode === 'role' && !st.me) toast('역할극은 위에서 내가 맡을 인물을 골라 주세요'); renderSegs(); };
  $('#gap').onchange = e => { st.gap = e.target.checked; };
  $('#hideMine').onchange = e => { st.hideMine = e.target.checked; renderSegs(); };

  const playMsg = t => { const m = $('#playMsg'); if (m) m.textContent = t; };
  function markSeg(g) {
    $$('#segs a').forEach(a => a.classList.toggle('cur-seg', !!g && a.id === 'seg-' + g.id));
    if (g) scrollToVisible($('#seg-' + g.id), $('.yt-wrap'));
  }
  function stopAll(pause = true) {
    allTok++; allPlaying = false;
    stopSeg(pause);
    const b = $('#allBtn'); if (b) b.textContent = '▶ 시작';
    markSeg(null); playMsg('');
  }
  actions.playAll = async el => {
    if (allPlaying) { stopAll(); return; }
    if (!clip.segs.length) { toast('먼저 대사를 맞추거나 구간을 찍어 주세요'); return; }
    if (st.mode === 'role' && !st.me) { toast('역할극은 위에서 내가 맡을 인물을 먼저 골라 주세요'); return; }
    const my = ++allTok;
    allPlaying = true;
    el.textContent = '⏸ 멈춤';
    db.logActivity('shadow');
    const list = clip.segs.filter(g => st.mode === 'role' || !st.me || g.sp === st.me);
    for (const g of list) {
      if (my !== allTok) break;
      markSeg(g);
      if (st.mode === 'role' && g.sp === st.me) {
        playMsg('🎙 내 차례! 말해 보세요');
        await sleep(Math.min(15000, (g.e - g.s) * 1000 * 1.3 + 1500));
        if (my !== allTok) break;
        const row = $('#seg-' + g.id);
        row?.classList.remove('seg-mine');
        playMsg('✅ 원래 대사');
        const ok = await playSeg(g);
        if (st.hideMine) row?.classList.add('seg-mine');
        if (!ok || my !== allTok) break;
        playMsg('');
        await sleep(300);
        continue;
      }
      playMsg('');
      const ok = await playSeg(g);
      if (!ok || my !== allTok) break;
      if (st.mode === 'listen' && st.gap) { playMsg('🗣 따라 말해 보세요'); await sleep(Math.min(15000, segDurMs(g) * 1.2 + 700)); }
      else await sleep(250);
    }
    if (my === allTok) stopAll(false);
  };

  actions.delClip = async () => {
    if (!confirm('이 영상과 맞춘 구간을 모두 지울까요? (문장장에 저장한 문장은 남아요)')) return;
    await db.put('kv', (await ytClips()).filter(c => c.id !== clip.id), 'ytClips');
    go('#/yt');
  };

  // ---- one segment: listen, loop, shadow, edit ----
  function openSeg(seg) {
    if (allPlaying) stopAll();
    const rec = new Recorder();
    let loopTok = 0, stopEarly = null;
    const cardKey = seg.idx != null && clip.ep ? `${clip.ep}:${seg.idx}` : `yt:${clip.id}:${seg.id}`;
    const ytRef = { clip: clip.id, seg: seg.id };
    sheetCleanup = () => { loopTok++; stopEarly?.(); rec.stop(); stopSeg(); };

    const render = async () => {
      const k = clip.segs.indexOf(seg);
      const card = await db.get('saved', cardKey);
      if (card && (!card.yt || card.yt.seg !== seg.id)) { card.yt = ytRef; await db.put('saved', card); }
      openSheet(`
        <div class="row between small muted"><span>${seg.sp ? `<span class="${spClass(seg.sp)}"><b>${esc(seg.sp)}</b></span> · ` : ''}<span id="segRange">${fmtT(seg.s)} – ${fmtT(seg.e)}</span></span>
          <span><button class="btn sm" data-act="prev" ${k <= 0 ? 'disabled' : ''}>‹ 이전</button> <button class="btn sm" data-act="next" ${k >= clip.segs.length - 1 ? 'disabled' : ''}>다음 ›</button></span></div>
        <div class="sheet-line">${seg.text ? esc(seg.text) : '<span class="muted small">아래에 대사를 적어 두면 문장장에 저장할 수 있어요</span>'}</div>
        ${seg.ko ? `<div class="ko" style="margin:-6px 0 12px">${esc(seg.ko)}</div>` : ''}
        ${seg.st && normText(seg.st) !== normText(seg.text) ? `<div class="small muted" style="margin:-4px 0 12px">📜 대본: ${esc(seg.st)}</div>` : ''}
        <div class="tools">
          <button class="btn" data-act="play"><b>▶</b>듣기</button>
          <button class="btn" data-act="loop" id="loopBtn"><b>🔁</b>반복</button>
          <button class="btn" data-act="slow"><b>🐢</b>느리게</button>
          <button class="btn" data-act="shadow" id="shBtn"><b>🎙</b>따라하기</button>
          <button class="btn" data-act="mine" id="mineBtn" disabled><b>🎧</b>내 녹음</button>
          <button class="btn" data-act="cmp" id="cmpBtn" disabled><b>🔄</b>원본↔내 녹음</button>
        </div>
        <div id="shMsg" class="small muted center" style="margin-top:6px"></div>
        <div class="row" style="margin-top:10px">
          <button class="btn soft grow" data-act="card">${card ? '★ 문장장에 있음' : '☆ 문장장에 저장'}</button>
          ${seg.idx != null ? `<a class="btn soft grow" href="#/ep/${clip.ep}/${seg.idx}">📺 대본에서 보기</a>` : ''}
        </div>
        <details style="margin-top:12px"${seg.text ? '' : ' open'}><summary class="small muted">✏️ 대사 · 시간 고치기</summary>
          <label class="field" style="margin-top:8px"><span>영어 대사</span><textarea id="segText" style="min-height:64px" placeholder="들리는 대사를 적어 보세요 (받아쓰기 연습도 돼요)">${esc(seg.text || '')}</textarea></label>
          <label class="field"><span>한글 뜻${canTranslate ? ' (비워 두면 저장할 때 자동 번역)' : ''}</span><input type="text" id="segKo" value="${esc(seg.ko || '')}"></label>
          <div class="row small"><span class="grow">시작 <b id="sT">${fmtT(seg.s)}</b></span><button class="btn sm" data-act="sMinus">−0.2초</button><button class="btn sm" data-act="sPlus">+0.2초</button></div>
          <div class="row small" style="margin-top:6px"><span class="grow">끝 <b id="eT">${fmtT(seg.e)}</b></span><button class="btn sm" data-act="eMinus">−0.2초</button><button class="btn sm" data-act="ePlus">+0.2초</button></div>
          <div class="row" style="margin-top:12px">
            <button class="btn primary grow" data-act="saveSeg">저장</button>
            <button class="btn danger" data-act="delSeg">🗑 구간 지우기</button>
          </div>
        </details>`, acts);
    };
    const msg = t => { const m = $('#shMsg'); if (m) m.textContent = t; };
    const playMine = () => new Promise(resolve => {
      const a = rec.play();
      if (!a) return resolve();
      a.onended = a.onerror = () => resolve();
    });
    const stopLoop = () => { loopTok++; const b = $('#loopBtn'); if (b) b.innerHTML = '<b>🔁</b>반복'; };
    const adjust = async (field, d) => {
      seg[field] = Math.max(0, +(seg[field] + d).toFixed(2));
      if (seg.e <= seg.s + 0.3) seg[field] = +(seg[field] - d).toFixed(2);
      $('#sT').textContent = fmtT(seg.s); $('#eT').textContent = fmtT(seg.e); $('#segRange').textContent = `${fmtT(seg.s)} – ${fmtT(seg.e)}`;
      clip.segs.sort((a, b) => a.s - b.s);
      await saveClip();
      renderSegs();
      stopLoop();
      // preview: the start after moving the start, the last 1.5 s after moving the end
      playSeg(field === 's' ? { s: seg.s, e: Math.min(seg.e, seg.s + 1.5) } : { s: Math.max(seg.s, seg.e - 1.5), e: seg.e });
    };
    const acts = {
      prev: () => { const j = clip.segs.indexOf(seg); if (j > 0) { sheetCleanup?.(); openSeg(clip.segs[j - 1]); } },
      next: () => { const j = clip.segs.indexOf(seg); if (j < clip.segs.length - 1) { sheetCleanup?.(); openSeg(clip.segs[j + 1]); } },
      play: () => { stopLoop(); playSeg(seg); db.logActivity('shadow'); },
      slow: () => { stopLoop(); playSeg(seg, 0.5); },
      loop: async el => {
        if (el.innerHTML.includes('멈춤')) { stopLoop(); stopSeg(); return; }
        const my = ++loopTok;
        el.innerHTML = '<b>⏹</b>반복 멈춤';
        while (my === loopTok) {
          const ok = await playSeg(seg);
          if (!ok || my !== loopTok) break;
          await sleep(600);
        }
        if (my === loopTok) stopLoop();
      },
      shadow: async el => {
        if (rec.active) { stopEarly?.(); return; }
        stopLoop();
        msg('👂 먼저 들어 보세요…');
        const ok = await playSeg(seg);
        if (!ok) { msg(''); return; }
        try { await rec.start(); } catch (e) { msg(''); toast('마이크를 쓸 수 없어요: ' + e.message); return; }
        el.classList.add('rec'); el.innerHTML = '<b>⏹</b>녹음 끝';
        msg('🎙 따라 말해 보세요! (다 말했으면 ⏹)');
        await Promise.race([sleep(Math.min(20000, segDurMs(seg) * 1.5 + 1500)), new Promise(r => { stopEarly = r; })]);
        stopEarly = null;
        await rec.stop();
        el.classList.remove('rec'); el.innerHTML = '<b>🎙</b>다시 따라하기';
        if (!$('#mineBtn')) return;
        $('#mineBtn').disabled = false; $('#cmpBtn').disabled = false;
        msg('🎧 내 녹음을 들려 드려요');
        await playMine();
        msg('');
        db.logActivity('shadow');
      },
      mine: () => { stopLoop(); stopSeg(); playMine(); },
      cmp: async () => { stopLoop(); msg('원본'); if (await playSeg(seg)) { msg('내 녹음'); await playMine(); } msg(''); },
      sMinus: () => adjust('s', -0.2), sPlus: () => adjust('s', 0.2),
      eMinus: () => adjust('e', -0.2), ePlus: () => adjust('e', 0.2),
      saveSeg: async el => {
        seg.text = $('#segText').value.trim();
        seg.ko = $('#segKo').value.trim();
        if (seg.text && !seg.ko && canTranslate) {
          busy(el, true, '번역 중…');
          try { seg.ko = await translateText(seg.text); } catch (e) { toast('자동 번역을 못 했어요: ' + e.message); }
          busy(el, false);
        }
        await saveClip();
        const card = await db.get('saved', cardKey);
        if (card) { card.en = seg.text || card.en; card.ko = seg.ko || card.ko; await db.put('saved', card); }
        renderSegs();
        toast('저장했어요');
        render();
      },
      card: async () => {
        const card = await db.get('saved', cardKey);
        if (card) { await db.del('saved', cardKey); toast('문장장에서 뺐어요'); render(); return; }
        const text = ($('#segText')?.value || seg.text || '').trim();
        if (!text) { toast('먼저 영어 대사를 적어 주세요'); $('#segText')?.focus(); return; }
        seg.text = text;
        if (!seg.ko) seg.ko = ($('#segKo')?.value || '').trim() || (canTranslate ? await translateText(text).catch(() => '') : '');
        await saveClip();
        renderSegs();
        const extra = seg.idx != null ? { ep: clip.ep, idx: seg.idx } : {};
        await db.put('saved', newCard({ id: cardKey, en: seg.text, ko: seg.ko, speaker: seg.sp || '', ...extra, yt: ytRef }));
        toast('문장장에 저장했어요');
        render();
      },
      delSeg: async () => {
        if (!confirm('이 구간을 지울까요?')) return;
        clip.segs = clip.segs.filter(x => x !== seg);
        if (openSync === seg) openSync = null;
        await saveClip();
        renderSegs(); renderChips(); renderLink();
        closeSheet();
      },
    };
    render();
  }
}

// ================= SIDE BY SIDE: a film plays somewhere else (its own app, TV), this screen only shows the user's own
// lines next to it, following a clock the user starts together with the film =================
async function sideShows() { return (await db.get('kv', 'sideShows')) || []; }
const SP_RE = /^([A-Z][\w.'’ &-]{0,24}):\s+(.+)$/;
/** Plain script text -> [{sp, text}]. Knows "Name: line" and screenplay style (NAME alone, the line below it). */
function parsePlainScript(raw) {
  const out = [];
  let sp = '', open = null;
  for (const l0 of String(raw).replace(/\r/g, '').split('\n')) {
    const l = l0.replace(/\s+/g, ' ').trim();
    if (!l) { sp = ''; open = null; continue; }
    const m = l.match(SP_RE);
    if (m) { open = { sp: m[1], text: m[2] }; out.push(open); sp = ''; continue; }
    const name = l.replace(/\([^)]*\)/g, '').trim();
    if (/^[A-Z][A-Z .'’&-]{1,24}$/.test(name) && !/[.!?]$/.test(name)) { sp = name; open = null; continue; }
    if (sp && open) { open.text += ' ' + l; continue; }
    open = { sp, text: l };
    out.push(open);
  }
  return out.filter(x => clean(x.text));
}
function parseSideText(raw) {
  const timed = parseTranscript(raw);
  if (timed.length > 1) return timed.map(x => { const m = x.text.match(SP_RE); return { s: x.s, sp: m ? m[1] : '', text: m ? m[2] : x.text }; });
  return parsePlainScript(raw);
}
function fmtClock(t) {
  t = Math.max(0, Math.floor(t));
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** The first https link in what was pasted (a share text may have the title around it), '' if none. */
function findLink(raw) {
  const m = String(raw).match(/https:\/\/[^\s<>"']+/i);
  try { return m ? new URL(m[0]).href : ''; } catch { return ''; }
}
function filmLink(url) {
  const u = new URL(url), disney = /(^|\.)disneyplus\.com$/i.test(u.hostname);
  // on Android ask for the Disney+ app itself; without it the browser opens the same page
  const href = disney && /Android/i.test(navigator.userAgent)
    ? `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.disney.disneyplus;S.browser_fallback_url=${encodeURIComponent(u.href)};end` : u.href;
  return { href, label: disney ? '🏰 디즈니+ 열기' : '🎬 영화 열기', app: href.startsWith('intent:') };
}

async function viewSideList() {
  setHeader('영화 옆에 두고 보기', { back: true });
  const shows = await sideShows();
  view.innerHTML = `
    <div class="card">
      <h2>🍿 영화 추가</h2>
      <p class="small muted">영화는 디즈니+ 같은 앱에서 틀고, 이 화면은 옆에 띄워 두세요 (휴대폰은 화면 분할, 또는 영화는 TV·PC로).
        대본이 없어도 돼요. 영어 자막을 보면서 연습하고 싶은 대사만 적으면 돼요.</p>
      <label class="field"><span>제목</span><input type="text" id="sdTitle" placeholder="예: 겨울왕국" autocomplete="off"></label>
      <label class="field"><span>영화 링크 (선택) — 디즈니+의 공유 → 링크 복사</span><input type="text" id="sdUrl" placeholder="https://www.disneyplus.com/..." autocomplete="off"></label>
      <details><summary class="small muted">📄 가지고 있는 대본·자막 넣기 (선택)</summary>
        <textarea id="sdText" style="min-height:90px;margin-top:8px" placeholder="대본이나 자막(.srt/.vtt) 내용을 붙여 넣으세요. 시간이 있으면 그 시간대로 따라가요."></textarea>
        <button class="btn sm" data-act="pick" style="margin-top:6px">파일에서 불러오기</button>
        <input type="file" id="sdFile" accept=".srt,.vtt,.txt,text/plain" hidden></details>
      <button class="btn primary block" data-act="add" style="margin-top:10px">추가</button>
    </div>
    ${shows.length ? `<div class="list">${shows.map(c => `<a href="#/side/${c.id}" class="chev"><div class="grow"><div>${esc(c.title)}</div>
      <div class="small muted">대사 ${c.lines.length}개 · ${fmtClock(c.pos || 0)}까지 봄</div></div></a>`).join('')}</div>` : ''}`;
  actions.pick = () => $('#sdFile').click();
  $('#sdFile').onchange = async e => {
    const f = e.target.files?.[0];
    if (!f) return;
    $('#sdText').value = await f.text();
    if (!$('#sdTitle').value) $('#sdTitle').value = f.name.replace(/\.\w+$/, '');
  };
  actions.add = async () => {
    const title = $('#sdTitle').value.trim(), raw = $('#sdText').value;
    if (!title) { toast('제목을 적어 주세요'); $('#sdTitle').focus(); return; }
    const lines = parseSideText(raw).map((l, i) => ({ id: i + 1, ...l }));
    if (raw.trim() && !lines.length) { toast('넣은 글에서 대사를 찾지 못했어요'); return; }
    const url = findLink($('#sdUrl').value);
    if ($('#sdUrl').value.trim() && !url) { toast('링크는 https://로 시작해야 해요'); $('#sdUrl').focus(); return; }
    const show = { id: uid(), title, url, created: Date.now(), timed: !lines.length || lines[0].s != null, lines, anchors: [], pos: 0 };
    await db.put('kv', [show, ...await sideShows()], 'sideShows');
    go('#/side/' + show.id);
  };
}

async function viewSide(sid) {
  const show = (await sideShows()).find(x => x.id === sid);
  if (!show) { go('#/side'); return; }
  setHeader(show.title, { back: true, right: '<button class="btn sm" data-act="link" title="영화 링크">🔗</button> <button class="btn sm" data-act="del">🗑</button>' });
  const RATE = 2.3; // same guess as for videos without timings
  const clock = { on: false, at: show.pos || 0, from: 0 };
  const now = () => clock.at + (clock.on ? (Date.now() - clock.from) / 1000 : 0);
  let cur = -1, lock = null, gone = false, saving = Promise.resolve();
  const save = () => (saving = saving.then(async () => {
    const list = await sideShows();
    const k = list.findIndex(x => x.id === sid);
    if (k >= 0) { list[k] = show; await db.put('kv', list, 'sideShows'); }
  }).catch(e => toast('저장하지 못했어요: ' + e.message, 4000)));

  view.innerHTML = `
    <div class="player">
      <div class="row between"><button class="btn sm" data-act="setTime" title="영화 시간에 맞추기">🕒 <b id="sdClock"></b></button>
        <span class="row" style="gap:6px"><button class="btn sm" data-act="skip" data-d="-10">−10</button><button class="btn sm" data-act="skip" data-d="-1">−1</button>
        <button class="btn primary" data-act="toggle" id="sdPlay"></button>
        <button class="btn sm" data-act="skip" data-d="1">+1</button><button class="btn sm" data-act="skip" data-d="10">+10</button></span></div>
      <div class="row" style="margin-top:8px;gap:6px;flex-wrap:nowrap">${show.timed ? '<button class="btn soft small grow" data-act="note">✍️ 방금 들은 대사 적기</button>' : ''}<span id="sdOpen"></span></div>
    </div>
    <div class="script" id="sdList"></div>`;

  // lines without times: words spread evenly between the lines the user tapped (show.anchors = [{ id, t }])
  let cum = [];
  const weigh = () => { let w = 0; cum = show.lines.map(l => { const x = w; w += words(clean(l.text)).length + 2; return x; }); };
  function lineAt(t) {
    let k = -1;
    if (show.timed) { show.lines.forEach((l, i) => { if (l.s <= t + 0.05) k = i; }); return k; }
    if (!show.lines.length) return -1;
    const p = show.anchors.map(a => ({ t: a.t, w: cum[show.lines.findIndex(l => l.id === a.id)] }));
    let w;
    const n = p.length;
    if (!n) w = t * RATE;
    else if (t <= p[0].t) w = p[0].w - (p[0].t - t) * RATE;
    else if (t >= p[n - 1].t) w = p[n - 1].w + (t - p[n - 1].t) * RATE;
    else { const j = p.findIndex(x => x.t > t), a = p[j - 1], b = p[j]; w = a.w + (b.w - a.w) * (t - a.t) / (b.t - a.t); }
    k = 0;
    while (k + 1 < cum.length && cum[k + 1] <= w + 1e-6) k++;
    return k;
  }
  function render() {
    weigh();
    $('#sdList').innerHTML = show.lines.length ? show.lines.map((l, i) => `<div class="ln" data-act="line" data-i="${i}">${l.s != null ? `<span class="small muted">${fmtClock(l.s)}</span> ` : ''}${l.sp ? `<span class="sp ${spClass(l.sp)}">${esc(l.sp)}</span>` : ''}<span class="tx">${fmtLine(l.text)}</span>${l.ko ? `<span class="ko">${esc(l.ko)}</span>` : ''}</div>`).join('')
      : `<div class="empty small">1. 영화를 틀면서 ▶를 누르세요.<br>2. 연습하고 싶은 대사가 나오면 <b>✍️ 방금 들은 대사 적기</b>를 누르고 영화를 멈추세요.<br>3. 적은 대사를 눌러 듣기·녹음으로 연습하세요.</div>`;
    cur = -1; tick(false);
  }
  function tick(scroll = true) {
    const t = now();
    $('#sdClock').textContent = fmtClock(t);
    const k = lineAt(t);
    if (k === cur) return;
    cur = k;
    $$('#sdList .ln.cur').forEach(x => x.classList.remove('cur'));
    const el = $(`#sdList .ln[data-i="${k}"]`);
    if (el) { el.classList.add('cur'); if (scroll && $('#sheet').hidden) scrollToVisible(el, $('.player')); }
  }
  function setClock(t) { clock.at = Math.max(0, t); clock.from = Date.now(); show.pos = clock.at; tick(); }
  async function run(on) {
    clock.at = now(); clock.from = Date.now(); clock.on = on;
    $('#sdPlay').textContent = on ? '⏸ 멈춤' : '▶ 시작';
    show.pos = clock.at; save();
    try { // keep the phone awake while following
      if (on) { const l = await navigator.wakeLock?.request('screen'); if (gone || !clock.on) l?.release(); else lock = l; } else { await lock?.release(); lock = null; }
    } catch { /* not supported */ }
  }
  function drawLink() {
    const f = show.url && filmLink(show.url);
    $('#sdOpen').innerHTML = f ? `<a class="btn small" style="white-space:nowrap" href="${esc(f.href)}"${f.app ? '' : ' target="_blank" rel="noopener"'}>${f.label}</a>` : '';
  }
  actions.link = () => openSheet(`<h3 style="margin-top:0">🔗 영화 링크</h3>
    <p class="small muted">디즈니+에서 영화 화면의 <b>공유 → 링크 복사</b>를 한 뒤 붙여 넣어 주세요. 비워 두면 버튼이 사라져요.</p>
    <input type="text" id="sdUrl2" value="${esc(show.url || '')}" placeholder="https://www.disneyplus.com/..." autocomplete="off">
    <button class="btn primary block" data-act="ok" style="margin-top:10px">저장</button>`, {
    ok: () => {
      const raw = $('#sdUrl2').value.trim(), url = findLink(raw);
      if (raw && !url) { toast('링크는 https://로 시작해야 해요'); return; }
      show.url = url; save(); drawLink(); closeSheet();
    },
  });
  actions.toggle = () => run(!clock.on);
  actions.skip = el => { setClock(now() + Number(el.dataset.d)); save(); };
  actions.setTime = () => openSheet(`<h3 style="margin-top:0">🕒 영화 시간에 맞추기</h3>
    <p class="small muted">영화 화면에 보이는 시간을 적어 주세요. 예: 12:30 또는 1:05:20</p>
    <input type="text" id="sdT" inputmode="text" value="${fmtClock(show.left && show.total ? show.total - now() : now())}">
    <label class="small" style="display:block;margin-top:10px"><input type="checkbox" id="sdLeft" ${show.left ? 'checked' : ''}> 남은 시간이에요 (디즈니+처럼 숫자가 줄어드는 경우)</label>
    <label class="field" id="sdTotBox" style="margin-top:8px"${show.left ? '' : ' hidden'}><span>영화 맨 처음에 보이는 전체 시간</span><input type="text" id="sdTot" placeholder="예: 1:46:41" value="${show.total ? fmtClock(show.total) : ''}"></label>
    <button class="btn primary block" data-act="ok" style="margin-top:10px">맞추기</button>`, {
    ok: () => {
      const sec = v => (/^\d+(:[0-5]?\d){1,2}$/.test(v.trim()) ? v.trim().split(':').reduce((a, x) => a * 60 + Number(x), 0) : null);
      const t = sec($('#sdT').value), left = $('#sdLeft').checked, total = sec($('#sdTot').value);
      if (t == null || (left && total == null)) { toast('12:30처럼 적어 주세요'); return; }
      if (left && t > total) { toast('남은 시간이 전체 시간보다 길어요'); return; }
      show.left = left; if (left) show.total = total;
      setClock(left ? total - t : t); save(); closeSheet();
    },
  });
  // (the sheet is drawn by setTime, so listen on the sheet itself)
  const onLeftBox = e => { if (e.target.id === 'sdLeft') $('#sdTotBox').hidden = !e.target.checked; };
  $('#sheet').addEventListener('change', onLeftBox);
  onLeave(() => $('#sheet').removeEventListener('change', onLeftBox));
  actions.note = () => {
    const at = Math.max(0, Math.floor(now()) - 3), was = clock.on; // heard a moment ago
    if (was) run(false);
    openSheet(`<h3 style="margin-top:0">✍️ 들은 대사 적기 <span class="small muted">${fmtClock(at)}</span></h3>
      <p class="small muted">시계를 멈췄어요. 영화도 멈추고 적으세요. 다시 볼 때 영화와 ▶를 같이 누르면 돼요.</p>
      <input type="text" id="sdSp" placeholder="인물 (선택)" autocomplete="off">
      <textarea id="sdEn" style="margin-top:8px" placeholder="영어 대사"></textarea>
      <button class="btn primary block" data-act="ok" style="margin-top:8px">저장</button>`, {
      ok: async () => {
        const text = $('#sdEn').value.trim();
        if (!text) { toast('영어 대사를 적어 주세요'); return; }
        const l = { id: Math.max(0, ...show.lines.map(x => x.id)) + 1, s: at, sp: $('#sdSp').value.trim(), text };
        show.lines.push(l);
        show.lines.sort((a, b) => a.s - b.s);
        await save(); closeSheet();
        if (gone) return;
        render(); openLine(l);
      },
    });
    $('#sdEn').focus();
  };
  actions.line = el => {
    const l = show.lines[Number(el.dataset.i)];
    if (!clock.on) { openLine(l); return; }
    // running: "this line is being spoken now"
    const t = now();
    if (show.timed) setClock(l.s);
    else {
      const pos = id => show.lines.findIndex(x => x.id === id), i = pos(l.id);
      show.anchors = [...show.anchors.filter(a => Math.abs(a.t - t) >= 1.5 && (a.t < t ? pos(a.id) < i : pos(a.id) > i)), { id: l.id, t }].sort((a, b) => a.t - b.t);
      tick();
    }
    save();
    toast('📍 여기에 맞췄어요', 1200);
  };
  actions.del = async () => {
    if (!confirm(`"${show.title}"과 적어 둔 대사를 지울까요? (문장장에 저장한 문장은 남아요)`)) return;
    await saving;
    await db.put('kv', (await sideShows()).filter(x => x.id !== sid), 'sideShows');
    go('#/side');
  };

  function openLine(l) {
    const rec = new Recorder(), key = `side:${sid}:${l.id}`, text = clean(l.text);
    sheetCleanup = () => { rec.stop(); stopSpeaking(); };
    const say = rate => speak(text, { speaker: l.sp, rate });
    const draw = async () => {
      const card = await db.get('saved', key);
      openSheet(`
        <div class="small muted">${l.sp ? `<b>${esc(l.sp)}</b> · ` : ''}${l.s != null ? fmtClock(l.s) : ''}</div>
        <div class="sheet-line">${fmtLine(l.text)}</div>
        ${l.ko ? `<div class="ko" style="margin:-6px 0 12px">${esc(l.ko)}</div>` : ''}
        <div class="tools">
          <button class="btn" data-act="say"><b>🔊</b>앱 목소리</button>
          <button class="btn" data-act="slow"><b>🐢</b>느리게</button>
          <button class="btn" data-act="rec"><b>🎙</b>녹음</button>
          <button class="btn" data-act="mine" id="sdMine" ${rec.url ? '' : 'disabled'}><b>🎧</b>내 녹음</button>
          <button class="btn" data-act="card"><b>${card ? '★' : '☆'}</b>${card ? '문장장에 있음' : '문장장에 저장'}</button>
          <button class="btn" data-act="rm"><b>🗑</b>대사 지우기</button>
        </div>
        <p class="small muted">배우 목소리로 다시 들으려면 영화를 ${l.s != null ? `<b>${fmtClock(l.s)}</b>로 ` : ''}되감으세요.</p>
        <label class="field"><span>한글 뜻${canTranslate ? ' (비우고 저장하면 자동 번역)' : ''}</span><input type="text" id="sdKo" value="${esc(l.ko || '')}"></label>
        <button class="btn block" data-act="ko">뜻 저장</button>`, {
        say: () => say(), slow: () => say(0.6),
        rec: async el => {
          if (rec.active) { await rec.stop(); el.classList.remove('rec'); el.innerHTML = '<b>🎙</b>다시 녹음'; if ($('#sdMine')) { $('#sdMine').disabled = false; rec.play(); } db.logActivity('shadow'); return; }
          stopSpeaking();
          try { await rec.start(); } catch (e) { toast('마이크를 쓸 수 없어요: ' + e.message); return; }
          el.classList.add('rec'); el.innerHTML = '<b>⏹</b>녹음 끝';
        },
        mine: () => { stopSpeaking(); rec.play(); },
        card: async () => {
          if (card) await db.del('saved', key);
          else await db.put('saved', newCard({ id: key, en: text, ko: l.ko || '', speaker: l.sp || '' }));
          toast(card ? '문장장에서 뺐어요' : '문장장에 저장했어요'); draw();
        },
        ko: async el => {
          l.ko = $('#sdKo').value.trim();
          if (!l.ko && canTranslate) { busy(el, true, '번역 중…'); try { l.ko = await translateText(text); } catch (e) { toast('번역하지 못했어요: ' + e.message); } }
          await save();
          const c = await db.get('saved', key);
          if (c) { c.ko = l.ko; await db.put('saved', c); }
          if (gone) return;
          render(); draw();
        },
        rm: async () => {
          if (!confirm('이 대사를 지울까요?')) return;
          show.lines = show.lines.filter(x => x !== l); show.anchors = show.anchors.filter(a => a.id !== l.id);
          await save(); closeSheet(); render();
        },
      });
    };
    draw();
  }

  drawLink(); render(); run(false);
  if (cur >= 0) scrollToVisible($(`#sdList .ln[data-i="${cur}"]`), $('.player'));
  const timer = setInterval(() => { if (clock.on) tick(); }, 250);
  onLeave(() => { gone = true; clearInterval(timer); show.pos = now(); clock.on = false; lock?.release?.(); save(); });
}

// ---------------- boot ----------------
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW registration failed', e));
}
if (navigator.storage?.persist) navigator.storage.persist();
db.settings().then(st => document.body.classList.toggle('hide-ko', st.showKo === false));
route();
