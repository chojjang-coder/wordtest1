// 화면 시뮬레이션: 단어장 폴더(날짜-숫자), 폴더별 학습, 외우기(가리기), 이전 데이터 이전, 백업, 복습 간격
// 실행: PORT=3113 DAILY_LIMIT=50 npm run dev:mock &  →  NODE_PATH=$(npm root -g) node tests/browser-sim.cjs
const { chromium } = require('playwright');
const fs = require('fs'); const os = require('os'); const path = require('path');
const URL = 'http://localhost:3113/';
const ICON = path.join(__dirname, '../public/icon-512.png');
const R = [];
const check = (name, ok, detail = '') => { R.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' | ' + detail : ''}`); };
const day = (d) => new Date(`2026-11-${String(d).padStart(2, '0')}T09:00:00+09:00`);

// ---------- 시험용 저장 데이터 ----------
const F = (id, name) => ({ id, name, date: name.slice(0, 10), created: 1 });
const W = (id, fid, en, ko, x = {}) => ({ id, folderId: fid, en, ko, box: 0, due: '2026-11-01', added: '2026-11-01', right: 0, wrong: 0, ...x });
const DATA = (folders, words, stats = {}) => ({ version: 2, folders, words, stats: { xp: 0, days: {}, goals: {}, badges: [], goal: 10, ...stats } });
const SEED = () => DATA(
  [F('fA', '2026-11-01-1'), F('fB', '2026-11-01-2'), F('fC', '2026-11-02-1')],
  [
    W('a1', 'fA', 'apple', '사과'), W('a2', 'fA', 'bread', '빵'), W('a3', 'fA', 'cloud', '구름'), W('a4', 'fA', 'dance', '춤'), W('a5', 'fA', 'eagle', '독수리'),
    W('b1', 'fB', 'fish', '물고기'), W('b2', 'fB', 'grape', '포도'), W('b3', 'fB', 'house', '집'), W('b4', 'fB', 'ice', '얼음'), W('b5', 'fB', 'jelly', '젤리'), W('b6', 'fB', 'knife', '칼'),
    W('c1', 'fC', 'lemon', '레몬'), W('c2', 'fC', 'mouse', '쥐'),
  ]);

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 800 }, timezoneId: 'Asia/Seoul', locale: 'ko-KR', acceptDownloads: true });
  const errs = [];
  const open = async (d, data) => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(`[11/${d}] ${e.message}`));
    p.on('dialog', (x) => x.accept());
    await p.clock.install({ time: day(d) });
    await p.goto(URL);
    if (data !== undefined) {
      await p.evaluate(([k, v]) => { localStorage.setItem('wordsnap.code', 'test'); typeof v === 'string' ? localStorage.setItem(k, v) : localStorage.setItem(k, JSON.stringify(v)); }, ['wordsnap.v1', data]);
      await p.reload();
    }
    return p;
  };
  const state = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('wordsnap.v1')));
  const names = async (p) => (await state(p)).folders.map((f) => f.name).sort();
  const inFolder = (s, name) => { const f = s.folders.find((x) => x.name === name); return f ? s.words.filter((w) => w.folderId === f.id) : []; };
  const tab = (p, t) => p.click(`#tabs [data-go=${t}]`);

  // 사진 1장 → 저장 (dest: 'new' 또는 폴더 이름)
  async function scanSave(p, dest = 'new') {
    await tab(p, 'scan');
    await p.setInputFiles('#file', ICON);
    await p.waitForSelector('.entry', { timeout: 8000 });
    if (dest !== 'new') {
      const st = await state(p);
      await p.selectOption('#dest', st.folders.find((f) => f.name === dest).id);
    }
    await p.click('[data-act=scan-save]');
    await p.waitForTimeout(150);
  }

  // 학습 세션 진행: pick(en) → 정답 여부. 본 순서의 영어 단어 목록을 돌려준다.
  async function drive(p, pick = () => true) {
    const seen = [];
    for (let guard = 0; guard < 80; guard++) {
      if (await p.locator('[data-act=flip]').count()) {
        const en = (await p.textContent('.flash .en')).trim(); seen.push(en);
        await p.click('[data-act=flip]');                         // 카드 정중앙 탭
        await p.click(`[data-ans="${pick(en) ? 1 : 0}"]`);
      } else if (await p.locator('.opt').count()) {
        const en = (await p.textContent('.q-word .en')).trim(); seen.push(en);
        const s = await state(p);
        const ko = s.words.find((w) => w.en === en).ko;
        const opts = (await p.locator('.opt').allTextContents()).map((x) => x.trim());
        const want = pick(en) ? opts.indexOf(ko) : opts.findIndex((o) => o !== ko);
        await p.locator('.opt').nth(want).click(); await p.click('[data-act=next-quiz]');
      } else break;
    }
    return seen;
  }
  const folderBtn = (name, mode) => `.folder:has(b:text-is("${name}")) [data-start=${mode}]`;

  // ============ A. 폴더 이름과 저장 ============
  let p = await open(1, undefined);
  await tab(p, 'settings'); await p.fill('#code', 'test'); await p.click('[data-act=code-save]');
  await p.waitForFunction(() => document.getElementById('code-msg').textContent.includes('확인'));

  await scanSave(p);
  let s = await state(p);
  check('[A1] 첫 사진 → 폴더 2026-11-01-1, 단어 6개', (await names(p)).join() === '2026-11-01-1' && s.words.length === 6, (await names(p)).join());
  check('[A1] 저장 직후 그 단어장이 열림(플립카드·4지선다 버튼)', (await p.textContent('h1')).includes('2026-11-01-1') && (await p.locator('.btn.primary[data-start]').count()) === 2);

  await scanSave(p);
  check('[A2] 같은 날 두 번째 사진 → 2026-11-01-2 (새 단어장이 기본)', (await names(p)).join() === '2026-11-01-1,2026-11-01-2', (await names(p)).join());
  s = await state(p);
  check('[A2] 다른 폴더의 같은 단어는 별도로 저장(총 12개)', s.words.length === 12);

  const before = (await state(p)).words.length;
  await scanSave(p, '2026-11-01-1');
  const notice = await p.locator('.notice').first().textContent().catch(() => '');
  check('[A3] 같은 폴더에 같은 단어를 또 넣으면 안내하고 저장하지 않음', (await state(p)).words.length === before && notice.includes('이미 있는'), notice.trim());

  await p.click('[data-act=scan-reset]');
  await tab(p, 'scan'); await p.click('[data-act=manual]');
  await p.selectOption('#dest', (await state(p)).folders.find((f) => f.name === '2026-11-01-2').id);
  await p.fill('[data-i="0"][data-f="en"]', 'zebra'); await p.fill('[data-i="0"][data-f="ko"]', '얼룩말');
  await p.click('[data-act=scan-save]');
  s = await state(p);
  check('[A4] 기존 폴더에 이어 붙이기(2026-11-01-2에 zebra 추가)', inFolder(s, '2026-11-01-2').length === 7 && inFolder(s, '2026-11-01-2').some((w) => w.en === 'zebra') && inFolder(s, '2026-11-01-1').length === 6);

  // 폴더 1 삭제 후 새로 만들면 번호 재사용 금지(-3)
  await tab(p, 'words');
  await p.click('.folder:has(b:text-is("2026-11-01-1"))'); await p.click('[data-act=del-folder]');
  check('[A5] 폴더 삭제 시 안의 단어도 삭제', (await names(p)).join() === '2026-11-01-2' && (await state(p)).words.length === 7);
  await scanSave(p);
  check('[A5] 삭제한 번호를 다시 쓰지 않음 → 2026-11-01-3', (await names(p)).join() === '2026-11-01-2,2026-11-01-3', (await names(p)).join());
  await p.close();

  p = await open(2, SEED());
  await scanSave(p);
  check('[A6] 다음 날 첫 사진 → 2026-11-02-2 (그날 번호는 날짜별로 센다)', (await names(p)).includes('2026-11-02-2') && !(await names(p)).includes('2026-11-02-3'), (await names(p)).join());
  await p.close();
  p = await open(9, DATA([], []));
  await scanSave(p);
  check('[A6] 새 날짜의 첫 폴더는 -1', (await names(p)).join() === '2026-11-09-1', (await names(p)).join());
  await p.close();

  // ============ B. 폴더별 학습 ============
  p = await open(5, SEED());
  await tab(p, 'study');
  const listed = await p.locator('.folder .fhead b').allTextContents();
  check('[B1] 학습 탭: 단어장이 최신순으로 나열', listed.join() === '2026-11-02-1,2026-11-01-2,2026-11-01-1', listed.join());

  await p.click(folderBtn('2026-11-01-1', 'flash'));
  let seen = await drive(p);
  const setA = new Set(['apple', 'bread', 'cloud', 'dance', 'eagle']);
  check('[B2] 플립카드: 고른 폴더의 단어만, 전부 나옴', seen.length === 5 && seen.every((e) => setA.has(e)) && new Set(seen).size === 5, seen.join());
  check('[B2] 완료 화면에 폴더 이름·방식 표시', ((await p.textContent('.result')) || '').includes('2026-11-01-1 · 플립카드'));
  await p.click('[data-act=leave-study]');
  check('[B2] 학습 탭에서 시작했으면 학습 목록으로 복귀', (await p.locator('.folder').count()) === 3);

  await p.click(folderBtn('2026-11-01-1', 'quiz'));
  const kosA = new Set(['사과', '빵', '구름', '춤', '독수리']);
  const quizSeen = []; let optOk = true, sameFolder = true;
  for (let i = 0; i < 5; i++) {
    const en = (await p.textContent('.q-word .en')).trim(); quizSeen.push(en);
    const opts = (await p.locator('.opt').allTextContents()).map((x) => x.trim());
    const ko = SEED().words.find((w) => w.en === en).ko;
    if (opts.length !== 4 || new Set(opts).size !== 4 || !opts.includes(ko)) optOk = false;
    if (!opts.every((o) => kosA.has(o))) sameFolder = false;
    await p.locator('.opt').nth(opts.indexOf(ko)).click(); await p.click('[data-act=next-quiz]');
  }
  check('[B3] 4지선다: 보기 4개·중복 없음·정답 포함', optOk);
  check('[B3] 4지선다: 같은 폴더(5개)의 뜻으로 보기 구성', sameFolder);
  check('[B3] 4지선다: 폴더 밖 단어는 출제되지 않음', quizSeen.every((e) => setA.has(e)) && quizSeen.length === 5, quizSeen.join());
  await p.click('[data-act=leave-study]');

  await p.click(folderBtn('2026-11-02-1', 'quiz'));                      // 단어 2개짜리 폴더
  const en2 = (await p.textContent('.q-word .en')).trim();
  const opts2 = (await p.locator('.opt').allTextContents()).map((x) => x.trim());
  check('[B4] 단어가 2개뿐인 폴더도 4지선다 가능(다른 폴더 뜻으로 보기 채움)', opts2.length === 4 && new Set(opts2).size === 4, `${en2}: ${opts2.join('/')}`);
  await p.click('[data-act=study-quit]'); await p.close();

  // 오답만 다시 / 처음부터 다시
  p = await open(5, SEED());
  await tab(p, 'words'); await p.click('.folder:has(b:text-is("2026-11-01-2"))');
  await p.click('.btn.primary[data-start=flash]');
  const wrongSet = new Set(['fish', 'ice']);
  seen = await drive(p, (en) => !wrongSet.has(en));
  const retryBtn = await p.locator('[data-act=retry-wrong]').textContent();
  check('[B5] 완료 화면에 "틀린 단어만 다시 (2개)"', retryBtn.includes('(2개)'), retryBtn.trim());
  await p.click('[data-act=retry-wrong]');
  seen = await drive(p);
  check('[B5] 틀린 단어만 다시 → 정확히 그 2개', seen.length === 2 && seen.every((e) => wrongSet.has(e)), seen.join());
  check('[B5] 전부 맞히면 "틀린 단어만 다시" 없이 끝남', (await p.locator('[data-act=retry-wrong]').count()) === 0);
  await p.click('[data-act=restart]');
  seen = await drive(p);
  check('[B6] 처음부터 다시 → 폴더 전체(6개)', seen.length === 6, seen.join());
  const backLabel = (await p.locator('[data-act=leave-study]').textContent()).trim();
  await p.click('[data-act=leave-study]');
  check('[B7] 단어장에서 시작했으면 그 단어장(폴더 화면)으로 복귀', backLabel === '단어장으로' && (await p.textContent('h1')).includes('2026-11-01-2'), backLabel);
  await p.close();

  // 홈의 최근 단어장 → 학습 → 홈으로 복귀
  p = await open(5, SEED());
  const recentName = await p.locator('h2:has-text("최근 단어장") + .folder .fhead b').textContent();
  await p.click('h2:has-text("최근 단어장") + .folder [data-start=flash]');
  await drive(p);
  await p.click('[data-act=leave-study]');
  check('[B8] 홈의 최근 단어장 카드(가장 최근 폴더)에서 바로 학습, 끝나면 홈 복귀', recentName === '2026-11-02-1' && (await p.locator('.ring').count()) === 1, recentName);
  await p.close();

  // 오늘 복습 모아 풀기
  const d6 = SEED(); d6.words.find((w) => w.en === 'apple').due = '2026-12-31';
  p = await open(5, d6);
  await tab(p, 'study');
  await p.click('[data-start=flash][data-folder=due]');
  seen = await drive(p);
  check('[B9] 복습 모아 풀기: 복습일이 된 12개만(미래 일정 단어 제외)', seen.length === 12 && !seen.includes('apple'), `${seen.length}개`);
  await p.close();
  const many = DATA([F('fM', '2026-11-01-1')], Array.from({ length: 25 }, (_, i) => W('m' + i, 'fM', 'w' + i, '뜻' + i)));
  p = await open(5, many);
  await tab(p, 'study'); await p.click('[data-start=flash][data-folder=due]');
  seen = await drive(p);
  check('[B9] 복습 모아 풀기는 한 번에 최대 20개', seen.length === 20, `${seen.length}개`);
  await p.close();

  // 뜻이 다른 단어가 4개 미만이면 플립카드로 진행
  const few = DATA([F('fF', '2026-11-01-1')], [W('f1', 'fF', 'one', '하나'), W('f2', 'fF', 'two', '둘'), W('f3', 'fF', 'three', '셋')]);
  p = await open(5, few);
  await tab(p, 'study'); await p.locator('[data-start=quiz]').first().click();
  check('[B10] 단어 3개뿐이면 4지선다 대신 플립카드로 진행하고 안내', (await p.locator('[data-act=flip]').count()) === 1 && (await p.textContent('#toast')).includes('4개 이상'));
  await p.close();

  // ============ C. 복습 간격·목표·연속 (기존 기능 유지) ============
  p = await open(1, SEED());
  await tab(p, 'study'); await p.click(folderBtn('2026-11-01-1', 'flash'));
  await drive(p); await p.click('[data-act=leave-study]');
  s = await state(p);
  check('[C1] 폴더 전체 정답 → box 1, 내일(11/02) 복습', inFolder(s, '2026-11-01-1').every((w) => w.box === 1 && w.due === '2026-11-02'));
  check('[C1] 다른 폴더 단어의 일정은 그대로', inFolder(s, '2026-11-01-2').every((w) => w.box === 0 && w.due === '2026-11-01'));
  await p.click(folderBtn('2026-11-01-1', 'flash')); await drive(p);
  s = await state(p);
  check('[C2] 같은 폴더를 또 풀어도 복습 일정 유지(box 1, 11/02)', inFolder(s, '2026-11-01-1').every((w) => w.box === 1 && w.due === '2026-11-02'));
  await p.close();

  p = await open(2, { ...SEED(), words: SEED().words.map((w) => (w.folderId === 'fA' ? { ...w, box: 1, due: '2026-11-02' } : w)) });
  await tab(p, 'study'); await p.click(folderBtn('2026-11-01-1', 'quiz'));
  seen = await drive(p, (en) => en !== 'apple');
  s = await state(p);
  const apple = s.words.find((w) => w.en === 'apple'), bread = s.words.find((w) => w.en === 'bread');
  check('[C3] 4지선다 오답 → box 0 + 오늘 다시 출제(재출제 포함 6문항)', apple.box === 0 && apple.due === '2026-11-02' && seen.length === 6, `${seen.length}문항 box=${apple.box}`);
  check('[C3] 정답 → box 2, 3일 뒤(11/05)', bread.box === 2 && bread.due === '2026-11-05');
  await p.close();

  const streakData = SEED(); streakData.stats.goal = 5;
  for (const d of [3, 4, 5]) {                                 // 하루씩 날짜를 넘기며 같은 저장소로 진행
    p = await open(d, d === 3 ? streakData : undefined);
    for (let k = 0; k < 4 && ((await state(p)).stats.days[`2026-11-0${d}`] || 0) < 5; k++) {
      await tab(p, 'study'); await p.click(folderBtn('2026-11-01-2', 'flash')); await drive(p); await p.click('[data-act=leave-study]');
    }
    if (d < 5) await p.close();
  }
  await tab(p, 'home');
  const fl = (await p.locator('.stat.flame b').textContent()).trim();
  s = await state(p);
  check('[C4] 3일 연속 목표 달성 → 연속 3일 + 배지', fl.includes('3') && s.stats.badges.includes('streak3'), `표시=${fl}`);
  await tab(p, 'settings'); await p.click('[data-goal="20"]'); await tab(p, 'home');
  const fl2 = (await p.locator('.stat.flame b').textContent()).trim();
  check('[C5] 목표를 올려도 지난 기록 유지(오늘만 미달 → 2일)', fl2.includes('2'), `표시=${fl2}`);
  await p.close();

  // ============ D. 외우기 화면(가리기) ============
  p = await open(5, SEED());
  await tab(p, 'words'); await p.click('.folder:has(b:text-is("2026-11-01-1"))');
  const body = async () => (await p.textContent('.card')).replace(/\s+/g, ' ');
  check('[D1] 기본: 영어와 뜻이 모두 보임', (await body()).includes('apple') && (await body()).includes('사과'));
  await p.click('[data-hide=ko]');
  check('[D2] 뜻 가리기: 뜻은 안 보이고 영어는 보임, 가림 칸 5개', !(await body()).includes('사과') && (await body()).includes('apple') && (await p.locator('.cover').count()) === 5);
  await p.locator('.cover').first().click();
  check('[D2] 가림 칸을 누르면 그 칸만 보임', (await body()).includes('사과') && (await p.locator('.cover').count()) === 4);
  await p.locator('[data-reveal]:has-text("사과")').click();
  check('[D2] 다시 누르면 다시 가려짐', !(await body()).includes('사과') && (await p.locator('.cover').count()) === 5);
  await p.click('[data-hide=en]');
  check('[D3] 영어 가리기: 뜻은 보이고 영어는 안 보임', (await body()).includes('사과') && !(await body()).includes('apple') && (await p.locator('.cover').count()) === 5);
  await p.click('[data-hide=none]');
  check('[D4] 모두 보기로 되돌리면 전부 보임', (await body()).includes('apple') && (await body()).includes('사과') && (await p.locator('.cover').count()) === 0);
  await tab(p, 'words');
  check('[D5] 단어장 탭을 다시 누르면 폴더 목록으로', (await p.locator('.folder').count()) === 3 && (await p.locator('#q').count()) === 1);
  await p.close();

  // ============ E. 검색 ============
  const withEnv = SEED(); withEnv.words.push(W('e1', 'fB', 'environment', '환경'));
  p = await open(5, withEnv);
  await tab(p, 'words'); await p.focus('#q');
  const cdp2 = await ctx.newCDPSession(p);
  for (const t of ['ㅎ', '화', '환']) await cdp2.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length });
  await cdp2.send('Input.insertText', { text: '환' });
  for (const t of ['ㄱ', '겨', '경']) await cdp2.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length });
  await cdp2.send('Input.insertText', { text: '경' });
  await p.waitForTimeout(150);
  const tagText = await p.locator('.tag').first().textContent().catch(() => '');
  check('[E1] 한글 조합 입력 "환경" 전체 검색 + 폴더 이름 표시', (await p.inputValue('#q')) === '환경' && (await p.locator('.word').count()) === 1 && tagText === '2026-11-01-2', `입력="${await p.inputValue('#q')}" 태그=${tagText}`);
  await p.fill('#q', '');
  check('[E1] 검색어를 지우면 폴더 목록으로', (await p.locator('.folder').count()) === 3);
  await p.close();

  // ============ F. 삭제와 학습 중 변경 ============
  p = await open(5, SEED());
  await tab(p, 'words'); await p.click('.folder:has(b:text-is("2026-11-01-1"))');
  await p.click('.btn.primary[data-start=flash]');
  const cur = (await p.textContent('.flash .en')).trim();
  await tab(p, 'words'); await p.click('.folder:has(b:text-is("2026-11-01-1"))');
  await p.locator('.word', { hasText: cur }).locator('[data-rm]').click();
  await tab(p, 'study');
  const after = (await p.locator('.flash .en').count()) ? (await p.textContent('.flash .en')).trim() : '';
  check('[F1] 학습 중 현재 단어를 지워도 학습 화면 정상', after !== cur && (await p.locator('#app').innerHTML()).trim().length > 0, `지운=${cur} 다음=${after}`);
  await tab(p, 'words'); await p.click('.folder:has(b:text-is("2026-11-01-1"))'); await p.click('[data-act=del-folder]');
  await tab(p, 'study');
  check('[F2] 학습 중이던 폴더를 지우면 학습이 끝나고 목록이 보임', (await p.locator('.folder').count()) === 2 && (await p.locator('[data-act=flip]').count()) === 0);
  await p.close();

  // ============ G. 이전 데이터 이전 · 백업 ============
  const legacy = { words: [
    { id: 'o1', en: 'borrow', ko: '빌리다', box: 2, due: '2026-12-05', added: '2026-11-20', right: 3, wrong: 1 },
    { id: 'o2', en: 'common', ko: '흔한', box: 2, due: '2026-12-05', added: '2026-11-20', right: 2, wrong: 0 },
    { id: 'o3', en: 'give up', ko: '포기하다', box: 0, due: '2026-11-20', added: '2026-11-20', right: 0, wrong: 2 },
    { id: 'o4', en: 'achieve', ko: '달성하다', box: 1, due: '2026-11-22', added: '2026-11-21', right: 1, wrong: 0 },
    { id: 'o5', en: 'confident', ko: '자신감 있는', box: 1, due: '2026-11-22', added: '2026-11-21', right: 1, wrong: 0 },
  ], stats: { xp: 80, days: { '2026-11-20': 6 }, badges: ['first'], goal: 5 } };
  p = await open(25, legacy);
  s = await state(p);
  const o1 = s.words.find((w) => w.en === 'borrow');
  check('[G1] 폴더 없던 옛 데이터 → 추가한 날짜별 폴더로 자동 정리', (await names(p)).join() === '2026-11-20-1,2026-11-21-1' && inFolder(s, '2026-11-20-1').length === 3 && inFolder(s, '2026-11-21-1').length === 2, (await names(p)).join());
  check('[G1] 학습 기록(box·due·점수·목표) 보존 + 버전 2로 저장', o1.box === 2 && o1.due === '2026-12-05' && o1.right === 3 && s.stats.xp === 80 && s.stats.goal === 5 && s.version === 2);
  check('[G1] 정리 안내 토스트', (await p.textContent('#toast')).includes('날짜별 폴더 2개'), (await p.textContent('#toast')).trim());
  await tab(p, 'words');
  check('[G1] 단어장 탭에 폴더 2개', (await p.locator('.folder').count()) === 2);
  await p.reload();
  check('[G1] 다시 열어도 폴더가 중복 생성되지 않음', (await names(p)).length === 2);
  await p.close();

  p = await open(25, SEED());
  await tab(p, 'settings');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-act=export]')]);
  const file = path.join(os.tmpdir(), 'wordsnap-backup-test.json'); await dl.saveAs(file);
  const orig = await state(p);
  await p.click('[data-act=reset]');
  check('[G2] 전체 삭제 → 폴더·단어 모두 비워짐', (await state(p)).folders.length === 0 && (await state(p)).words.length === 0);
  await p.setInputFiles('#import', file); await p.waitForTimeout(300);
  s = await state(p);
  check('[G2] 백업 복원: 폴더 이름·단어 수 동일', (await names(p)).join() === orig.folders.map((f) => f.name).sort().join() && s.words.length === orig.words.length, (await names(p)).join());
  check('[G2] 백업 복원: 폴더별 단어 구성 동일', ['2026-11-01-1', '2026-11-01-2', '2026-11-02-1'].every((n) => inFolder(s, n).length === inFolder(orig, n).length));
  await p.setInputFiles('#import', file); await p.waitForTimeout(300);
  check('[G2] 같은 백업을 또 가져와도 중복되지 않음', (await state(p)).words.length === orig.words.length);
  await p.close();

  const legacyFile = path.join(os.tmpdir(), 'wordsnap-legacy-test.json'); fs.writeFileSync(legacyFile, JSON.stringify(legacy));
  p = await open(25, DATA([], []));
  await tab(p, 'settings'); await p.setInputFiles('#import', legacyFile); await p.waitForTimeout(300);
  s = await state(p);
  check('[G3] 폴더 없던 옛 백업 파일도 날짜별 폴더로 가져옴', (await names(p)).join() === '2026-11-20-1,2026-11-21-1' && s.words.length === 5, (await names(p)).join());
  await p.close();

  p = await open(25, '{"version":2,"words":[{"id":"a","en":"borrow","ko":"빌리다"');   // 일부만 기록된 손상 데이터
  const corrupt = await p.evaluate(() => localStorage.getItem('wordsnap.v1.corrupt'));
  check('[G4] 손상된 저장값은 따로 보관하고 앱은 정상 시작', !!corrupt && corrupt.includes('borrow') && (await p.locator('h1').count()) > 0 && (await p.textContent('#toast')).includes('따로 보관'));
  await tab(p, 'settings'); await p.click('[data-goal="15"]');
  check('[G4] 이후 저장해도 보관본은 그대로', (await p.evaluate(() => localStorage.getItem('wordsnap.v1.corrupt'))) === corrupt);
  await p.close();

  // ============ H. 기타 ============
  p = await open(5, SEED());
  await p.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 5000 }).catch(() => {});
  await p.reload(); await p.waitForTimeout(300);
  await ctx.setOffline(true); await p.reload().catch(() => {});
  await tab(p, 'words');
  check('[H1] 오프라인에서도 앱이 열리고 단어장 폴더 학습 가능', (await p.locator('.folder').count()) === 3);
  await ctx.setOffline(false);
  await tab(p, 'scan');
  const caps = await p.locator('input[type=file]').evaluateAll((els) => els.map((e) => e.getAttribute('capture')));
  check('[H2] 카메라 촬영과 앨범 선택을 모두 제공', caps.includes('environment') && caps.includes(null));
  await tab(p, 'scan'); await p.click('[data-act=manual]'); await p.click('[data-act=scan-save]');
  check('[H3] 빈 직접 입력 저장 → 안내 후 입력 화면 유지', (await p.textContent('h1')).includes('확인하고 저장') && (await state(p)).words.length === 13);
  await p.fill('[data-i="0"][data-f="en"]', '<img src=x onerror="window.__xss=1">'); await p.fill('[data-i="0"][data-f="ko"]', '"><b>뜻</b>');
  await p.click('[data-act=scan-save]');
  await tab(p, 'words'); await p.fill('#q', '<img');
  check('[H4] HTML이 섞인 단어는 글자로만 표시', !(await p.evaluate(() => window.__xss)) && (await p.locator('.w-en').first().textContent()).startsWith('<img'));
  await p.close();

  check('페이지 스크립트 오류 없음', errs.length === 0, errs.join(' / '));
  console.log(`\n합계: ${R.filter(Boolean).length}/${R.length} 통과`);
  await b.close();
})().catch((e) => { console.error('시뮬레이션 중단:', e.message); process.exit(1); });
