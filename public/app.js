'use strict';
/* 워드스냅 — 단어와 학습 기록은 이 기기(localStorage)에만 저장됩니다. */

const LS_KEY = 'wordsnap.v1';
const CODE_KEY = 'wordsnap.code';
const INTERVALS = [0, 1, 3, 7, 14, 30]; // 칸(box)별 다음 복습까지 일수
const SESSION_MAX = 20;                 // '오늘 복습 모아 풀기' 한 번에 최대 단어 수
const XP_PER_LEVEL = 150;
const DATA_VERSION = 2;                 // 2: 단어장 폴더(날짜-숫자) 도입

// 서버가 app.js를 내보낼 때 아래 자리표시자를 실제 버전으로 바꿔 준다(파일을 그냥 열면 '개발용')
const APP_VERSION = '__APP_VERSION__';
const IS_DEV_BUILD = APP_VERSION.startsWith('__');
window.WORDSNAP_VERSION = APP_VERSION;

/* ---------- 도우미 (load()보다 먼저 정의) ---------- */
const fmt = (d) => d.toLocaleDateString('sv-SE');
const today = () => fmt(new Date());
function addDays(day, n) {
  const d = new Date(day + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return fmt(d);
}
const DATE_RE = /^\d{4}-\d\d-\d\d$/;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(16).slice(2));
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const norm = (s) => s.trim().toLowerCase();

/* ---------- 저장소 ---------- */
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } },
};

/* ---------- 단어장 폴더: 이름은 '날짜-숫자' (예: 2026-12-02-1) ---------- */
const folderNum = (name) => { const m = /-(\d+)$/.exec(name); return m ? +m[1] : 0; };
function nextFolderName(folders, date) {
  const nums = folders.filter((f) => f.name.startsWith(date + '-')).map((f) => folderNum(f.name));
  return `${date}-${Math.max(0, ...nums) + 1}`; // 지운 번호를 다시 쓰지 않도록 가장 큰 번호 + 1
}

const emptyData = () => ({ version: DATA_VERSION, folders: [], words: [], stats: { xp: 0, days: {}, goals: {}, badges: [], goal: 10 } });

// 이전 버전(폴더 없음)의 데이터를 '추가한 날짜'별 폴더로 정리한다. 단어의 학습 기록(box·due 등)은 그대로 둔다.
function migrate(d) {
  d.stats = Object.assign({ xp: 0, days: {}, goals: {}, badges: [], goal: 10 }, d.stats || {});
  d.words = d.words.filter((w) => w && typeof w.en === 'string' && typeof w.ko === 'string');
  d.folders = Array.isArray(d.folders) ? d.folders.filter((f) => f && typeof f.id === 'string' && typeof f.name === 'string') : [];
  const known = new Set(d.folders.map((f) => f.id));
  const byDate = new Map();
  for (const w of d.words) {
    if (!w.id) w.id = uid();
    w.box = Math.max(0, Math.min(5, +w.box || 0));
    w.due = DATE_RE.test(w.due) ? w.due : today();
    w.right = +w.right || 0; w.wrong = +w.wrong || 0;
    if (!DATE_RE.test(w.added)) w.added = today();
    if (w.folderId && known.has(w.folderId)) continue;
    let f = byDate.get(w.added);
    if (!f) {
      f = { id: uid(), name: nextFolderName(d.folders, w.added), date: w.added, created: Date.parse(w.added + 'T00:00:00') || Date.now() };
      d.folders.push(f); byDate.set(w.added, f);
    }
    w.folderId = f.id;
  }
  d.version = DATA_VERSION;
  return d;
}

let loadNotice = '';
function load() {
  const raw = store.get(LS_KEY);
  if (raw) {
    try {
      const d = JSON.parse(raw);
      if (d && Array.isArray(d.words)) {
        const old = d.version !== DATA_VERSION;
        const had = Array.isArray(d.folders) ? d.folders.length : 0;
        migrate(d);
        if (old && d.words.length) loadNotice = `기존 단어를 날짜별 폴더 ${d.folders.length - had}개로 정리했어요.`;
        if (old) store.set(LS_KEY, JSON.stringify(d));
        return d;
      }
    } catch {}
    // 읽을 수 없는 저장값: 다음 저장이 원본을 덮어쓰기 전에 따로 보관해 둔다
    store.set(LS_KEY + '.corrupt', raw);
    loadNotice = '저장된 데이터를 읽지 못해 원본을 따로 보관했어요.';
  }
  return emptyData();
}
let S = load();
const save = () => { store.set(LS_KEY, JSON.stringify(S)); scheduleBackup(); };
try { navigator.storage?.persist?.(); } catch {}

const folderById = (id) => S.folders.find((f) => f.id === id);
const folderWords = (id) => S.words.filter((w) => w.folderId === id);
const sortedFolders = () => [...S.folders].sort((a, b) => b.name.slice(0, 10).localeCompare(a.name.slice(0, 10)) || folderNum(b.name) - folderNum(a.name));
function createFolder(date = today()) {
  const f = { id: uid(), name: nextFolderName(S.folders, date), date, created: Date.now() };
  S.folders.push(f);
  return f;
}

let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

function speak(text) {
  try {
    if (!('speechSynthesis' in window)) return toast('이 기기에서는 발음 재생을 지원하지 않습니다.');
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US'; u.rate = 0.9;
    speechSynthesis.speak(u);
  } catch {}
}

/* ---------- 학습 상태 ---------- */
const isDue = (w) => w.due <= today();
const dueWords = () => S.words.filter(isDue);
const masteredCount = () => S.words.filter((w) => w.box >= 4).length;
const todayCount = () => S.stats.days[today()] || 0;
const level = () => 1 + Math.floor(S.stats.xp / XP_PER_LEVEL);
const canQuiz = () => new Set(S.words.map((w) => w.ko)).size >= 4; // 4지선다는 뜻이 서로 다른 단어가 4개 이상 필요

function streak() {
  // 그날의 목표로 판단한다(목표를 바꿔도 지난 기록이 달라지지 않도록). 기록이 없으면 현재 목표.
  const met = (d) => (S.stats.days[d] || 0) >= (S.stats.goals[d] ?? S.stats.goal);
  let d = today(), n = 0;
  if (!met(d)) d = addDays(d, -1);
  while (met(d)) { n++; d = addDays(d, -1); }
  return n;
}

const BADGES = [
  { id: 'first', ic: '📸', name: '첫 단어장', desc: '단어 저장하기', ok: () => S.words.length >= 1 },
  { id: 'goal', ic: '🎯', name: '오늘 목표 달성', desc: '하루 목표 채우기', ok: () => Object.values(S.stats.days).some((n) => n >= S.stats.goal) },
  { id: 'streak3', ic: '🔥', name: '3일 연속', desc: '3일 연속 목표 달성', ok: () => streak() >= 3 },
  { id: 'streak7', ic: '🏅', name: '7일 연속', desc: '7일 연속 목표 달성', ok: () => streak() >= 7 },
  { id: 'words50', ic: '📚', name: '단어 50개', desc: '단어 50개 모으기', ok: () => S.words.length >= 50 },
  { id: 'master20', ic: '🧠', name: '마스터 20', desc: '완전히 외운 단어 20개', ok: () => masteredCount() >= 20 },
];
function checkBadges() {
  for (const b of BADGES) {
    if (!S.stats.badges.includes(b.id) && b.ok()) {
      S.stats.badges.push(b.id);
      toast(`${b.ic} 배지 획득! ${b.name}`);
    }
  }
}

