// Claude 공유 페이지(artifact/wordsnap.html) 시뮬레이션: window.claude(db·user·sample·downloads)를 흉내 내 시험한다.
// 실행: NODE_PATH=$(npm root -g) node tests/artifact-sim.cjs
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path'); const os = require('os');
const PORT = 3130, BASE = `http://localhost:${PORT}/`;
const R = []; const check = (n, ok, d = '') => { R.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} | ${n}${d ? ' | ' + d : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 가짜 window.claude: 주소의 ?flags로 상황을 바꾼다 (deny=쓰기 권한 없음, nodb, nosample, noclaude, err=<sample 오류 코드>, uid=…)
const MOCK = `<script>
(() => {
  const q = new URLSearchParams(location.search);
  if (q.has('noclaude')) return;
  const M = window.__mock = { store: JSON.parse(localStorage.getItem('__mockdb') || '{}'), calls: [] };
  const persist = () => localStorage.setItem('__mockdb', JSON.stringify(M.store));
  const deny = q.has('deny');
  const snap = (k) => ({ id: k.split('/').pop(), exists: M.store[k] !== undefined, data: () => M.store[k], metadata: { fromCache: false, hasPendingWrites: false } });
  const docRef = (p) => ({ id: p.split('/').pop(), path: p, get: async () => snap(p),
    set: async (data) => { await new Promise((r) => setTimeout(r, 20)); if (deny) throw { code: 'invalid_argument', message: 'no write' }; M.store[p] = JSON.parse(JSON.stringify(data)); persist(); M.calls.push('set ' + p); },
    delete: async () => { if (deny) throw { code: 'invalid_argument', message: 'no write' }; delete M.store[p]; persist(); M.calls.push('del ' + p); } });
  const db = { doc: docRef, collection: (c) => ({ path: c, doc: (id) => docRef(c + '/' + id), get: async () => {
    const docs = Object.keys(M.store).filter((k) => k.startsWith(c + '/') && k.split('/').length === c.split('/').length + 1).map(snap);
    return { docs, size: docs.length, empty: !docs.length }; } }) };
  const user = { id: async () => q.get('uid') || 'u_test', isOwner: async () => true, canEdit: async () => true, can: async () => null };
  const sample = async () => ({ text: '' });
  sample.limits = async () => ({ maxPromptBytes: 262144, images: { maxCount: 4, maxInputBytes: 20000000, mediaTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] } });
  sample.json = async (input, opts) => {
    M.calls.push('sample images=' + ((opts && opts.images) || []).length + ' type=' + typeof input);
    await new Promise((r) => setTimeout(r, 250));
    if (opts && opts.signal && opts.signal.aborted) throw { code: 'cancelled', message: 'x' };
    if (q.get('err')) throw { code: q.get('err'), message: 'x' };
    return { entries: [{ en: 'achieve', ko: '달성하다' }, { en: ' borrow ', ko: '빌리다' }, { en: 'Borrow', ko: '중복' }, { en: 'look after', ko: '' }, { en: '<img src=x onerror="window.__xss=1">', ko: '<b>굵게</b>' }] };
  };
  const downloads = { save: async (r) => { M.calls.push('download ' + r.filename + ' ' + String(r.data).length); return {}; } };
  const caps = { db: q.has('nodb') ? null : db, user, sample: q.has('nosample') ? null : sample, downloads, tts: null };
  window.claude = { use: async (name) => (name in caps ? caps[name] : null) };
})();
</script>`;

const html = fs.readFileSync(path.join(__dirname, '../artifact/wordsnap.html'), 'utf8');
const page = `<!doctype html><html><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"></head><body>${MOCK}${html}</body></html>`;
const png = fs.readFileSync(path.join(__dirname, '../public/icon-512.png'));
const server = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(page); }).listen(PORT);

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const newCtx = async () => b.newContext({ viewport: { width: 390, height: 820 } });
  async function open(ctx, qs = '') {
    const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
    await p.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await p.goto(BASE + qs); await sleep(400); return p;
  }
  const state = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('wordsnap.v1') || 'null'));
  const store = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('__mockdb') || '{}'));
  const chip = async (p) => (await p.textContent('#chip')).trim();
  const tab = (p, t) => p.click(`#tabs [data-go=${t}]`);
  const until = async (fn, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(100); } return false; };
  const today = new Date().toLocaleDateString('sv-SE');

  // ===== 1. 처음 연 사람(계정 저장 가능) =====
  let ctx = await newCtx(); let p = await open(ctx);
  check('[1] 처음 화면: 빈 단어 카드 + "예시로 해 보기"', (await p.locator('[data-act=sample]').count()) === 1 && (await p.textContent('.ic-name')).includes('단어 프린트'));
  await until(async () => (await chip(p)) === '내 계정에 저장');
  check('[1] 저장 위치 표시: 내 계정에 저장', (await chip(p)) === '내 계정에 저장', await chip(p));
  await p.click('[data-act=sample]');
  check('[1] 예시 단어장 생성(오늘 날짜-1, 8개), 홈 카드에 표시', (await p.textContent('.ic-name')) === `${today}-1` && (await state(p)).words.length === 8);
  check('[1] 1.5초 뒤 내 계정 공간(data/users/u_test/)에 저장', await until(async () => { const s = await store(p); return !!s['data/users/u_test/meta'] && Object.keys(s).some((k) => k.startsWith('data/users/u_test/f_')); }));

  // 사진 → 단어
  await tab(p, 'scan');
  check('[2] 사진 인식 준비됨: 촬영·앨범 입력이 보임', (await p.locator('#file').count()) === 1 && (await p.locator('#file-album').count()) === 1);
  await p.setInputFiles('#file-album', { name: 'print.png', mimeType: 'image/png', buffer: png });
  await p.waitForSelector('.entry', { timeout: 5000 });
  const calls = await p.evaluate(() => window.__mock.calls.filter((c) => c.startsWith('sample')));
  check('[2] Claude에 사진 1장을 보내 JSON으로 받음', calls.some((c) => c.includes('images=1')), calls.join());
  const rows = await p.locator('.entry').count();
  check('[2] 결과 정리: 공백 제거·중복(Borrow) 제거 → 4줄', rows === 4, `${rows}줄`);
  check('[2] HTML이 섞인 결과도 글자로만 표시(실행 안 됨)', !(await p.evaluate(() => window.__xss)));
  await p.click('[data-act=scan-save]');
  check('[2] 뜻이 빈 줄이 있으면 저장하지 않고 안내', (await p.textContent('.notice')).includes('뜻이 비어'));
  await p.fill('[data-i="2"][data-f="ko"]', '돌보다');
  await p.click('[data-act=scan-save]');
  check('[2] 저장 → 새 단어장(오늘-2)이 열림', (await p.textContent('h1')) === `${today}-2`, await p.textContent('h1'));
  const s2 = await state(p);
  check('[2] 단어장 2개, 단어 12개', s2.folders.length === 2 && s2.words.length === 12, `${s2.folders.length}/${s2.words.length}`);

  // 외우기 가리기
  await p.click('[data-hide=ko]');
  check('[3] 뜻 가리기: 가림 칸 4개', (await p.locator('.cover').count()) === 4);
  await p.locator('.cover').first().click();
  check('[3] 누르면 그 칸만 보임', (await p.locator('.cover').count()) === 3);
  await p.click('[data-hide=none]');

  // 학습: 플립카드(정중앙 탭) → 틀린 단어만 다시
  await p.click('.btn.primary[data-start=flash]');
  let n = 0, wrongFirst = null;
  while (await p.locator('[data-act=flip]').count()) {
    const en = (await p.textContent('.flash .en')).trim(); if (n === 0) wrongFirst = en;
    await p.click('[data-act=flip]'); await p.click(`[data-ans="${n === 0 || en === wrongFirst ? 0 : 1}"]`); n++; if (n > 20) break;
  }
  check('[4] 플립카드: 폴더 4개 + 오답 재출제 1 = 5문항, 결과 3/4', n === 5 && (await p.textContent('.result .big')).replace(/\s/g, '') === '3/4', `${n}문항 ${(await p.textContent('.result .big')).trim()}`);
  await p.click('[data-act=retry-wrong]');
  check('[4] 틀린 단어만 다시 → 그 단어 1개', (await p.textContent('.flash .en')).trim() === wrongFirst && (await p.textContent('.progress small')).trim() === '1/1');
  await p.click('[data-act=flip]'); await p.click('[data-ans="1"]');
  await p.click('[data-act=leave-study]');
  check('[4] 단어장에서 시작했으면 그 단어장으로 돌아옴', (await p.textContent('h1')) === `${today}-2`);

  // 4지선다
  await p.click('.btn.primary[data-start=quiz]');
  const opts = (await p.locator('.opt').allTextContents()).map((x) => x.trim());
  check('[5] 4지선다: 보기 4개·중복 없음', opts.length === 4 && new Set(opts).size === 4, opts.join('/'));
  await p.locator('.opt').first().click();
  check('[5] 고르면 정답 표시 + 다음 버튼', (await p.locator('.opt.right').count()) === 1 && (await p.locator('[data-act=next-quiz]').count()) === 1);
  await p.click('[data-act=leave-study]');

  // 삭제 확인 창
  const before = (await state(p)).words.length;
  await p.locator('.word [data-rm]').first().click();
  check('[6] 단어 삭제는 페이지 안 확인 창으로 묻는다', !(await p.locator('#modal').isHidden()));
  await p.click('#modal .mcancel');
  check('[6] 취소하면 그대로', (await state(p)).words.length === before && (await p.locator('#modal').isHidden()));
  await p.locator('.word [data-rm]').first().click(); await p.click('#modal .mok');
  check('[6] 확인하면 삭제', (await state(p)).words.length === before - 1);
  await sleep(1800);
  const fdoc = (await store(p))['data/users/u_test/f_' + (await state(p)).folders.find((f) => f.name === `${today}-2`).id];
  check('[6] 계정 저장소에도 반영(3개)', fdoc && fdoc.words.length === 3, JSON.stringify(fdoc && fdoc.words.length));

  // 내보내기
  await tab(p, 'settings');
  await p.click('[data-act=export]'); await sleep(200);
  check('[7] 내보내기: 파일 저장 기능으로 JSON 전달', (await p.evaluate(() => window.__mock.calls.some((c) => c.startsWith('download wordsnap-')))));

  // ===== 8. 새 기기(이 기기 저장 공간이 빈 상태)에서 같은 계정으로 열기 =====
  const mockdb = await p.evaluate(() => localStorage.getItem('__mockdb'));
  await ctx.close();
  ctx = await newCtx(); p = await open(ctx);
  await p.evaluate((d) => { localStorage.clear(); localStorage.setItem('__mockdb', d); }, mockdb);
  await p.reload(); await sleep(800);
  const s8 = await state(p);
  check('[8] 새 기기에서도 계정에서 단어장을 불러옴(2개 단어장·11개 단어)', s8 && s8.folders.length === 2 && s8.words.length === 11, s8 && `${s8.folders.length}/${s8.words.length}`);
  await tab(p, 'words');
  check('[8] 단어장 탭에 폴더 2개', (await p.locator('.folder').count()) === 2);
  await ctx.close();

  // ===== 9. 이 기기에서 먼저 쓰다가 계정과 처음 연결 → 합치기 =====
  ctx = await newCtx(); p = await open(ctx, '?nodb');
  await tab(p, 'scan'); await p.click('[data-act=manual]');
  await p.fill('[data-i="0"][data-f="en"]', 'zebra'); await p.fill('[data-i="0"][data-f="ko"]', '얼룩말'); await p.click('[data-act=scan-save]'); await sleep(200);
  await tab(p, 'home');
  check('[9] 계정 저장이 안 되는 곳: "이 기기에만 저장"', (await chip(p)) === '이 기기에만 저장');
  await p.evaluate((d) => localStorage.setItem('__mockdb', d), mockdb);
  await p.goto(BASE + '?uid=u_test'); await sleep(900);
  const s9 = await state(p);
  check('[9] 계정 단어장에 이 기기에만 있던 단어(zebra 1개)를 합침', s9.folders.length === 2 && s9.words.length === 12 && s9.words.some((w) => w.en === 'zebra') && (await p.textContent('#toast')).includes('1개를 계정 단어장에 합쳤어요'), `${s9.folders.length}/${s9.words.length} ${(await p.textContent('#toast')).trim()}`);
  await ctx.close();

  // ===== 10. 쓰기 권한이 없는 사람(공개 링크로 들어온 외부인) =====
  ctx = await newCtx(); p = await open(ctx, '?deny&uid=u_guest');
  await p.click('[data-act=sample]');
  await until(async () => (await chip(p)) === '이 기기에만 저장', 5000);
  check('[10] 계정 쓰기가 거부되면 자동으로 "이 기기에만 저장"으로 전환', (await chip(p)) === '이 기기에만 저장', await chip(p));
  await p.reload(); await sleep(600);
  check('[10] 다시 열어도 이 기기에 남아 있음', ((await state(p)) || { words: [] }).words.length === 8);
  await tab(p, 'settings');
  check('[10] 설정에 이유와 방법 안내(참여자·편집자 초대)', (await p.textContent('#store-card')).includes('초대'));
  await ctx.close();

  // ===== 11. Claude 기능이 없는 곳 / 사진 인식 거부 =====
  ctx = await newCtx(); p = await open(ctx, '?noclaude'); await sleep(300);
  await tab(p, 'scan');
  check('[11] Claude 밖에서 열면 사진 대신 직접 입력 안내, 앱은 동작', (await p.textContent('.notice')).includes('사진 인식을 쓸 수 없어요') && (await p.locator('[data-act=manual]').count()) === 1);
  await p.click('[data-act=manual]'); await p.fill('[data-i="0"][data-f="en"]', 'apple'); await p.fill('[data-i="0"][data-f="ko"]', '사과'); await p.click('[data-act=scan-save]');
  check('[11] 직접 입력으로 단어장 생성', (await state(p)).words.length === 1);
  await ctx.close();
  ctx = await newCtx(); p = await open(ctx, '?err=not_granted'); await tab(p, 'scan');
  await p.setInputFiles('#file-album', { name: 'a.png', mimeType: 'image/png', buffer: png }); await sleep(600);
  check('[11] 사진 인식을 허용하지 않으면 안내하고 사진 버튼을 숨김', (await p.textContent('.notice')).includes('허용하지 않았어요') && (await p.locator('#file').count()) === 0);
  await ctx.close();
  ctx = await newCtx(); p = await open(ctx, '?err=rate_limited'); await tab(p, 'scan');
  await p.setInputFiles('#file-album', { name: 'a.png', mimeType: 'image/png', buffer: png }); await sleep(600);
  check('[11] 사용 한도에 닿으면 안내하고 사진 버튼은 유지', (await p.textContent('.notice')).includes('잠시 후') && (await p.locator('#file').count()) === 1);
  await ctx.close();

  // ===== 12. 옛 워드스냅 파일 가져오기, 전체 삭제 =====
  ctx = await newCtx(); p = await open(ctx, '?uid=u_imp');
  const legacy = { words: [{ id: 'o1', en: 'borrow', ko: '빌리다', box: 2, due: '2026-12-05', added: '2026-11-20' }, { id: 'o2', en: 'achieve', ko: '달성하다', box: 1, due: '2026-11-22', added: '2026-11-21' }], stats: { xp: 80, days: {}, badges: [], goal: 5 } };
  const lf = path.join(os.tmpdir(), 'ws-legacy.json'); fs.writeFileSync(lf, JSON.stringify(legacy));
  await tab(p, 'settings'); await p.setInputFiles('#import', lf); await sleep(300);
  const s12 = await state(p);
  check('[12] 전에 쓰던 워드스냅 파일 가져오기 → 날짜별 단어장(2026-11-20-1, 2026-11-21-1), 학습 기록 유지', s12.folders.map((f) => f.name).sort().join() === '2026-11-20-1,2026-11-21-1' && s12.words.find((w) => w.en === 'borrow').box === 2 && s12.stats.xp === 80);
  await sleep(1800);
  await p.click('[data-act=reset]'); await p.click('#modal .mok'); await sleep(1800);
  const keys = Object.keys(await store(p)).filter((k) => k.startsWith('data/users/u_imp/'));
  check('[12] 전체 삭제 → 단어장 문서도 계정에서 지워짐(빈 meta만 남음)', keys.join() === 'data/users/u_imp/meta' && (await state(p)).words.length === 0, keys.join());

  // ===== 13. 휴대폰 폭 =====
  await tab(p, 'home');
  check('[13] 390px 폭에서 가로 스크롤 없음', await p.evaluate(() => document.documentElement.scrollWidth <= 390));
  await ctx.close();

  check('페이지 스크립트 오류 없음', errs.length === 0, errs.join(' / '));
  console.log(`\n공유 페이지 합계: ${R.filter(Boolean).length}/${R.length} 통과`);
  await b.close(); server.close();
  process.exit(R.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error('시뮬레이션 중단:', e); server.close(); process.exit(1); });
