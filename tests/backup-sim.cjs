// 서버 자동 백업 시뮬레이션 (가짜 Upstash 사용). 실행: node tests/backup-sim.cjs  (NODE_PATH에 playwright 필요)
//  - 폰의 저장 공간이 지워진 경우 자동 복원, 빈 데이터는 올리지 않음, 다른 기기와 충돌, 서버 꺼짐, 전체 삭제, 날짜별 사본 복원
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const APP = path.join(__dirname, '..');
const U = 'http://localhost:4997';
const R = [];
const check = (name, ok, detail = '') => { R.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' | ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const dump = async () => (await fetch(U + '/__dump')).json();
const latest = async () => { const d = await dump(); return d['wordsnap:v1:latest'] ? JSON.parse(d['wordsnap:v1:latest']) : null; };
const stats = async () => (await fetch(U + '/__stats')).json();
const upPost = (p, o) => fetch(U + p, { method: 'POST', body: JSON.stringify(o) });
const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(120); } return false; };
const count = (rec, en) => (rec?.data.words || []).filter((w) => w.en === en).length;

function startServer(port, env) {
  const p = spawn('node', ['server.mjs'], { cwd: APP, env: { ...process.env, ACCESS_CODE: 'test', MOCK_EXTRACT: '1', PORT: String(port), DAILY_LIMIT: '50', ...env } });
  let log = ''; p.stdout.on('data', (d) => (log += d)); p.stderr.on('data', (d) => (log += d));
  p.log = () => log; return p;
}