/* ---------- 화면 상태 ---------- */
let view = 'home';
let scan = { phase: 'pick', items: [], preview: '', err: '', remaining: null, dest: 'new' };
const newScan = (extra = {}) => ({ phase: 'pick', items: [], preview: '', err: '', remaining: scan.remaining, dest: 'new', ...extra });
let wordQuery = '';
let openFolder = null;      // 단어장 탭에서 열어 둔 폴더 id
let hide = 'none';          // 외우기 화면: 'none' | 'ko'(뜻 가리기) | 'en'(영어 가리기)
const revealed = new Set(); // 가려진 칸 중 눌러서 확인한 칸 ("단어id:en|ko")
let study = null;           // 진행 중인 학습 세션

const ICONS = {
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  scan: '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="3.5"/>',
  study: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M8 10h8M8 14h5"/>',
  words: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19 12a7 7 0 0 0-.1-1.2l2-1.5-2-3.4-2.3.9a7 7 0 0 0-2-1.2L14.2 3h-4l-.4 2.6a7 7 0 0 0-2 1.2l-2.3-.9-2 3.4 2 1.5A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.5 2 3.4 2.3-.9c.6.5 1.3.9 2 1.2l.4 2.6h4l.4-2.6c.7-.3 1.4-.7 2-1.2l2.3.9 2-3.4-2-1.5c.1-.4.1-.8.1-1.2z"/>',
};
const TABS = [['home', '홈'], ['scan', '촬영'], ['study', '학습'], ['words', '단어장'], ['settings', '설정']];

function renderTabs() {
  document.getElementById('tabs').innerHTML = '<div class="inner">' + TABS.map(([id, label]) =>
    `<button data-go="${id}" ${view === id ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24">${ICONS[id]}</svg>${label}</button>`).join('') + '</div>';
}

/* ---------- 폴더 카드 (홈·학습·단어장 공통) ---------- */
function folderCardHtml(f, openable) {
  const ws = folderWords(f.id), n = ws.length;
  const due = ws.filter(isDue).length, mastered = ws.filter((w) => w.box >= 4).length;
  return `<div class="card folder" ${openable ? `data-open="${f.id}" role="button" tabindex="0"` : ''}>
    <div class="fhead"><b>${esc(f.name)}</b><span class="sub">${n}개</span></div>
    <div class="bar"><i style="width:${n ? (mastered / n) * 100 : 0}%"></i></div>
    <p class="sub" style="margin:6px 0 10px">외운 단어 ${mastered}/${n} · 오늘 복습 ${due}개</p>
    <div class="row">
      <button class="btn small" data-start="flash" data-folder="${f.id}" ${n ? '' : 'disabled'}>플립카드</button>
      <button class="btn small" data-start="quiz" data-folder="${f.id}" ${n ? '' : 'disabled'}>4지선다</button>
    </div></div>`;
}

/* ---------- 홈 ---------- */
function homeView() {
  const goal = S.stats.goal, done = Math.min(todayCount(), goal);
  const pct = Math.round((done / goal) * 100);
  const lv = level(), inLv = S.stats.xp % XP_PER_LEVEL;
  const due = dueWords().length;
  const recent = sortedFolders()[0];
  const msg = S.words.length === 0
    ? '프린트를 촬영해서 첫 단어장을 만들어 봐요.'
    : done >= goal ? '오늘 목표 달성! 대단해요 🎉' : `오늘 ${goal - done}개만 더 외우면 목표 달성!`;
  return `
    <div class="card hero">
      <div class="ring" style="--p:${pct}"><div><div><b>${done}</b><br><span>/ ${goal}</span></div></div></div>
      <div><h1>오늘의 목표</h1><p class="sub">${msg}</p></div>
    </div>
    <div class="stats">
      <div class="stat flame"><b>🔥 ${streak()}</b><span>연속 학습일</span></div>
      <div class="stat"><b>${due}</b><span>오늘 복습할 단어</span></div>
      <div class="stat"><b>${S.words.length}</b><span>내 단어</span></div>
    </div>
    <div class="card">
      <div style="display:flex;justify-content:space-between"><b>레벨 ${lv}</b><span class="sub">${S.stats.xp} 점</span></div>
      <div class="bar"><i style="width:${(inLv / XP_PER_LEVEL) * 100}%"></i></div>
      <p class="sub" style="margin:8px 0 0">다음 레벨까지 ${XP_PER_LEVEL - inLv}점</p>
    </div>
    <div class="row" style="margin-bottom:6px">
      <button class="btn primary" data-go="study">학습 시작</button>
      <button class="btn" data-go="scan">📷 프린트 촬영</button>
    </div>
    ${recent ? `<h2>최근 단어장</h2>${folderCardHtml(recent, false)}` : ''}
    <h2>배지</h2>
    <div class="badges">${BADGES.map((b) => `
      <div class="badge ${S.stats.badges.includes(b.id) ? 'on' : ''}"><div class="ic">${b.ic}</div><b>${b.name}</b><small>${b.desc}</small></div>`).join('')}
    </div>`;
}

/* ---------- 촬영 ---------- */
function scanView() {
  const code = store.get(CODE_KEY);
  if (scan.phase === 'loading') {
    return `<h1>단어 읽는 중…</h1><div class="card" style="text-align:center">
      ${scan.preview ? `<img class="preview" src="${scan.preview}" alt="촬영한 프린트">` : ''}
      <div class="spinner"></div><p class="sub">AI가 단어와 뜻을 정리하고 있어요. 10~20초 걸릴 수 있어요.</p></div>`;
  }
  if (scan.phase === 'review') {
    const rows = scan.items.map((it, i) => `
      <div class="entry">
        <input data-i="${i}" data-f="en" value="${esc(it.en)}" placeholder="영어" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="영어 단어">
        <input data-i="${i}" data-f="ko" value="${esc(it.ko)}" placeholder="뜻" class="${it.ko.trim() ? '' : 'empty'}" aria-label="뜻">
        <button class="x" data-del="${i}" aria-label="삭제">×</button>
      </div>`).join('');
    const dest = folderById(scan.dest) ? scan.dest : 'new';
    return `<h1>확인하고 저장하세요</h1>
      <p class="sub">틀린 글자는 눌러서 고치고, 필요 없는 줄은 ×로 지워요. 뜻이 빈 줄(빨간색)은 채워야 저장돼요.</p>
      ${scan.err ? `<div class="notice">${esc(scan.err)}</div>` : ''}
      <label class="sub" for="dest" style="display:block;margin-bottom:4px">저장할 단어장</label>
      <select id="dest" class="field" style="margin-bottom:12px">
        <option value="new" ${dest === 'new' ? 'selected' : ''}>새 단어장 만들기 (${nextFolderName(S.folders, today())})</option>
        ${sortedFolders().map((f) => `<option value="${f.id}" ${dest === f.id ? 'selected' : ''}>${esc(f.name)}에 추가 (${folderWords(f.id).length}개)</option>`).join('')}
      </select>
      ${scan.items.length ? `<div class="card" style="padding:12px">${rows}</div>` : '<div class="empty-state">단어를 찾지 못했어요.<br>더 가까이, 밝게 다시 찍어 보세요.</div>'}
      <button class="link" data-act="add-row">+ 줄 추가</button>
      <div class="row" style="margin-top:10px">
        <button class="btn" data-act="scan-reset">다시 찍기</button>
        <button class="btn primary" data-act="scan-save" ${scan.items.length ? '' : 'disabled'}>${scan.items.length}개 저장</button>
      </div>`;
  }
  return `<h1>프린트 촬영</h1>
    ${!code ? '<div class="notice info">먼저 <button class="link" data-go="settings">설정</button>에서 접속 코드를 입력해 주세요.</div>' : ''}
    ${scan.err ? `<div class="notice">${esc(scan.err)}</div>` : ''}
    <label class="drop">
      <svg viewBox="0 0 24 24">${ICONS.scan}</svg>
      <span>눌러서 단어 프린트 촬영하기</span>
      <input id="file" type="file" accept="image/*" capture="environment" class="hidden">
    </label>
    <label class="btn block" style="margin-top:10px;cursor:pointer">🖼️ 앨범에서 사진 고르기
      <input id="file-album" type="file" accept="image/*" class="hidden">
    </label>
    <div class="card" style="margin-top:14px">
      <b>잘 인식되는 요령</b>
      <p class="sub" style="margin:6px 0 0">• 프린트를 평평하게 두고 위에서 찍어요<br>• 그림자가 지지 않게 밝은 곳에서 찍어요<br>• 한 번에 30개 안팎으로 나눠 찍으면 더 정확해요<br>• 저장할 때 새 단어장을 만들거나, 같은 프린트의 앞 단어장에 이어 붙일 수 있어요</p>
    </div>
    ${scan.remaining !== null ? `<p class="sub" style="text-align:center">오늘 남은 변환 횟수: ${scan.remaining}장</p>` : ''}
    <button class="link" data-act="manual">단어 직접 입력하기</button>`;
}

