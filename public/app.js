'use strict';
/* 워드스냅 — 단어와 학습 기록은 이 기기(localStorage)에만 저장됩니다. */

const LS_KEY = 'wordsnap.v1';
const CODE_KEY = 'wordsnap.code';
const INTERVALS = [0, 1, 3, 7, 14, 30]; // 칸(box)별 다음 복습까지 일수
const SESSION_MAX = 20;
const XP_PER_LEVEL = 150;

/* ---------- 저장소 ---------- */
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } },
};

function load() {
  try {
    const d = JSON.parse(store.get(LS_KEY) || 'null');
    if (d && Array.isArray(d.words)) {
      d.stats = Object.assign({ xp: 0, days: {}, goals: {}, badges: [], goal: 10 }, d.stats || {});
      return d;
    }
  } catch {}
  return { words: [], stats: { xp: 0, days: {}, goals: {}, badges: [], goal: 10 } };
}
let S = load();
const save = () => store.set(LS_KEY, JSON.stringify(S));
try { navigator.storage?.persist?.(); } catch {}

/* ---------- 날짜 ---------- */
const fmt = (d) => d.toLocaleDateString('sv-SE');
const today = () => fmt(new Date());
function addDays(day, n) {
  const d = new Date(day + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return fmt(d);
}

/* ---------- 도우미 ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(16).slice(2));
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const norm = (s) => s.trim().toLowerCase();

let toastTimer;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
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
let scan = { phase: 'pick', items: [], preview: '', err: '', remaining: null };
let wordQuery = '';
let study = null; // 진행 중인 학습 세션
let studyMode = 'flash';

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

/* ---------- 홈 ---------- */
function homeView() {
  const goal = S.stats.goal, done = Math.min(todayCount(), goal);
  const pct = Math.round((done / goal) * 100);
  const lv = level(), inLv = S.stats.xp % XP_PER_LEVEL;
  const due = dueWords().length;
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
    return `<h1>확인하고 저장하세요</h1>
      <p class="sub">틀린 글자는 눌러서 고치고, 필요 없는 줄은 ×로 지워요. 뜻이 빈 줄(빨간색)은 채워야 저장돼요.</p>
      ${scan.err ? `<div class="notice">${esc(scan.err)}</div>` : ''}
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
      <p class="sub" style="margin:6px 0 0">• 프린트를 평평하게 두고 위에서 찍어요<br>• 그림자가 지지 않게 밝은 곳에서 찍어요<br>• 한 번에 30개 안팎으로 나눠 찍으면 더 정확해요</p>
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
  scan = { phase: 'loading', items: [], preview: '', err: '', remaining: scan.remaining };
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
    scan = { phase: 'review', items: data.entries, preview: '', err: '', remaining: data.remaining };
  } catch (e) {
    scan = { phase: 'pick', items: [], preview: '', err: e.message || '변환에 실패했습니다.', remaining: scan.remaining };
  }
  render();
}

function saveScanned() {
  const rows = scan.items.map((i) => ({ en: i.en.trim(), ko: i.ko.trim() })).filter((i) => i.en);
  if (!rows.length) { scan.err = '저장할 단어가 없어요. 영어 단어와 뜻을 입력해 주세요.'; return render(); }
  if (rows.some((r) => !r.ko)) { scan.err = '뜻이 비어 있는 줄이 있어요. 채우거나 ×로 지워 주세요.'; return render(); }
  const have = new Set(S.words.map((w) => norm(w.en)));
  let added = 0, skipped = 0;
  for (const r of rows) {
    if (have.has(norm(r.en))) { skipped++; continue; }
    have.add(norm(r.en));
    S.words.push({ id: uid(), en: r.en, ko: r.ko, box: 0, due: today(), added: today(), right: 0, wrong: 0 });
    added++;
  }
  save(); checkBadges(); save();
  toast(`${added}개 저장${skipped ? ` (중복 ${skipped}개 제외)` : ''}`);
  scan = { phase: 'pick', items: [], preview: '', err: '', remaining: scan.remaining };
  view = added ? 'study' : 'words';
  render();
}

/* ---------- 단어장 ---------- */
function wordsView() {
  if (!S.words.length) return `<h1>단어장</h1><div class="empty-state"><div class="big">📖</div><p>아직 단어가 없어요.<br>프린트를 촬영해서 단어를 모아 보세요.</p><button class="btn primary" data-go="scan">촬영하러 가기</button></div>`;
  return `<h1>단어장 <span class="sub">(${S.words.length}개)</span></h1>
    <input class="field" id="q" placeholder="단어 검색" value="${esc(wordQuery)}" style="margin-bottom:12px" autocapitalize="off">
    <div class="card" style="padding:4px 16px" id="wlist">${wordListHtml()}</div>`;
}

// 검색 중에는 목록만 다시 그린다(검색창을 다시 만들면 한글 조합 입력이 깨짐)
function wordListHtml() {
  const q = norm(wordQuery);
  const list = S.words.filter((w) => !q || norm(w.en).includes(q) || w.ko.includes(wordQuery.trim()))
    .sort((a, b) => a.en.localeCompare(b.en));
  return `${list.map((w) => `
      <div class="word">
        <button class="icon-btn" data-say="${esc(w.en)}" aria-label="발음 듣기 ${esc(w.en)}">🔊</button>
        <div class="t"><b>${esc(w.en)}</b><span>${esc(w.ko)}</span></div>
        <div class="dots" title="암기 단계">${[1, 2, 3, 4].map((n) => `<i class="${w.box >= n ? 'on' : ''}"></i>`).join('')}</div>
        <button class="x" data-rm="${w.id}" aria-label="삭제">×</button>
      </div>`).join('') || '<p class="sub" style="padding:14px 0">검색 결과가 없어요.</p>'}`;
}

/* ---------- 학습 ---------- */
function startStudy(mode, all = false) {
  let pool = all ? shuffle(S.words).slice(0, 10) : shuffle(dueWords()).slice(0, SESSION_MAX);
  if (!pool.length) return;
  if (mode === 'quiz' && S.words.length < 4) mode = 'flash';
  study = { mode, queue: pool.map((w) => w.id), total: pool.length, idx: 0, correct: 0, seen: new Set(), flipped: false, picked: null, opts: null, xp: 0, retried: new Set() };
  render();
}

function answer(ok) {
  const id = study.queue[study.idx];
  const w = S.words.find((x) => x.id === id);
  const first = !study.seen.has(id);
  study.seen.add(id);
  if (first) {
    // 복습일이 된 단어만 단계를 올린다. 추가 연습에서 맞힌 단어는 복습 일정을 유지한다.
    if (ok) { if (isDue(w)) { w.box = Math.min(5, w.box + 1); w.due = addDays(today(), INTERVALS[w.box]); } w.right++; study.correct++; }
    else { w.box = 0; w.due = today(); w.wrong++; }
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

function quizOptions(w) {
  const others = shuffle(S.words.filter((x) => x.id !== w.id && x.ko !== w.ko));
  const kos = [];
  for (const o of others) { if (!kos.includes(o.ko)) kos.push(o.ko); if (kos.length === 3) break; }
  return shuffle([w.ko, ...kos]);
}

function studyView() {
  if (!study) {
    const due = dueWords().length;
    if (!S.words.length) return `<h1>학습</h1><div class="empty-state"><div class="big">📷</div><p>학습할 단어가 없어요.<br>먼저 프린트를 촬영해 주세요.</p><button class="btn primary" data-go="scan">촬영하러 가기</button></div>`;
    return `<h1>학습</h1>
      <div class="seg" role="group" aria-label="학습 방식">
        <button data-mode="flash" aria-pressed="${studyMode === 'flash'}">플래시카드</button>
        <button data-mode="quiz" aria-pressed="${studyMode === 'quiz'}">4지선다</button>
      </div>
      ${studyMode === 'quiz' && S.words.length < 4 ? '<div class="notice info">4지선다는 단어가 4개 이상 있어야 해요. 지금은 플래시카드로 진행돼요.</div>' : ''}
      <div class="card" style="text-align:center">
        <p class="sub">오늘 복습할 단어</p>
        <div style="font-size:44px;font-weight:800">${due}<span style="font-size:18px">개</span></div>
        ${due ? `<button class="btn primary block" data-act="study-start">${Math.min(due, SESSION_MAX)}개 학습 시작</button>`
              : '<p>오늘 복습은 모두 끝났어요! 🎉</p><button class="btn block" data-act="study-any">그래도 10개 더 연습하기</button>'}
      </div>
      <p class="sub">틀린 단어는 오늘 다시 나오고, 맞힌 단어는 1일 → 3일 → 7일 → 14일 → 30일 뒤에 다시 나와요.</p>`;
  }
  if (study.idx >= study.queue.length) {
    const first = study.seen.size;
    return `<div class="card result"><div class="big">${study.correct === first ? '🏆' : '👏'}</div>
      <h1>학습 완료!</h1>
      <p>${first}개 중 <b>${study.correct}개</b> 정답 · <b>+${study.xp}점</b></p>
      <p class="sub">🔥 연속 ${streak()}일 · 오늘 ${todayCount()}/${S.stats.goal}</p>
      <div class="row" style="margin-top:14px"><button class="btn" data-go="home" data-act="study-end">홈으로</button>
      ${dueWords().length ? '<button class="btn primary" data-act="study-end-more">이어서 학습</button>' : ''}</div></div>`;
  }
  const w = S.words.find((x) => x.id === study.queue[study.idx]);
  const head = `<div class="progress"><div class="bar"><i style="width:${(study.idx / study.queue.length) * 100}%"></i></div><small>${study.idx + 1}/${study.queue.length}</small><button class="x" data-act="study-quit" aria-label="그만하기">×</button></div>`;

  if (study.mode === 'quiz' && S.words.length >= 4) {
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
    <div class="card"><b>단어장 백업</b>
      <p class="sub">폰을 바꾸거나 브라우저 데이터를 지우면 단어가 사라져요. 가끔 파일로 저장해 두세요.</p>
      <div class="row"><button class="btn" data-act="export">내보내기</button>
      <label class="btn" style="cursor:pointer">가져오기<input type="file" id="import" accept="application/json,.json" class="hidden"></label></div></div>
    <div class="card"><b>초기화</b><p class="sub">모든 단어와 학습 기록을 지워요. 되돌릴 수 없어요.</p>
      <button class="btn bad block" data-act="reset">전체 삭제</button></div>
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

async function importData(file) {
  try {
    const d = JSON.parse(await file.text());
    if (!d || !Array.isArray(d.words)) throw new Error();
    const have = new Set(S.words.map((w) => norm(w.en)));
    let n = 0;
    for (const w of d.words) {
      if (typeof w.en !== 'string' || typeof w.ko !== 'string' || have.has(norm(w.en))) continue;
      have.add(norm(w.en));
      S.words.push({ id: uid(), en: w.en, ko: w.ko, box: Math.max(0, Math.min(5, +w.box || 0)), due: /^\d{4}-\d\d-\d\d$/.test(w.due) ? w.due : today(), added: w.added || today(), right: +w.right || 0, wrong: +w.wrong || 0 });
      n++;
    }
    if (d.stats?.days) {
      for (const [k, v] of Object.entries(d.stats.days)) S.stats.days[k] = Math.max(S.stats.days[k] || 0, +v || 0);
      for (const [k, v] of Object.entries(d.stats.goals || {})) if (S.stats.goals[k] === undefined && +v > 0) S.stats.goals[k] = +v;
      S.stats.xp = Math.max(S.stats.xp, +d.stats.xp || 0);
    }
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
    msg.textContent = `✅ 확인됐어요. 오늘 남은 변환 횟수: ${d.remaining}장`;
  } catch (e) {
    msg.textContent = '⚠️ ' + (e.message || '서버에 연결할 수 없어요.');
  }
}

/* ---------- 렌더·이벤트 ---------- */
function render() {
  const app = document.getElementById('app');
  const views = { home: homeView, scan: scanView, study: studyView, words: wordsView, settings: settingsView };
  app.innerHTML = views[view]();
  renderTabs();
}

function go(v) {
  if (study && study.idx >= study.queue.length) study = null; // 끝난 학습은 어느 탭을 눌러도 닫는다
  view = v; scan.err = scan.phase === 'pick' ? '' : scan.err;
  render(); window.scrollTo(0, 0);
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-go],[data-act],[data-say],[data-del],[data-rm],[data-mode],[data-opt],[data-ans],[data-goal]');
  if (!t) return;
  const d = t.dataset;
  if (d.say) { e.stopPropagation(); return speak(d.say); }
  if (d.act === 'study-end') study = null;
  if (d.go) return go(d.go);
  if (d.mode) { studyMode = d.mode; return render(); }
  if (d.goal) { S.stats.goal = +d.goal; if (S.stats.days[today()]) S.stats.goals[today()] = +d.goal; save(); return render(); }
  if (d.del !== undefined) { scan.items.splice(+d.del, 1); return render(); }
  if (d.rm) {
    const w = S.words.find((x) => x.id === d.rm);
    if (w && confirm(`"${w.en}"을(를) 삭제할까요?`)) {
      S.words = S.words.filter((x) => x.id !== d.rm);
      if (study) { // 진행 중인 학습 대기열에서도 제거
        const doneBefore = study.queue.slice(0, study.idx).filter((x) => x !== d.rm).length;
        study.queue = study.queue.filter((x) => x !== d.rm);
        study.idx = doneBefore;
        study.flipped = false; study.picked = null; study.opts = null;
      }
      save(); render();
    }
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
    case 'manual': scan = { phase: 'review', items: [{ en: '', ko: '' }], preview: '', err: '', remaining: scan.remaining }; return render();
    case 'scan-reset': scan = { phase: 'pick', items: [], preview: '', err: '', remaining: scan.remaining }; return render();
    case 'scan-save': return saveScanned();
    case 'study-start': return startStudy(studyMode);
    case 'study-any': return startStudy(studyMode, true);
    case 'study-end-more': study = null; return startStudy(studyMode);
    case 'study-quit': study = null; return render();
    case 'flip': study.flipped = true; return render();
    case 'next-quiz': return answer(study.lastOk);
    case 'code-save': return verifyCode();
    case 'export': return exportData();
    case 'reset':
      if (confirm('모든 단어와 학습 기록을 지울까요? 되돌릴 수 없어요.')) {
        S = { words: [], stats: { xp: 0, days: {}, goals: {}, badges: [], goal: S.stats.goal } }; study = null; save(); toast('전체 삭제했어요.'); render();
      }
  }
});

document.addEventListener('change', (e) => {
  if ((e.target.id === 'file' || e.target.id === 'file-album') && e.target.files[0]) handleFile(e.target.files[0]);
  if (e.target.id === 'import' && e.target.files[0]) importData(e.target.files[0]);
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
  if ((e.key === 'Enter' || e.key === ' ') && e.target.dataset?.act === 'flip') { e.preventDefault(); study.flipped = true; render(); }
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
// 무료 서버가 잠들어 있으면 미리 깨워 둔다(사진을 찍을 즈음 준비되도록)
fetch('/api/health', { cache: 'no-store' }).catch(() => {});
render();