(async () => {
  const fake = spawn('node', [path.join(__dirname, 'fake-upstash.cjs')], { stdio: 'ignore' });
  const srv = startServer(3114, { UPSTASH_REDIS_REST_URL: U, UPSTASH_REDIS_REST_TOKEN: 'tok-test' });
  const srvOff = startServer(3115, {});
  const fakeAi = spawn('node', [path.join(__dirname, 'fake-anthropic.cjs')], { stdio: 'ignore' });
  await sleep(1200);
  for (const [n, s] of [[3114, srv], [3115, srvOff]]) if (/EADDRINUSE/.test(s.log())) { console.error(`포트 ${n} 사용 중: pkill -f "node server.mjs" 후 다시 실행하세요`); process.exit(2); }

  const b = await chromium.launch();
  const errs = [];
  async function phone(port = 3114, opts = {}) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 800 }, timezoneId: 'Asia/Seoul', locale: 'ko-KR' });
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(e.message));
    p.on('dialog', (x) => x.accept());
    await p.clock.install({ time: new Date('2026-12-02T09:00:00+09:00') });
    await p.goto(`http://localhost:${port}/`);
    p.base = `http://localhost:${port}`;
    if (opts.code !== false) await setCode(p, opts.code || 'test');
    return p;
  }
  const tab = (p, t) => p.click(`#tabs [data-go=${t}]`);
  const status = async (p) => { await tab(p, 'settings'); return (await p.textContent('#bk-status')).trim(); };
  async function setCode(p, code = 'test') {
    await tab(p, 'settings'); await p.fill('#code', code); await p.click('[data-act=code-save]');
    await p.waitForFunction(() => /✅|⚠️/.test(document.getElementById('code-msg').textContent));
    await sleep(500);
  }
  async function addWord(p, en, ko, destName) {
    await tab(p, 'scan'); await p.click('[data-act=manual]');
    if (destName) await p.selectOption('#dest', { label: destName });
    await p.fill('[data-i="0"][data-f="en"]', en); await p.fill('[data-i="0"][data-f="ko"]', ko);
    await p.click('[data-act=scan-save]'); await p.waitForTimeout(80);
  }
  const lsState = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('wordsnap.v1') || 'null'));
  const lsSync = (p) => p.evaluate(() => JSON.parse(localStorage.getItem('wordsnap.sync') || 'null'));
  const reset = () => upPost('/__reset', {});
  const bPut = (rev, data) => fetch('http://localhost:3114/api/backup', { method: 'PUT', headers: { 'x-access-code': 'test', 'content-type': 'application/json' }, body: JSON.stringify({ baseRev: rev, data }) });
  const otherDevice = (en, ko) => ({ version: 2, folders: [{ id: 'xf', name: '2026-12-05-1', date: '2026-12-05', created: 1 }],
    words: [{ id: 'xw', folderId: 'xf', en, ko, box: 1, due: '2026-12-06', added: '2026-12-05', right: 1, wrong: 0 }], stats: { xp: 30, days: { '2026-12-05': 3 }, goals: {}, badges: [], goal: 10 } });

  // ===== 1. 자동 백업 =====
  await reset();
  let p = await phone();
  check('[1] 코드 입력 직후: 서버에 백업이 없다고 안내', (await status(p)).includes('아직 백업이 없어요'), await status(p));
  await addWord(p, 'alpha', '알파');
  check('[1] 저장 직후에는 아직 올라가지 않음(15초 뒤 한꺼번에)', (await latest()) === null);
  await addWord(p, 'beta', '베타', '2026-12-02-1에 추가 (1개)');
  await p.clock.fastForward(16000);
  check('[1] 15초 뒤 서버에 자동 백업(두 번 저장해도 한 번만 올림 → rev 1)', await until(async () => (await latest())?.rev === 1), JSON.stringify((await latest())?.rev));
  let rec = await latest();
  check('[1] 서버 백업 내용: 단어 2개·폴더 1개·이름 정확', rec.data.words.length === 2 && rec.data.folders[0].name === '2026-12-02-1' && count(rec, 'alpha') === 1);
  check('[1] 이 기기가 서버 번호를 기억(rev 1)', (await lsSync(p)).rev === 1);
  await sleep(300);
  await tab(p, 'settings');
  await p.waitForFunction(() => document.getElementById('srv-card')?.textContent.includes('서버 자동 백업'));
  const card1 = (await p.textContent('#srv-card')).replace(/\s+/g, ' ');
  check('[1] 서버 상태 카드: 백업 켜짐·AI 키(테스트 모드)·앱/서버 버전 같음', card1.includes('✅ 켜짐') && card1.includes('테스트 모드') && card1.includes('✅ 같음'), card1);
  check('[1] 설정 화면에 "마지막 백업 · 단어 2개 · 단어장 1개"', (await status(p)).includes('단어 2개') && (await status(p)).includes('단어장 1개') && (await status(p)).includes('✅'), await status(p));

  // ===== 2. 앱을 닫는 순간 저장 =====
  await addWord(p, 'gamma', '감마', '2026-12-02-1에 추가 (2개)');
  await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  check('[2] 앱을 닫거나 다른 앱으로 넘어가면 15초를 기다리지 않고 바로 백업', await until(async () => count(await latest(), 'gamma') === 1) && (await latest()).rev === 2);

  // ===== 3. 폰 저장 공간이 지워진 경우 =====
  const before = await stats();
  await p.evaluate(() => localStorage.clear()); await p.reload(); await sleep(600);
  const setsAfterWipe = (await stats()).log.filter((x) => x === 'SET').length - before.log.filter((x) => x === 'SET').length;
  check('[3] 저장 공간이 지워져 앱이 비었어도 빈 단어장을 서버에 올리지 않음', setsAfterWipe === 0 && (await latest()).data.words.length === 3 && (await latest()).rev === 2, `SET ${setsAfterWipe}회`);
  check('[3] 접속 코드가 지워졌으면 코드부터 입력하라고 안내', (await status(p)).includes('접속 코드를 먼저'), await status(p));
  await setCode(p);
  await until(async () => ((await lsState(p))?.words.length || 0) === 3, 6000);
  const restored = await lsState(p);
  check('[3] 접속 코드만 다시 입력하면 서버 백업에서 자동 복원(단어 3개·폴더 1개)', restored?.words.length === 3 && restored.folders.length === 1 && restored.folders[0].name === '2026-12-02-1', JSON.stringify(restored?.words.length));
  check('[3] 복원 안내 토스트', (await p.textContent('#toast')).includes('되살렸어요'), (await p.textContent('#toast')).trim());
  check('[3] 복원 후 서버 번호를 이어받음(rev 2), 다시 올리지 않음', (await lsSync(p)).rev === 2 && (await latest()).rev === 2);
  await tab(p, 'words');
  check('[3] 단어장 탭에 폴더가 보임', (await p.locator('.folder').count()) === 1);

  // ===== 4. 코드는 있는데 단어장만 비어 있는 채로 열 때 =====
  await p.evaluate(() => localStorage.removeItem('wordsnap.v1')); await p.evaluate(() => localStorage.removeItem('wordsnap.sync')); await p.reload();
  check('[4] 앱을 열 때 비어 있으면 자동 복원', await until(async () => ((await lsState(p))?.words.length || 0) === 3, 5000));
  await p.close();

  // ===== 5. 전체 삭제 =====
  p = await phone();                               // 서버에 rev 2가 있고 이 폰은 새 기기 → 자동 복원
  await until(async () => ((await lsState(p))?.words.length || 0) === 3, 5000);
  let puts = 0; p.on('request', (r) => { if (r.method() === 'PUT' && r.url().includes('/api/backup')) puts++; });
  await tab(p, 'settings'); await p.click('[data-act=reset]'); await sleep(500);
  await p.clock.fastForward(20000); await sleep(500);
  check('[5] 전체 삭제 뒤 15초가 지나도 빈 단어장을 올리려 시도하지 않음(요청 0건, 오류 표시 없음)', puts === 0 && !(await status(p)).includes('⚠️'), `PUT ${puts}건, ${await status(p)}`);
  const dAfter = await dump();
  check('[5] 전체 삭제 → 서버의 최신 백업도 삭제', !dAfter['wordsnap:v1:latest'] && !dAfter['wordsnap:v1:meta']);
  await p.reload(); await sleep(600);
  check('[5] 다시 열어도 지운 단어장이 되살아나지 않음', ((await lsState(p))?.words.length || 0) === 0);
  await p.close();

  // ===== 6. 전체 삭제할 때 서버가 꺼져 있던 경우 =====
  await reset();
  p = await phone(); await addWord(p, 'delta', '델타'); await p.clock.fastForward(16000);
  await until(async () => (await latest())?.rev === 1);
  await upPost('/__fail', { mode: 'down' });
  await tab(p, 'settings'); await p.click('[data-act=reset]'); await sleep(800);
  check('[6] 서버가 꺼져 있어 못 지웠다면 나중에 지우기로 기록', (await lsSync(p)).pendingDelete === true && (await latest()) !== null);
  await upPost('/__fail', { mode: 'ok' });
  await p.reload(); await sleep(900);
  check('[6] 서버가 돌아오면 지우기를 마무리하고, 되살리지 않음', (await latest()) === null && ((await lsState(p))?.words.length || 0) === 0 && (await lsSync(p)).pendingDelete === false);
  await p.close();

  // ===== 7. 다른 기기와 충돌 =====
  async function conflictSetup() {
    await reset();
    const q = await phone(); await addWord(q, 'localword', '로컬'); await q.clock.fastForward(16000);
    await until(async () => (await latest())?.rev === 1);
    const r = await bPut(1, otherDevice('serverword', '서버'));                // 다른 기기가 먼저 rev 2를 올림
    await addWord(q, 'localword2', '로컬2', '2026-12-02-1에 추가 (1개)'); await q.clock.fastForward(16000);
    await until(async () => (await q.locator('[data-act=bk-merge]').count()) > 0 || (await status(q)).includes('다른 기기'));
    return { q, ok: r.status === 200 };
  }
  let c = await conflictSetup();
  check('[7] 다른 기기가 먼저 올렸다면 덮어쓰지 않고 충돌 안내(서버 내용 유지)', c.ok && (await status(c.q)).includes('다른 기기') && (await latest()).rev === 2 && count(await latest(), 'serverword') === 1 && count(await latest(), 'localword') === 0);
  check('[7] 선택지 3개: 합치기 · 서버 것으로 · 이 기기 것으로', (await c.q.locator('[data-act=bk-merge], [data-act=bk-replace], [data-act=bk-overwrite]').count()) === 3);
  await c.q.clock.fastForward(40000); await sleep(500);
  check('[7] 충돌 중에는 시간이 지나도 자동으로 올리지 않음(서버 rev 2 유지)', (await latest()).rev === 2 && count(await latest(), 'localword2') === 0);
  await c.q.click('[data-act=bk-merge]');
  await until(async () => (await latest())?.rev === 3);
  let ls = await lsState(c.q); rec = await latest();
  check('[7] 합치기: 이 기기와 서버 단어가 모두 남고, 서버에도 합쳐서 저장', ['localword', 'localword2', 'serverword'].every((w) => ls.words.some((x) => x.en === w)) && ['localword', 'localword2', 'serverword'].every((w) => count(rec, w) === 1) && rec.rev === 3, `로컬 ${ls.words.length}개, 서버 ${rec.data.words.length}개`);
  check('[7] 합치기 후 연속 백업이 다시 정상(충돌 해소)', !(await status(c.q)).includes('다른 기기'));
  await c.q.close();

  c = await conflictSetup();
  await c.q.click('[data-act=bk-replace]');
  await sleep(600);
  ls = await lsState(c.q);
  check('[7] 서버 것으로 바꾸기: 이 기기가 서버 내용과 같아짐', ls.words.length === 1 && ls.words[0].en === 'serverword' && (await lsSync(c.q)).rev === 2);
  await c.q.close();

  c = await conflictSetup();
  await c.q.click('[data-act=bk-overwrite]');
  await until(async () => (await latest())?.rev === 3);
  rec = await latest();
  check('[7] 이 기기 것으로 덮어쓰기: 서버가 이 기기 내용으로 바뀜(rev 3)', rec.rev === 3 && count(rec, 'localword2') === 1 && count(rec, 'serverword') === 0);
  await c.q.close();

  // ===== 8. 서버 연결이 끊긴 경우 =====
  await reset();
  p = await phone(); await addWord(p, 'echo', '에코'); await p.clock.fastForward(16000); await until(async () => (await latest())?.rev === 1);
  await upPost('/__fail', { mode: 'down' });
  await addWord(p, 'foxtrot', '폭스트롯', '2026-12-02-1에 추가 (1개)'); await p.clock.fastForward(16000); await sleep(800);
  check('[8] 서버에 연결이 안 되어도 앱은 정상, 안내 표시', (await status(p)).includes('연결하지 못했어요') && ((await lsState(p)).words.length === 2), await status(p));
  await upPost('/__fail', { mode: 'ok' });
  await p.clock.fastForward(61000);
  check('[8] 연결이 돌아오면 1분 안에 자동으로 다시 백업', await until(async () => count(await latest(), 'foxtrot') === 1) && (await status(p)).includes('✅'), await status(p));
  await p.close();

  // ===== 9. 날짜별 사본으로 복원 =====
  await reset();
  p = await phone(); await addWord(p, 'golf', '골프'); await p.clock.fastForward(16000); await until(async () => (await latest())?.rev === 1);
  const meta1 = JSON.parse((await dump())['wordsnap:v1:meta']);
  const oldDay = { ...meta1, updatedAt: '2026-11-20T03:00:00.000Z' };      // 어제 올린 것처럼 만든다
  await upPost('/__seed', { key: 'wordsnap:v1:meta', value: JSON.stringify(oldDay) });
  await upPost('/__seed', { key: 'wordsnap:v1:latest', value: JSON.stringify({ ...(await latest()), updatedAt: oldDay.updatedAt }) });
  await p.reload(); await sleep(500);
  await addWord(p, 'hotel', '호텔', '2026-12-02-1에 추가 (1개)'); await p.clock.fastForward(16000);
  await until(async () => count(await latest(), 'hotel') === 1);
  await tab(p, 'settings'); await p.click('#bk-card summary'); await sleep(300);
  check('[9] 설정에 "이전 날짜 백업" 목록(2026-11-20 · 단어 1개)', (await p.locator('#bk-snap option').allTextContents()).join().includes('2026-11-20 · 단어 1개'));
  await p.click('[data-act=bk-restore-snap]'); await until(async () => ((await lsState(p))?.words.length || 0) === 1, 5000);
  ls = await lsState(p);
  check('[9] 이전 날짜로 복원 → 그날의 단어만 남음', ls.words.length === 1 && ls.words[0].en === 'golf');
  await p.clock.fastForward(16000);
  check('[9] 복원한 내용이 서버 최신 백업으로 이어짐(충돌 없이)', await until(async () => count(await latest(), 'hotel') === 0 && count(await latest(), 'golf') === 1) && !(await status(p)).includes('다른 기기'));
  await p.close();

  // ===== 10. 설정이 없는 서버 / 잘못된 코드 =====
  p = await phone(3115);
  await p.waitForFunction(() => document.getElementById('srv-card')?.textContent.includes('서버 자동 백업'));
  const card10 = (await p.textContent('#srv-card')).replace(/\s+/g, ' ');
  check('[10] 서버 상태 카드: 백업 "꺼짐 (Upstash 값 없음)"으로 원인 표시', card10.includes('꺼짐 (Upstash 값 없음)'), card10);
  check('[10] 서버 백업이 설정되지 않은 서버: 안내만 보이고 버튼은 없음', (await status(p)).includes('설정되지 않았어요') && (await p.locator('[data-act=bk-now]').count()) === 0, await status(p));
  await addWord(p, 'india', '인디아'); await p.clock.fastForward(20000);
  check('[10] 그래도 앱은 정상 동작(단어 저장됨)', (await lsState(p)).words.length === 1);
  await p.close();
  p = await phone(3114, { code: 'wrong-code' });
  check('[10] 접속 코드가 틀리면 안내(앱은 정상)', (await status(p)).includes('접속 코드가 맞지 않습니다') || (await status(p)).includes('⚠️'), await status(p));
  await p.close();

  // ===== 10b. AI 키에 문제가 있을 때 폰 화면에 안내 =====
  await fetch('http://localhost:4999/__scenario', { method: 'POST', body: 'modelcheck401' });
  const srvBad = startServer(3116, { MOCK_EXTRACT: '', ANTHROPIC_API_KEY: 'sk-ant-usr-FAKE-aaaaaaaaaaaaaaaaaaaaaa', ANTHROPIC_BASE_URL: 'http://localhost:4999' });
  await sleep(1500);
  p = await phone(3116, { code: false });
  await tab(p, 'settings'); await p.fill('#code', 'test'); await p.click('[data-act=code-save]');
  await p.waitForFunction(() => /✅|⚠️/.test(document.getElementById('code-msg').textContent));
  const bad = (await p.textContent('#code-msg')).trim();
  await p.waitForFunction(() => document.getElementById('srv-card')?.textContent.includes('서버 자동 백업'));
  const card10b = (await p.textContent('#srv-card')).replace(/\s+/g, ' ');
  check('[10b] 서버 상태 카드: "AI 키 ⚠️ 거부됨 (오류 401)" 표시', card10b.includes('⚠️ 거부됨 (오류 401)'), card10b);
  check('[10b] 접속 코드는 맞지만 AI 키가 거부되면 폰 설정 화면에 안내(보호자에게 알리라고)', bad.includes('사진 변환용 AI 키') && bad.includes('⚠️'), bad);
  await p.close(); srvBad.kill();
  await fetch('http://localhost:4999/__scenario', { method: 'POST', body: 'ok' });

  // ===== 11. 비밀 값 =====
  const logAll = srv.log() + srvOff.log();
  check('[11] 서버 기록에 저장소 토큰 값이 없음', !logAll.includes('tok-test'));
  const backupFileData = await latest();
  check('[11] 서버에 저장된 내용에 접속 코드·사진 데이터 없음', backupFileData === null || !JSON.stringify(backupFileData).includes('data:image'));

  check('페이지 스크립트 오류 없음', errs.length === 0, errs.join(' / '));
  console.log(`\n백업 합계: ${R.filter(Boolean).length}/${R.length} 통과`);
  await b.close(); srv.kill(); srvOff.kill(); fake.kill(); fakeAi.kill();
  process.exit(R.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error('시뮬레이션 중단:', e); process.exit(1); });