function resizeImage(file, max = 1800) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * r); c.height = Math.round(img.naturalHeight * r);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('사진을 열 수 없습니다.')); };
    img.src = url;
  });
}

async function handleFile(file) {
  const code = store.get(CODE_KEY);
  if (!code) { scan.err = '접속 코드를 먼저 입력해 주세요.'; return render(); }
  scan = newScan({ phase: 'loading' });
  render();
  try {
    const dataUrl = await resizeImage(file);
    scan.preview = dataUrl; render();
    const res = await fetch('/api/extract', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-access-code': code },
      body: JSON.stringify({ image: dataUrl }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || '변환에 실패했습니다.');
    scan = newScan({ phase: 'review', items: data.entries, remaining: data.remaining });
  } catch (e) {
    scan = newScan({ err: e.message || '변환에 실패했습니다.' });
  }
  render();
}

function saveScanned() {
  const rows = scan.items.map((i) => ({ en: i.en.trim(), ko: i.ko.trim() })).filter((i) => i.en);
  if (!rows.length) { scan.err = '저장할 단어가 없어요. 영어 단어와 뜻을 입력해 주세요.'; return render(); }
  if (rows.some((r) => !r.ko)) { scan.err = '뜻이 비어 있는 줄이 있어요. 채우거나 ×로 지워 주세요.'; return render(); }

  let f = scan.dest !== 'new' ? folderById(scan.dest) : null;
  // 같은 폴더 안에서만 중복을 걸러낸다(다른 날 폴더에 같은 단어가 있어도 오늘 폴더에는 들어간다)
  const have = new Set(f ? folderWords(f.id).map((w) => norm(w.en)) : []);
  const add = []; let skipped = 0;
  for (const r of rows) {
    if (have.has(norm(r.en))) { skipped++; continue; }
    have.add(norm(r.en)); add.push(r);
  }
  if (!add.length) { scan.err = '이 단어장에 이미 있는 단어예요. 다른 단어장을 고르거나 새 단어장으로 저장해 주세요.'; return render(); }

  if (!f) f = createFolder();
  for (const r of add) S.words.push({ id: uid(), folderId: f.id, en: r.en, ko: r.ko, box: 0, due: today(), added: today(), right: 0, wrong: 0 });
  save(); checkBadges(); save();
  toast(`${f.name} 단어장에 ${add.length}개 저장${skipped ? ` (중복 ${skipped}개 제외)` : ''}`);
  scan = newScan();
  view = 'words'; openFolder = f.id; hide = 'none'; revealed.clear();
  render(); window.scrollTo(0, 0);
}

/* ---------- 단어장 ---------- */
function wordRowHtml(w, tag) {
  const cell = (side, text) => hide === side && !revealed.has(`${w.id}:${side}`)
    ? `<button class="cover" data-reveal="${w.id}:${side}">탭해서 보기</button>`
    : `<span ${hide === side ? `data-reveal="${w.id}:${side}"` : ''}>${esc(text)}</span>`;
  return `<div class="word">
      <button class="icon-btn" data-say="${esc(w.en)}" aria-label="발음 듣기 ${esc(w.en)}">🔊</button>
      <div class="t"><div class="w-en">${cell('en', w.en)}${tag ? `<small class="tag">${esc(tag)}</small>` : ''}</div><div class="w-ko">${cell('ko', w.ko)}</div></div>
      <div class="dots" title="암기 단계">${[1, 2, 3, 4].map((n) => `<i class="${w.box >= n ? 'on' : ''}"></i>`).join('')}</div>
      <button class="x" data-rm="${w.id}" aria-label="삭제">×</button>
    </div>`;
}

function wordsView() {
  if (!S.words.length && !S.folders.length) return `<h1>단어장</h1><div class="empty-state"><div class="big">📖</div><p>아직 단어가 없어요.<br>프린트를 촬영해서 단어를 모아 보세요.</p><button class="btn primary" data-go="scan">촬영하러 가기</button></div>`;
  if (openFolder) {
    const f = folderById(openFolder);
    if (f) return folderView(f);
    openFolder = null;
  }
  return `<h1>단어장 <span class="sub">(폴더 ${S.folders.length}개 · 단어 ${S.words.length}개)</span></h1>
    <input class="field" id="q" placeholder="전체 단어 검색" value="${esc(wordQuery)}" style="margin-bottom:12px" autocapitalize="off">
    <div id="wlist">${wordListHtml()}</div>`;
}

// 검색 중에는 목록만 다시 그린다(검색창을 다시 만들면 한글 조합 입력이 깨짐)
function wordListHtml() {
  const q = wordQuery.trim();
  if (!q) return sortedFolders().map((f) => folderCardHtml(f, true)).join('');
  const nq = norm(q);
  const hits = S.words.filter((w) => norm(w.en).includes(nq) || w.ko.includes(q));
  return hits.length
    ? `<div class="card" style="padding:4px 16px">${hits.map((w) => wordRowHtml(w, folderById(w.folderId)?.name)).join('')}</div>`
    : '<p class="sub" style="padding:14px 0">검색 결과가 없어요.</p>';
}

function folderView(f) {
  const ws = folderWords(f.id);
  const off = ws.length ? '' : 'disabled';
  return `<button class="link back" data-act="back-folders">← 단어장</button>
    <h1>${esc(f.name)} <span class="sub">(${ws.length}개)</span></h1>
    <div class="row" style="margin-bottom:14px">
      <button class="btn primary" data-start="flash" data-folder="${f.id}" ${off}>플립카드</button>
      <button class="btn primary" data-start="quiz" data-folder="${f.id}" ${off}>4지선다</button>
    </div>
    <div class="seg" role="group" aria-label="가리기">${[['none', '모두 보기'], ['ko', '뜻 가리기'], ['en', '영어 가리기']].map(([k, l]) =>
      `<button data-hide="${k}" aria-pressed="${hide === k}">${l}</button>`).join('')}</div>
    <p class="sub">${hide === 'none' ? '단어를 보면서 외워요. 다 외웠다면 가리기로 스스로 확인해 보세요.' : '가려진 칸을 눌러 확인하며 외워요. 다시 누르면 가려져요.'}</p>
    <div class="card" style="padding:4px 16px">${ws.map((w) => wordRowHtml(w)).join('') || '<p class="sub" style="padding:14px 0">단어가 없어요.</p>'}</div>
    <button class="btn bad small" data-act="del-folder" style="margin-top:6px">이 단어장 삭제</button>`;
}

/* ---------- 학습 ---------- */
function startStudy(mode, scope, onlyIds, keepFrom = false) {
  let words;
  if (onlyIds) words = onlyIds.map((id) => S.words.find((w) => w.id === id)).filter(Boolean);
  else if (scope === 'due') words = shuffle(dueWords()).slice(0, SESSION_MAX);
  else words = shuffle(folderWords(scope));
  if (!words.length) return toast('학습할 단어가 없어요.');
  if (mode === 'quiz' && !canQuiz()) { mode = 'flash'; toast('4지선다는 뜻이 다른 단어가 4개 이상 있어야 해요. 플립카드로 진행해요.'); }
  const prev = keepFrom ? study : null; // '다시 풀기'일 때만 돌아갈 곳을 이어받는다
  study = {
    mode, scope, title: scope === 'due' ? '오늘 복습 모아 풀기' : (folderById(scope)?.name || ''),
    from: prev ? prev.from : view, fromFolder: prev ? prev.fromFolder : openFolder,   // 끝나면 돌아갈 곳
    queue: words.map((w) => w.id), idx: 0, correct: 0, seen: new Set(), wrongIds: new Set(),
    flipped: false, picked: null, opts: null, xp: 0, retried: new Set(),
  };
  view = 'study';
  render(); window.scrollTo(0, 0);
}

function leaveStudy() {
  const s = study; study = null;
  view = s?.from || 'study';
  openFolder = view === 'words' ? (s.fromFolder || null) : openFolder;
  render(); window.scrollTo(0, 0);
}

function answer(ok) {
  const id = study.queue[study.idx];
  const w = S.words.find((x) => x.id === id);
  const first = !study.seen.has(id);
  study.seen.add(id);
  if (first) {
    // 복습일이 된 단어만 단계를 올린다. 이미 복습한 단어를 다시 맞혀도 복습 일정은 유지한다.
    if (ok) { if (isDue(w)) { w.box = Math.min(5, w.box + 1); w.due = addDays(today(), INTERVALS[w.box]); } w.right++; study.correct++; }
    else { w.box = 0; w.due = today(); w.wrong++; study.wrongIds.add(id); }
    S.stats.days[today()] = todayCount() + 1;
    S.stats.goals[today()] = S.stats.goal;
    if (!ok && !study.retried.has(id)) { study.retried.add(id); study.queue.push(id); }
  }
  const gain = ok ? (first ? 10 : 3) : 0;
  S.stats.xp += gain; study.xp += gain;
  const before = todayCount();
  save();
  if (first && before === S.stats.goal) toast('🎯 오늘 목표 달성!');
  checkBadges(); save();
  study.idx++; study.flipped = false; study.picked = null; study.opts = null;
  render();
}

// 보기: 같은 단어장의 다른 뜻을 먼저 쓰고, 모자라면 다른 단어장에서 채운다
function quizOptions(w) {
  const others = S.words.filter((x) => x.id !== w.id && x.ko !== w.ko);
  const pool = [...shuffle(others.filter((x) => x.folderId === w.folderId)), ...shuffle(others.filter((x) => x.folderId !== w.folderId))];
  const kos = [];
  for (const o of pool) { if (!kos.includes(o.ko)) kos.push(o.ko); if (kos.length === 3) break; }
  return shuffle([w.ko, ...kos]);
}

function studyView() {
  if (!study) {
    if (!S.words.length) return `<h1>학습</h1><div class="empty-state"><div class="big">📷</div><p>학습할 단어가 없어요.<br>먼저 프린트를 촬영해 주세요.</p><button class="btn primary" data-go="scan">촬영하러 가기</button></div>`;
    const due = dueWords().length;
    return `<h1>학습</h1>
      <p class="sub">공부할 단어장을 고르세요. 고른 단어장의 단어만 풀어요.</p>
      ${sortedFolders().map((f) => folderCardHtml(f, false)).join('')}
      <h2>오늘 복습 모아 풀기</h2>
      <div class="card">
        <p class="sub" style="margin:0 0 6px">복습 날짜가 된 단어를 단어장 구분 없이 최대 ${SESSION_MAX}개 풀어요.</p>
        <div style="font-size:32px;font-weight:800;text-align:center;margin-bottom:8px">${due}<span style="font-size:16px">개</span></div>
        <div class="row">
          <button class="btn small" data-start="flash" data-folder="due" ${due ? '' : 'disabled'}>플립카드</button>
          <button class="btn small" data-start="quiz" data-folder="due" ${due ? '' : 'disabled'}>4지선다</button>
        </div>
      </div>
      <p class="sub">틀린 단어는 오늘 다시 나오고, 맞힌 단어는 1일 → 3일 → 7일 → 14일 → 30일 뒤에 복습할 단어로 돌아와요.</p>`;
  }
  if (study.idx >= study.queue.length) {
    const first = study.seen.size;
    const wrong = [...study.wrongIds].filter((id) => S.words.some((w) => w.id === id));
    const backLabel = study.from === 'words' ? '단어장으로' : study.from === 'home' ? '홈으로' : '학습 목록으로';
    return `<div class="card result"><div class="big">${study.correct === first ? '🏆' : '👏'}</div>
      <h1>학습 완료!</h1>
      <p class="sub" style="margin:0 0 8px">${esc(study.title)} · ${study.mode === 'quiz' ? '4지선다' : '플립카드'}</p>
      <p>${first}개 중 <b>${study.correct}개</b> 정답 · <b>+${study.xp}점</b></p>
      <p class="sub">🔥 연속 ${streak()}일 · 오늘 ${todayCount()}/${S.stats.goal}</p>
      <div class="stack">
        ${wrong.length ? `<button class="btn primary block" data-act="retry-wrong">틀린 단어만 다시 (${wrong.length}개)</button>` : ''}
        <button class="btn block" data-act="restart">처음부터 다시</button>
        <button class="btn block" data-act="leave-study">${backLabel}</button>
      </div></div>`;
  }
  const w = S.words.find((x) => x.id === study.queue[study.idx]);
  const head = `<div class="progress"><div class="bar"><i style="width:${(study.idx / study.queue.length) * 100}%"></i></div><small>${study.idx + 1}/${study.queue.length}</small><button class="x" data-act="study-quit" aria-label="그만하기">×</button></div>
    <p class="sub study-title">${esc(study.title)}</p>`;

  if (study.mode === 'quiz' && canQuiz()) {
    if (!study.opts) study.opts = quizOptions(w);
    const done = study.picked !== null;
    return head + `<div class="card q-word"><div class="en">${esc(w.en)}</div>
      <button class="icon-btn" data-say="${esc(w.en)}" aria-label="발음 듣기" style="margin-top:8px">🔊</button></div>
      <div class="opts">${study.opts.map((o, i) => `<button class="opt ${done ? (o === w.ko ? 'right' : i === study.picked ? 'wrong' : '') : ''}" data-opt="${i}" ${done ? 'disabled' : ''}>${esc(o)}</button>`).join('')}</div>
      ${done ? `<button class="btn primary block" data-act="next-quiz">다음</button>` : ''}`;
  }
  return head + `<div class="card flash" data-act="flip" role="button" tabindex="0">
      <div class="en">${esc(w.en)}</div>
      <button class="icon-btn" data-say="${esc(w.en)}" aria-label="발음 듣기">🔊</button>
      ${study.flipped ? `<div class="ko">${esc(w.ko)}</div>` : '<div class="hint">카드를 눌러 뜻 보기</div>'}
    </div>
    ${study.flipped ? '<div class="row"><button class="btn bad" data-ans="0">헷갈려요</button><button class="btn good" data-ans="1">알아요</button></div>' : ''}`;
}

/* ---------- 설정 ---------- */
function settingsView() {
  const code = store.get(CODE_KEY) || '';
  return `<h1>설정</h1>
    <div class="card"><b>접속 코드</b>
      <p class="sub">사진 변환 기능을 쓰려면 필요한 코드예요. 처음 한 번만 입력하면 돼요.</p>
      <input class="field" id="code" type="password" placeholder="접속 코드" value="${esc(code)}" autocomplete="off" style="margin-bottom:10px">
      <button class="btn block" data-act="code-save">저장하고 확인</button>
      <p class="sub" id="code-msg" style="margin:8px 0 0"></p></div>
    <div class="card"><b>하루 목표</b>
      <p class="sub">하루에 몇 개의 단어를 학습할까요?</p>
      <div class="row">${[5, 10, 15, 20].map((n) => `<button class="btn ${S.stats.goal === n ? 'primary' : ''}" data-goal="${n}">${n}개</button>`).join('')}</div></div>
    <div class="card" id="srv-card">${serverCardInner()}</div>
    <div class="card" id="bk-card">${backupCardInner()}</div>
    <div class="card"><b>파일로 백업</b>
      <p class="sub">서버 백업과 별개로, 파일로도 저장해 둘 수 있어요. 단어장(폴더)도 함께 저장돼요.</p>
      <div class="row"><button class="btn" data-act="export">내보내기</button>
      <label class="btn" style="cursor:pointer">가져오기<input type="file" id="import" accept="application/json,.json" class="hidden"></label></div></div>
    <div class="card"><b>초기화</b><p class="sub">모든 단어장과 학습 기록을 지워요. 되돌릴 수 없어요.</p>
      <button class="btn bad block" data-act="reset">전체 삭제</button></div>
    <div class="card"><b>앱 정보</b>
      <p class="sub">버전: <b>${IS_DEV_BUILD ? '개발용' : esc(APP_VERSION)}</b>${updateAvailable ? ' · 새 버전이 있어요' : ''}</p>
      <p class="sub">새 기능이 안 보이면 눌러 보세요. 저장된 단어는 그대로 남아요.</p>
      <button class="btn block" data-act="apply-update">앱 새로고침 (최신 버전 받기)</button></div>
    <p class="sub" style="text-align:center">단어와 학습 기록은 이 기기에만 저장되고, 촬영한 사진은 변환 후 저장되지 않아요.</p>`;
}

async function exportData() {
  const name = `wordsnap-${today()}.json`;
  const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' });
  // 아이폰 홈 화면 앱은 다운로드 대신 공유 시트(→ '파일에 저장')를 쓴다
  try {
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: '워드스냅 단어장 백업' });
      return;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return; // 사용자가 공유 창을 닫음
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// 가져온 데이터(이미 migrate된 것)를 지금 단어장에 합친다. 같은 이름의 단어장은 합치고, 단어장 안에서 같은 단어는 건너뛴다.
function mergeData(d) {
  const nameById = new Map(d.folders.map((f) => [f.id, f.name]));
  let n = 0;
  for (const w of d.words) {
    const fname = nameById.get(w.folderId);
    if (!fname) continue;
    let f = S.folders.find((x) => x.name === fname);
    if (!f) {
      f = { id: uid(), name: fname, date: DATE_RE.test(fname.slice(0, 10)) ? fname.slice(0, 10) : today(), created: Date.now() };
      S.folders.push(f);
    }
    if (folderWords(f.id).some((x) => norm(x.en) === norm(w.en))) continue;
    S.words.push({ id: uid(), folderId: f.id, en: w.en, ko: w.ko, box: w.box, due: w.due, added: w.added, right: w.right, wrong: w.wrong });
    n++;
  }
  if (d.stats?.days) {
    for (const [k, v] of Object.entries(d.stats.days)) S.stats.days[k] = Math.max(S.stats.days[k] || 0, +v || 0);
    for (const [k, v] of Object.entries(d.stats.goals || {})) if (S.stats.goals[k] === undefined && +v > 0) S.stats.goals[k] = +v;
    S.stats.xp = Math.max(S.stats.xp, +d.stats.xp || 0);
    for (const b of d.stats.badges || []) if (!S.stats.badges.includes(b)) S.stats.badges.push(b);
  }
  return n;
}

async function importData(file) {
  try {
    const d = migrate(JSON.parse(await file.text())); // 폴더가 없는 옛 백업은 날짜별 폴더로 정리해서 가져온다
    if (!d || !Array.isArray(d.words)) throw new Error();
    const n = mergeData(d);
    save(); checkBadges(); save(); toast(`${n}개를 가져왔어요.`); render();
  } catch { toast('가져올 수 없는 파일이에요.'); }
}

async function verifyCode() {
  const msg = document.getElementById('code-msg');
  const v = document.getElementById('code').value.trim();
  store.set(CODE_KEY, v);
  msg.textContent = '확인 중…';
  try {
    const res = await fetch('/api/status', { headers: { 'x-access-code': v } });
    const d = await res.json();
    if (!res.ok) throw new Error(d.error);
    scan.remaining = d.remaining;
    serverInfo = d; refreshServerCard();
    msg.textContent = d.ai === 'bad'
      ? `⚠️ 접속 코드는 맞지만, 사진 변환용 AI 키에 문제가 있어요${d.aiCode ? ` (오류 ${d.aiCode})` : ''}. 보호자에게 알려 주세요.`
      : `✅ 확인됐어요. 오늘 남은 변환 횟수: ${d.remaining}장`;
    startupSync();                                        // 코드를 넣으면 서버 백업 확인(폰이 비어 있으면 자동 복원)
  } catch (e) {
    msg.textContent = '⚠️ ' + (e.message || '서버에 연결할 수 없어요.');
  }
}

/* ---------- 서버 자동 백업 ---------- */
// 이 기기의 단어장을 서버에 복사해 둔다. 폰의 저장 공간이 지워져도 접속 코드만 다시 입력하면 되살아난다.
//  - 빈 단어장은 절대 올리지 않는다(서버의 좋은 백업을 덮어쓰지 않기 위해)
//  - 다른 기기가 더 최근에 올렸다면 덮어쓰지 않고 사용자가 고르게 한다(rev 번호로 확인)
const SYNC_KEY = 'wordsnap.sync';
const BACKUP_DELAY_MS = 15000;
const RECHECK_MS = 10 * 60 * 1000;
function loadSync() { try { return Object.assign({ rev: 0, lastOk: null, pendingDelete: false }, JSON.parse(store.get(SYNC_KEY) || '{}')); } catch { return { rev: 0, lastOk: null, pendingDelete: false }; } }
let sync = loadSync();
const saveSync = () => store.set(SYNC_KEY, JSON.stringify(sync));
// state: idle | ok | syncing | offline | error | conflict | disabled
const backup = { enabled: null, state: 'idle', meta: null, snaps: [], conflict: null, err: '', dirty: false, pushing: false, again: false, timer: null, lastCheck: 0 };
const hasData = () => S.words.length > 0 || S.folders.length > 0;

async function api(path, { method = 'GET', body, keepalive = false, timeout = 75000 } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout); // 잠든 무료 서버가 깨어나는 시간(50초 이상)을 기다려 준다
  try {
    const res = await fetch(path, {
      method, keepalive, signal: ctl.signal,
      headers: { 'x-access-code': store.get(CODE_KEY) || '', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, json };
  } finally { clearTimeout(t); }
}

function backupChanged() {
  const el = document.getElementById('bk-card');
  if (el && view === 'settings') el.innerHTML = backupCardInner();
}
function setBackup(state, extra = {}) { backup.state = state; Object.assign(backup, extra); backupChanged(); }

function scheduleBackup() {
  backup.dirty = true;
  if (backup.enabled !== true) return;       // 아직 서버 상태를 모르면 확인이 끝난 뒤에 올린다
  clearTimeout(backup.timer);
  backup.timer = setTimeout(() => pushBackup(), BACKUP_DELAY_MS);
}

async function pushBackup({ keepalive = false } = {}) {
  clearTimeout(backup.timer);
  if (backup.enabled !== true || backup.state === 'conflict' || !store.get(CODE_KEY)) return;
  if (!hasData()) return;                    // 빈 단어장은 올리지 않는다
  if (backup.pushing) { backup.again = true; return; }
  backup.pushing = true; backup.dirty = false; setBackup('syncing');
  try {
    const small = JSON.stringify(S).length < 60000; // keepalive 요청은 본문 64KB 제한이 있다
    const r = await api('/api/backup', { method: 'PUT', body: { baseRev: sync.rev, data: S }, keepalive: keepalive && small });
    if (r.ok) {
      sync.rev = r.json.meta.rev; sync.lastOk = r.json.meta.updatedAt; saveSync();
      setBackup('ok', { meta: r.json.meta, err: '' });
    } else if (r.status === 409) {
      setBackup('conflict', { conflict: r.json.meta, dirty: true });
    } else {
      backup.dirty = true;
      setBackup(r.status >= 500 ? 'offline' : 'error', { err: r.json.error || '백업하지 못했어요.' });
      if (r.status >= 500) retrySoon();
    }
  } catch { backup.dirty = true; setBackup('offline'); retrySoon(); }
  finally {
    backup.pushing = false;
    if (backup.again) { backup.again = false; scheduleBackup(); }
  }
}
function retrySoon() { clearTimeout(backup.timer); backup.timer = setTimeout(() => pushBackup(), 60000); }

// 앱을 열 때·접속 코드를 넣을 때: 서버 상태를 보고 올릴지, 되살릴지, 충돌인지 정한다
async function startupSync() {
  backup.lastCheck = Date.now();
  if (!store.get(CODE_KEY)) return backupChanged();
  try {
    if (sync.pendingDelete) { // '전체 삭제' 때 서버 백업을 못 지웠다면 먼저 지운다
      const d = await api('/api/backup', { method: 'DELETE' });
      if (d.ok || d.status === 501) { sync = { rev: 0, lastOk: null, pendingDelete: false }; saveSync(); }
    }
    const r = await api('/api/backup/status');
    if (!r.ok) return setBackup(r.status >= 500 ? 'offline' : 'error', { err: r.json.error || '' });
    if (!r.json.enabled) return setBackup('disabled', { enabled: false });
    backup.enabled = true; backup.snaps = r.json.snaps || [];
    const meta = r.json.meta;
    if (!meta) {                                   // 서버에 백업이 아직 없음
      sync.rev = 0; saveSync();
      setBackup('ok', { meta: null });
      if (hasData()) pushBackup();
      return;
    }
    backup.meta = meta;
    if (!hasData()) return restoreFromServer({ auto: true });          // 폰이 비어 있음 → 자동 복원
    if (sync.rev === meta.rev) { setBackup('ok', { meta }); if (backup.dirty) pushBackup(); return; }
    setBackup('conflict', { conflict: meta });                         // 이 기기와 서버가 서로 다름
  } catch { setBackup('offline'); }
}

async function restoreFromServer({ auto = false, snap = null } = {}) {
  try {
    const r = await api('/api/backup' + (snap ? `?snap=${encodeURIComponent(snap)}` : ''));
    if (r.status === 404) return toast('저장된 백업이 없어요.');
    if (!r.ok) return toast(r.json.error || '복원하지 못했어요.');
    const d = migrate(r.json.data);
    if (!d.words.length && !d.folders.length) return toast('백업이 비어 있어요.');
    if (!auto && hasData() && !confirm(`이 기기의 단어장을 ${snap ? snap + ' 날짜의 ' : ''}서버 백업(단어 ${d.words.length}개)으로 바꿀까요? 지금 이 기기의 내용은 사라져요.`)) return;
    S = d; study = null; openFolder = null;
    store.set(LS_KEY, JSON.stringify(S));
    const latest = snap ? (backup.meta?.rev ?? 0) : r.json.rev;      // 날짜 사본을 되살리면, 서버 최신 번호를 기준으로 이어서 올린다
    sync.rev = latest; sync.lastOk = snap ? sync.lastOk : r.json.updatedAt; saveSync();
    backup.dirty = false; backup.conflict = null;
    setBackup('ok', { meta: snap ? backup.meta : { rev: r.json.rev, updatedAt: r.json.updatedAt, words: d.words.length, folders: d.folders.length } });
    toast(auto ? `서버 백업에서 단어 ${d.words.length}개를 되살렸어요.` : '서버 백업으로 바꿨어요.');
    render();
    if (snap) { backup.dirty = true; pushBackup(); }
  } catch { toast('서버에 연결하지 못했어요.'); }
}

async function resolveConflict(how) {
  try {
    if (how === 'replace') return await restoreFromServer();
    const r = await api('/api/backup');
    if (!r.ok) return toast(r.json.error || '서버 백업을 가져오지 못했어요.');
    if (how === 'merge') {
      const n = mergeData(migrate(r.json.data));
      store.set(LS_KEY, JSON.stringify(S)); checkBadges(); store.set(LS_KEY, JSON.stringify(S));
      toast(`서버 백업에서 ${n}개를 합쳤어요.`);
    }
    sync.rev = r.json.rev; saveSync();                                // 'overwrite'는 합치지 않고 번호만 맞춘다
    backup.conflict = null; backup.state = 'idle'; render();
    pushBackup();
  } catch { toast('서버에 연결하지 못했어요.'); }
}

async function deleteServerBackup() {
  if (!store.get(CODE_KEY) || backup.enabled === false) return;
  try {
    const r = await api('/api/backup', { method: 'DELETE' });
    if (r.ok || r.status === 501) { sync = { rev: 0, lastOk: null, pendingDelete: false }; setBackup('ok', { meta: null }); }
    else sync.pendingDelete = true;
  } catch { sync.pendingDelete = true; }
  saveSync();
}

const fmtWhen = (iso) => { try { return new Date(iso).toLocaleString('ko-KR', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch { return ''; } };
function backupStatusText() {
  if (!store.get(CODE_KEY)) return '접속 코드를 먼저 입력하면 자동 백업이 켜져요.';
  switch (backup.state) {
    case 'disabled': return '서버 백업이 아직 설정되지 않았어요. (보호자: DEPLOY.md의 "자동 백업" 참고)';
    case 'syncing': return '백업 중…';
    case 'conflict': return '⚠️ 다른 기기에서 더 최근에 백업한 내용이 있어요. 어떻게 할지 골라 주세요.';
    case 'offline': return '⚠️ 서버에 연결하지 못했어요. 연결되면 자동으로 다시 백업해요.';
    case 'error': return '⚠️ ' + (backup.err || '백업하지 못했어요.');
    case 'ok': return backup.meta
      ? `✅ 마지막 백업 ${fmtWhen(backup.meta.updatedAt)} · 단어 ${backup.meta.words}개 · 단어장 ${backup.meta.folders}개${backup.dirty ? ' (바뀐 내용은 곧 백업돼요)' : ''}`
      : '서버에 아직 백업이 없어요. 단어를 저장하면 자동으로 올려요.';
    default: return '확인 중…';
  }
}
function backupCardInner() {
  const off = backup.state === 'disabled' || !store.get(CODE_KEY);
  return `<b>서버 자동 백업</b>
    <p class="sub">단어장이 바뀌면 서버에 자동으로 복사해 둬요. 폰의 저장 공간이 지워져도 접속 코드만 다시 입력하면 되살려 줘요.</p>
    <p class="sub bk-status" id="bk-status">${esc(backupStatusText())}</p>
    ${backup.state === 'conflict' ? `<div class="stack" style="margin-top:0">
        <button class="btn primary block" data-act="bk-merge">합치기 (서버 것 + 이 기기 것)</button>
        <button class="btn block" data-act="bk-replace">서버 것으로 바꾸기</button>
        <button class="btn block" data-act="bk-overwrite">이 기기 것으로 덮어쓰기</button></div>` : ''}
    ${off ? '' : `<div class="row" style="margin-top:6px">
        <button class="btn" data-act="bk-now">지금 백업</button>
        <button class="btn" data-act="bk-restore">서버에서 복원</button></div>
      ${backup.snaps.length ? `<details style="margin-top:10px"><summary class="sub">이전 날짜 백업으로 복원</summary>
        <select id="bk-snap" class="field" style="margin:8px 0">${backup.snaps.map((x) => `<option value="${esc(x.date)}">${esc(x.date)} · 단어 ${x.words}개</option>`).join('')}</select>
        <button class="btn block small" data-act="bk-restore-snap">선택한 날짜로 복원</button></details>` : ''}`}`;
}

function flushBackup() { if (backup.dirty && backup.enabled === true) pushBackup({ keepalive: true }); }
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushBackup();
  else { checkForUpdate(); if (Date.now() - backup.lastCheck > RECHECK_MS) startupSync(); }  // 오래 둔 뒤 다시 열면 상태 재확인(무료 저장소가 쉬지 않게 하는 효과도 있음)
});
window.addEventListener('pagehide', flushBackup);
window.addEventListener('online', () => { if (backup.dirty) scheduleBackup(); });

/* ---------- 서버 상태(보호자용 진단) ---------- */
// 설정 화면에서 AI 키·서버 백업·앱 버전이 정상인지 바로 볼 수 있게 한다(Render 로그를 열지 않아도 되도록).
let serverInfo = null;
function serverCardInner() {
  const i = serverInfo;
  const row = (label, val) => `<div class="kv"><span>${label}</span><b>${esc(val)}</b></div>`;
  if (!store.get(CODE_KEY)) return `<b>서버 상태</b><p class="sub">접속 코드를 입력하면 서버 상태가 보여요.</p>`;
  if (!i) return `<b>서버 상태</b><p class="sub">확인 중… (서버가 잠들어 있으면 1분 가까이 걸려요)</p>`;
  if (i.error) return `<b>서버 상태</b><p class="sub">⚠️ ${esc(i.error)}</p>`;
  const ai = i.ai === 'ok' ? '✅ 정상' : i.ai === 'mock' ? '테스트 모드' : i.ai === 'bad' ? `⚠️ 거부됨${i.aiCode ? ` (오류 ${i.aiCode})` : ''}` : '확인하지 못함';
  const sameVer = i.version && i.version === APP_VERSION;
  return `<b>서버 상태</b><p class="sub">문제가 있으면 이 화면을 보호자에게 보여 주세요.</p>
    ${row('사진 변환용 AI 키', ai)}
    ${row('서버 자동 백업', i.backup ? '✅ 켜짐' : '꺼짐 (Upstash 값 없음)')}
    ${row('앱 버전', IS_DEV_BUILD ? '개발용' : APP_VERSION)}
    ${row('서버 버전', (i.version || '?') + (sameVer ? ' ✅ 같음' : ' ⚠️ 다름'))}`;
}
function refreshServerCard() { const el = document.getElementById('srv-card'); if (el && view === 'settings') el.innerHTML = serverCardInner(); }
async function refreshServerInfo() {
  if (!store.get(CODE_KEY)) return refreshServerCard();
  try {
    const r = await api('/api/status', { timeout: 30000 });
    serverInfo = r.ok ? r.json : { error: r.json.error || '서버 상태를 확인하지 못했어요.' };
  } catch { serverInfo = { error: '서버에 연결하지 못했어요.' }; }
  refreshServerCard();
}

/* ---------- 새 버전 확인·업데이트 ---------- */
// 아이폰 홈 화면 앱은 완전히 종료하지 않으면 옛 화면이 메모리에 남아 있어, 새 파일을 받아도 적용되지 않는다.
// 그래서 앱을 열거나 다시 돌아올 때 서버의 버전과 비교하고, 다르면 업데이트한다(저장된 단어는 그대로).
let updateAvailable = false;
let lastUpdateCheck = 0;
async function checkForUpdate({ force = false } = {}) {
  if (IS_DEV_BUILD) return;
  if (!force && Date.now() - lastUpdateCheck < 60000) return;
  lastUpdateCheck = Date.now();
  try {
    const res = await fetch('/api/health', { cache: 'no-store' });
    const j = await res.json();
    if (!j.version || j.version === APP_VERSION) { if (updateAvailable) { updateAvailable = false; render(); } return; }
    updateAvailable = true;
    // 입력 중이거나 학습 중이면 방해하지 않고 안내만 한다. 바로 전에 자동 업데이트했는데도 다르면(반복 방지) 안내만 한다.
    const a = document.activeElement;
    const idle = document.visibilityState === 'visible' && !study && scan.phase === 'pick' && !(a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName));
    if (idle && Date.now() - Number(store.get('wordsnap.updTry') || 0) > 120000) {
      store.set('wordsnap.updTry', String(Date.now()));
      return applyUpdate();
    }
    render();
  } catch {}
}
async function applyUpdate() {
  try { for (const k of await caches.keys()) await caches.delete(k); } catch {}   // 앱 화면 파일 캐시만 지운다(단어 데이터는 localStorage라 그대로)
  try { const regs = (await navigator.serviceWorker?.getRegistrations?.()) || []; await Promise.all(regs.map((r) => r.update().catch(() => {}))); } catch {}
  location.reload();
}
window.WORDSNAP_checkUpdate = (force = true) => checkForUpdate({ force }); // 점검용

/* ---------- 렌더·이벤트 ---------- */
function render() {
  const app = document.getElementById('app');
  const views = { home: homeView, scan: scanView, study: studyView, words: wordsView, settings: settingsView };
  const banner = updateAvailable ? '<button class="upd" data-act="apply-update">🔄 새 버전이 있어요. 눌러서 업데이트하세요</button>' : '';
  app.innerHTML = banner + views[view]();
  renderTabs();
}

function go(v) {
  if (study && study.idx >= study.queue.length) study = null; // 끝난 학습은 어느 탭을 눌러도 닫는다
  if (v === 'words') openFolder = null;                       // 단어장 탭을 누르면 폴더 목록으로
  view = v; scan.err = scan.phase === 'pick' ? '' : scan.err;
  render(); window.scrollTo(0, 0);
  if (v === 'settings' && store.get(CODE_KEY)) { refreshServerInfo(); if (backup.enabled !== false) startupSync(); } // 설정을 열면 서버 상태를 새로 확인
}

function openFolderView(id) {
  openFolder = id; hide = 'none'; revealed.clear();
  render(); window.scrollTo(0, 0);
}

function removeWords(ids) {
  const gone = new Set(ids);
  S.words = S.words.filter((w) => !gone.has(w.id));
  if (study) { // 진행 중인 학습 대기열에서도 제거
    const doneBefore = study.queue.slice(0, study.idx).filter((x) => !gone.has(x)).length;
    study.queue = study.queue.filter((x) => !gone.has(x));
    study.idx = doneBefore;
    study.flipped = false; study.picked = null; study.opts = null;
  }
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-go],[data-act],[data-say],[data-del],[data-rm],[data-start],[data-open],[data-hide],[data-reveal],[data-opt],[data-ans],[data-goal]');
  if (!t) return;
  const d = t.dataset;
  if (d.say) { e.stopPropagation(); return speak(d.say); }
  if (d.go) return go(d.go);
  if (d.start) return startStudy(d.start, d.folder);
  if (d.open) return openFolderView(d.open);
  if (d.hide) { hide = d.hide; revealed.clear(); return render(); }
  if (d.reveal) { revealed.has(d.reveal) ? revealed.delete(d.reveal) : revealed.add(d.reveal); return render(); }
  if (d.goal) { S.stats.goal = +d.goal; if (S.stats.days[today()]) S.stats.goals[today()] = +d.goal; save(); return render(); }
  if (d.del !== undefined) { scan.items.splice(+d.del, 1); return render(); }
  if (d.rm) {
    const w = S.words.find((x) => x.id === d.rm);
    if (w && confirm(`"${w.en}"을(를) 삭제할까요?`)) { removeWords([d.rm]); save(); render(); }
    return;
  }
  if (d.opt !== undefined && study && study.picked === null) {
    const w = S.words.find((x) => x.id === study.queue[study.idx]);
    study.picked = +d.opt;
    study.lastOk = study.opts[study.picked] === w.ko; // 정답·오답 모두 결과를 보여 준 뒤 '다음'으로 진행
    return render();
  }
  if (d.ans !== undefined) return answer(d.ans === '1');
  switch (d.act) {
    case 'add-row': scan.items.push({ en: '', ko: '' }); return render();
    case 'manual': scan = newScan({ phase: 'review', items: [{ en: '', ko: '' }] }); return render();
    case 'scan-reset': scan = newScan(); return render();
    case 'scan-save': return saveScanned();
    case 'back-folders': openFolder = null; return render();
    case 'del-folder': {
      const f = folderById(openFolder);
      const ws = f ? folderWords(f.id) : [];
      if (f && confirm(`"${f.name}" 단어장과 안의 단어 ${ws.length}개를 삭제할까요? 되돌릴 수 없어요.`)) {
        removeWords(ws.map((w) => w.id));
        S.folders = S.folders.filter((x) => x.id !== f.id);
        if (study && study.scope === f.id) study = null;
        openFolder = null; save(); toast(`${f.name} 단어장을 삭제했어요.`); render();
      }
      return;
    }
    case 'study-quit': return leaveStudy();
    case 'leave-study': return leaveStudy();
    case 'restart': return startStudy(study.mode, study.scope, null, true);
    case 'retry-wrong': return startStudy(study.mode, study.scope, [...study.wrongIds], true);
    case 'flip': study.flipped = true; return render();
    case 'next-quiz': return answer(study.lastOk);
    case 'apply-update': return applyUpdate();
    case 'code-save': return verifyCode();
    case 'bk-now': return backup.state === 'conflict' ? toast('먼저 아래에서 어떻게 할지 골라 주세요.') : (backup.dirty = true, pushBackup());
    case 'bk-restore': return restoreFromServer();
    case 'bk-restore-snap': return restoreFromServer({ snap: document.getElementById('bk-snap')?.value });
    case 'bk-merge': return resolveConflict('merge');
    case 'bk-replace': return resolveConflict('replace');
    case 'bk-overwrite': return resolveConflict('overwrite');
    case 'export': return exportData();
    case 'reset':
      if (confirm('모든 단어장과 학습 기록을 지울까요?\n서버에 있는 최신 백업도 함께 지워져요. (날짜별 백업은 30일 동안 남아 있어요)\n되돌릴 수 없어요.')) {
        const goal = S.stats.goal;
        S = emptyData(); S.stats.goal = goal; study = null; openFolder = null; save(); toast('전체 삭제했어요.'); render();
        deleteServerBackup();
      }
  }
});

document.addEventListener('change', (e) => {
  if ((e.target.id === 'file' || e.target.id === 'file-album') && e.target.files[0]) handleFile(e.target.files[0]);
  if (e.target.id === 'import' && e.target.files[0]) importData(e.target.files[0]);
  if (e.target.id === 'dest') scan.dest = e.target.value;
});

document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'q') { wordQuery = t.value; document.getElementById('wlist').innerHTML = wordListHtml(); return; }
  if (t.dataset.i !== undefined) {
    scan.items[+t.dataset.i][t.dataset.f] = t.value;
    if (t.dataset.f === 'ko') t.classList.toggle('empty', !t.value.trim());
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (e.target.dataset?.act === 'flip' && study) { e.preventDefault(); study.flipped = true; render(); }
  else if (e.target.dataset?.open) { e.preventDefault(); openFolderView(e.target.dataset.open); }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
// 무료 서버가 잠들어 있으면 미리 깨워 둔다(사진을 찍을 즈음 준비되도록)
render();
checkForUpdate({ force: true });   // 서버 깨우기를 겸해 새 버전 확인
if (loadNotice) toast(loadNotice);
startupSync();
