const { chromium } = require('playwright');
const fs = require('fs');
const FLIP = process.env.CENTER ? {} : { position: { x: 20, y: 20 } };
const URL = 'http://localhost:3113/';
const R = [];
const check = (name, ok, detail = '') => { R.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' | ' + detail : ''}`); };
const day = (d) => new Date(`2026-11-${String(d).padStart(2, '0')}T09:00:00+09:00`);

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 800 }, timezoneId: 'Asia/Seoul', locale: 'ko-KR' });
  const errs = [];
  async function openOn(d) {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(`[11/${d}] ${e.message}`));
    p.on('dialog', (x) => x.accept());
    await p.clock.install({ time: day(d) });
    await p.goto(URL);
    return p;
  }
  const state = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('wordsnap.v1')));

  // ---------- 1일차: 코드 입력, 촬영, 저장 ----------
  let p = await openOn(1);
  await p.click('[data-go=settings]'); await p.fill('#code', 'test'); await p.click('[data-act=code-save]');
  await p.waitForFunction(() => document.getElementById('code-msg').textContent.includes('확인'));
  await p.click('[data-go=scan]');
  await p.setInputFiles('#file', require('path').join(__dirname, '../public/icon-512.png'));
  await p.waitForSelector('.entry');
  await p.click('[data-act=scan-save]');
  let s = await state(p);
  check('1일차 저장 6개, 모두 오늘 복습 대상', s.words.length === 6 && s.words.every((w) => w.due === '2026-11-01' && w.box === 0));

  // 플래시카드로 전부 '알아요'
  await p.click('[data-mode=flash]'); await p.click('[data-act=study-start]');
  while (await p.locator('[data-act=flip]').count()) { await p.click('[data-act=flip]', FLIP); await p.click('[data-ans="1"]'); }
  s = await state(p);
  check('1일차 전부 정답 → box 1, 내일(11/02) 복습', s.words.every((w) => w.box === 1 && w.due === '2026-11-02'), JSON.stringify(s.words.map((w) => w.due)));
  check('1일차 학습 수 6, 점수 60', s.stats.days['2026-11-01'] === 6 && s.stats.xp === 60, `days=${JSON.stringify(s.stats.days)} xp=${s.stats.xp}`);

  // [H4] '그래도 10개 더 연습하기' 가 아직 복습일이 아닌 단어의 일정을 바꾸는가?
  if (!process.env.DIRECT) await p.click('[data-go=home]');
  await p.click('[data-go=study]');
  await p.click('[data-act=study-any]');
  while (await p.locator('[data-act=flip]').count()) { await p.click('[data-act=flip]', FLIP); await p.click('[data-ans="1"]'); }
  s = await state(p);
  check('[H4] 추가 연습 후에도 복습 일정 유지(box 1, 11/02)', s.words.every((w) => w.box === 1 && w.due === '2026-11-02'),
    `box=${s.words.map((w) => w.box)} due=${s.words.map((w) => w.due)}`);
  await p.close();

  // ---------- 2일차 ----------
  p = await openOn(2);
  const due2 = await p.locator('.stat').nth(1).locator('b').textContent();
  check('2일차 홈: 복습할 단어 6', due2.trim() === '6', `표시값=${due2}`);
  // 4지선다: 첫 문제는 일부러 오답, 나머지 정답
  await p.click('[data-go=study]'); await p.click('[data-mode=quiz]'); await p.click('[data-act=study-start]');
  let n = 0, wrongWord = null;
  while (await p.locator('.opt').count()) {
    const en = (await p.textContent('.q-word .en')).trim();
    const ko = (await state(p)).words.find((w) => w.en === en).ko;
    const opts = await p.locator('.opt').allTextContents();
    const idx = n === 0 ? opts.findIndex((o) => o.trim() !== ko) : opts.findIndex((o) => o.trim() === ko);
    if (n === 0) wrongWord = en;
    await p.locator('.opt').nth(idx).click(); await p.click('[data-act=next-quiz]'); n++;
    if (n > 30) break;
  }
  s = await state(p);
  const ww = s.words.find((w) => w.en === wrongWord);
  check('2일차 오답 단어 → box 0, 오늘 다시(재출제 포함 7문항)', ww.box === 0 && ww.due === '2026-11-02' && n === 7, `문항=${n} box=${ww.box} due=${ww.due}`);
  check('2일차 정답 단어 → box 2, 3일 뒤(11/05)', s.words.filter((w) => w.en !== wrongWord).every((w) => w.box === 2 && w.due === '2026-11-05'));
  await p.click('[data-go=home]');
  const fl = (await p.locator('.stat.flame b').textContent()).trim();
  check('2일차 연속 학습일 = 1 (11/01 달성, 오늘 미달)', fl === '🔥 1', `표시=${fl}`);
  await p.close();

  // ---------- 목표 5로 낮추고 3일 연속 → 배지 ----------
  for (const d of [3, 4, 5]) {
    p = await openOn(d);
    if (d === 3) { await p.click('[data-go=settings]'); await p.click('[data-goal="5"]'); }
    // 오늘 목표(5)를 채울 때까지: 복습 → 남으면 추가 연습
    for (let k = 0; k < 4 && ((await state(p)).stats.days[`2026-11-0${d}`] || 0) < 5; k++) {
      await p.click('[data-go=home]'); await p.click('[data-go=study]');
      const btn = (await p.locator('[data-act=study-start]').count()) ? '[data-act=study-start]' : '[data-act=study-any]';
      await p.click('[data-mode=flash]'); await p.click(btn);
      while (await p.locator('[data-act=flip]').count()) { await p.click('[data-act=flip]', FLIP); await p.click('[data-ans="1"]'); }
    }
    s = await state(p);
    if (d === 5) {
      await p.click('[data-go=home]');
      const st = (await p.locator('.stat.flame b').textContent()).trim();
      check('11/03~05 목표 달성 → 연속 3일 + 3일 연속 배지', st.includes('3') && s.stats.badges.includes('streak3'), `표시=${st} days=${JSON.stringify(s.stats.days)} badges=${s.stats.badges}`);
    }
    await p.close();
  }

  // ---------- [H10] 목표를 높이면 지난 연속 기록이 사라지는가 ----------
  p = await openOn(5);
  await p.click('[data-go=home]');
  const stBefore = (await p.locator('.stat.flame b').textContent()).trim();
  await p.click('[data-go=settings]'); await p.click('[data-goal="20"]'); await p.click('[data-go=home]');
  const stAfter = (await p.locator('.stat.flame b').textContent()).trim();
  check('[H10] 목표를 20으로 올려도 지난 기록(11/03·04) 유지, 오늘은 미달', stBefore === '🔥 3' && stAfter === '🔥 2', `변경 전=${stBefore} 변경 후=${stAfter}`);
  // 오늘 20개를 채우면 다시 3일
  for (let k = 0; k < 4 && ((await state(p)).stats.days['2026-11-05'] || 0) < 20; k++) {
    await p.click('[data-go=home]'); await p.click('[data-go=study]');
    const btn = (await p.locator('[data-act=study-start]').count()) ? '[data-act=study-start]' : '[data-act=study-any]';
    await p.click('[data-mode=flash]'); await p.click(btn);
    while (await p.locator('[data-act=flip]').count()) { await p.click('[data-act=flip]', FLIP); await p.click('[data-ans="1"]'); }
  }
  await p.click('[data-go=home]');
  const st20 = (await p.locator('.stat.flame b').textContent()).trim();
  check('[H10] 오늘 20개 달성 → 연속 3일 회복', st20 === '🔥 3', `표시=${st20}`);
  await p.click('[data-go=settings]'); await p.click('[data-goal="5"]');
  await p.close();

  // ---------- [B5] 카드 정중앙 탭 / [B6] 결과 화면에서 학습 탭 ----------
  p = await openOn(21);
  await p.click('[data-go=study]'); await p.click('[data-mode=flash]');
  await p.click((await p.locator('[data-act=study-start]').count()) ? '[data-act=study-start]' : '[data-act=study-any]');
  await p.click('[data-act=flip]'); // 정중앙 탭
  check('[B5] 카드 정중앙을 누르면 뜻이 보임', (await p.locator('.flash .ko').count()) === 1);
  const spk = await p.locator('.flash [data-say]').count();
  check('[B5] 카드 안 발음 버튼은 그대로 있음', spk === 1);
  if (!(await p.locator('.flash .ko').count())) await p.click('[data-act=flip]', FLIP);
  await p.click('[data-ans="1"]');
  while (await p.locator('[data-act=flip]').count()) { await p.click('[data-act=flip]', FLIP); await p.click('[data-ans="1"]'); }
  await p.click('[data-go=study]'); // 결과 화면에서 하단 학습 탭
  check('[B6] 결과 화면에서 학습 탭 → 학습 시작 화면', (await p.locator('.seg').count()) === 1, await p.textContent('h1'));
  await p.close();

  // ---------- [H1] 학습 중 단어장에서 현재 단어 삭제 ----------
  p = await openOn(20);
  await p.click('[data-go=study]'); await p.click('[data-mode=flash]');
  await p.click((await p.locator('[data-act=study-start]').count()) ? '[data-act=study-start]' : '[data-act=study-any]');
  const cur = (await p.textContent('.flash .en')).trim();
  await p.click('[data-go=words]');
  const before = errs.length;
  await p.locator('.word', { hasText: cur }).locator('[data-rm]').click();
  await p.click('[data-go=study]');
  await p.waitForTimeout(200);
  const blank = (await p.locator('#app').innerHTML()).trim().length === 0;
  check('[H1] 학습 중 현재 단어 삭제 후 학습 화면 정상', errs.length === before && !blank, errs.slice(before).join(' / '));
  await p.close();

  // ---------- [H2] 한글 입력(IME 조합 중) 검색 ----------
  p = await openOn(20);
  await p.click('[data-go=words]');
  await p.focus('#q');
  const cdp = await ctx.newCDPSession(p);
  for (const t of ['ㅎ', '화', '환']) await cdp.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length });
  await cdp.send('Input.insertText', { text: '환' });
  for (const t of ['ㄱ', '겨', '경']) await cdp.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length });
  await cdp.send('Input.insertText', { text: '경' });
  await p.waitForTimeout(150);
  const qv = await p.inputValue('#q');
  const focused = await p.evaluate(() => document.activeElement?.id);
  const hits = await p.locator('.word').count();
  const kos = (await state(p)).words.map((w) => w.ko);
  console.log('   (H2 진단) 저장된 뜻:', kos.join(', '), '| H1에서 삭제된 단어:', cur);
  const expectHits = kos.filter((k) => k.includes('환경')).length;
  check('[H2] 한글 조합 입력 "환경" 검색', qv === '환경' && focused === 'q' && hits === expectHits, `입력값="${qv}" 포커스=${focused} 결과=${hits} 기대=${expectHits}`);
  await p.close();

  // ---------- [H3] 빈 줄만 있는 직접 입력 저장 ----------
  p = await openOn(20);
  await p.click('[data-go=scan]'); await p.click('[data-act=manual]');
  const cntBefore = (await state(p)).words.length;
  await p.click('[data-act=scan-save]');
  await p.waitForTimeout(200);
  const toast = await p.textContent('#toast');
  const viewAfter = await p.textContent('h1');
  check('[H3] 빈 직접 입력 저장 → 안내 후 입력 화면 유지', viewAfter.includes('확인하고 저장') && (await state(p)).words.length === cntBefore, `토스트="${toast}" 화면="${viewAfter}"`);
  await p.close();

  // ---------- [H5] HTML이 섞인 단어 표시 (XSS) ----------
  p = await openOn(20);
  await p.click('[data-go=scan]'); await p.click('[data-act=manual]');
  await p.fill('[data-i="0"][data-f="en"]', '<img src=x onerror="window.__xss=1">');
  await p.fill('[data-i="0"][data-f="ko"]', '"><b>뜻</b>');
  await p.click('[data-act=scan-save]');
  await p.click('[data-go=words]'); await p.fill('#q', '<img');
  const xss = await p.evaluate(() => window.__xss);
  check('[H5] HTML 문자열은 글자로만 표시', !xss && (await p.locator('.word b').first().textContent()).startsWith('<img'));
  await p.close();

  // ---------- [H7] 내보내기 → 전체 삭제 → 가져오기 ----------
  p = await openOn(20);
  const orig = await state(p);
  const flameOrig = (await p.locator('.stat.flame b').textContent()).trim();
  await p.click('[data-go=settings]');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-act=export]')]);
  const file = require('os').tmpdir() + '/wordsnap-backup.json'; await dl.saveAs(file);
  await p.click('[data-act=reset]');
  check('전체 삭제', (await state(p)).words.length === 0);
  await p.setInputFiles('#import', file); await p.waitForTimeout(300);
  const back = await state(p);
  await p.click('[data-go=home]');
  const flameBack = (await p.locator('.stat.flame b').textContent()).trim();
  check('[H7] 백업 복원 후 연속 학습일 동일', flameOrig === flameBack, `${flameOrig} → ${flameBack}`);
  check('[H7] 백업 복원: 단어 수·암기 단계·점수 동일', back.words.length === orig.words.length && back.stats.xp === orig.stats.xp &&
    orig.words.every((w) => back.words.find((x) => x.en === w.en)?.box === w.box), `원본 ${orig.words.length}개/${orig.stats.xp}점 → 복원 ${back.words.length}개/${back.stats.xp}점`);
  await p.close();

  // ---------- [H8] 오프라인에서 앱 열기 ----------
  p = await openOn(20);
  await p.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 5000 }).catch(() => {});
  await p.reload(); await p.waitForTimeout(300);
  await ctx.setOffline(true);
  await p.reload().catch(() => {});
  const offlineOk = (await p.locator('.ring').count()) === 1;
  check('[H8] 오프라인에서도 앱 열림(저장된 단어 학습 가능)', offlineOk);
  await ctx.setOffline(false);
  await p.close();

  // ---------- 촬영 입력 속성 ----------
  p = await openOn(20);
  await p.click('[data-go=scan]');
  const inputs = await p.locator('input[type=file]').evaluateAll((els) => els.map((e) => e.getAttribute('capture')));
  check('[H9] 카메라 촬영과 앨범 선택을 모두 제공', inputs.includes('environment') && inputs.includes(null), `capture 속성=${JSON.stringify(inputs)}`);
  if (await p.locator('#file-album').count()) {
    await p.setInputFiles('#file-album', require('path').join(__dirname, '../public/icon-512.png'));
    const okAlbum = await p.waitForSelector('.entry', { timeout: 8000 }).then(() => true).catch(() => false);
    check('[H9] 앨범 사진으로 변환 → 확인 화면', okAlbum);
  }
  await p.close();

  check('페이지 스크립트 오류 없음', errs.length === 0, errs.join(' / '));
  console.log(`\n합계: ${R.filter((r) => r.ok).length}/${R.length} 통과`);
  await b.close();
})().catch((e) => { console.error('시뮬레이션 중단:', e.message); process.exit(1); });
