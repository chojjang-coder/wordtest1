// 새 버전 감지·업데이트 시뮬레이션: 서버를 새 버전으로 바꿔 끼웠을 때, 열려 있던 옛 화면이 알아채고 업데이트하는가(단어는 그대로)
// 실행: NODE_PATH=$(npm root -g) node tests/appupdate-sim.cjs
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const APP = path.join(__dirname, '..');
const PORT = 3117, URL = `http://localhost:${PORT}/`;
const R = []; const check = (n, ok, d = '') => { R.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} | ${n}${d ? ' | ' + d : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let srv = null;
async function startServer(version) {
  if (srv) { srv.kill(); await sleep(500); }
  srv = spawn('node', ['server.mjs'], { cwd: APP, env: { ...process.env, ACCESS_CODE: 'test', MOCK_EXTRACT: '1', PORT: String(PORT), APP_VERSION: version } });
  let log = ''; srv.stdout.on('data', (d) => (log += d)); srv.stderr.on('data', (d) => (log += d));
  await sleep(1000);
  if (/EADDRINUSE/.test(log)) { console.error('포트 사용 중: pkill -f "node server.mjs" 후 다시 실행하세요'); process.exit(2); }
}
const DATA = { version: 2, folders: [{ id: 'f', name: '2026-12-02-1', date: '2026-12-02', created: 1 }],
  words: [{ id: 'w1', folderId: 'f', en: 'borrow', ko: '빌리다', box: 2, due: '2026-12-09', added: '2026-12-02', right: 3, wrong: 0 }], stats: { xp: 40, days: {}, goals: {}, badges: [], goal: 10 } };

(async () => {
  await startServer('v1');
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 800 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('dialog', (d) => d.accept());
  await p.goto(URL);
  await p.evaluate((d) => { localStorage.setItem('wordsnap.code', 'test'); localStorage.setItem('wordsnap.v1', JSON.stringify(d)); }, DATA);
  await p.reload();
  await p.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 8000 }).catch(() => {});
  await p.reload(); await sleep(300);
  const ver = () => p.evaluate(() => window.WORDSNAP_VERSION);
  const words = () => p.evaluate(() => (JSON.parse(localStorage.getItem('wordsnap.v1') || '{}').words || []).length);
  check('[1] 처음 화면은 서버와 같은 버전(v1), 안내 배너 없음', (await ver()) === 'v1' && (await p.locator('.upd').count()) === 0);

  // 설정 화면에 버전 표시
  await p.click('#tabs [data-go=settings]');
  check('[2] 설정 > 앱 정보에 버전 표시와 새로고침 버튼', (await p.textContent('body')).includes('버전: v1') && (await p.locator('[data-act=apply-update]').count()) === 1);
  await p.click('#tabs [data-go=home]');

  // 서버를 새 버전(v2)으로 교체한 상태에서, 옛 화면이 열려 있는 채로 다시 돌아온 상황
  await startServer('v2');
  await p.evaluate(() => window.WORDSNAP_checkUpdate(true));
  await p.waitForFunction(() => window.WORDSNAP_VERSION === 'v2', null, { timeout: 10000 }).catch(() => {});
  check('[3] 아무것도 하지 않던 중이면 새 버전(v2)을 스스로 받아 화면이 바뀜', (await ver()) === 'v2', `버전=${await ver()}`);
  check('[3] 업데이트해도 저장된 단어·학습 기록은 그대로', (await words()) === 1 && (await p.evaluate(() => JSON.parse(localStorage.getItem('wordsnap.v1')).words[0].box)) === 2);
  check('[3] 접속 코드도 그대로', (await p.evaluate(() => localStorage.getItem('wordsnap.code'))) === 'test');

  // 학습 중에는 방해하지 않고 배너만 보여 준다
  await p.evaluate(() => localStorage.removeItem('wordsnap.updTry'));
  await p.click('#tabs [data-go=study]'); await p.locator('[data-start=flash]').first().click();
  await startServer('v3');
  await p.evaluate(() => window.WORDSNAP_checkUpdate(true)); await sleep(800);
  check('[4] 학습 중에는 자동으로 바꾸지 않고, 배너만 표시(버전은 v2 유지)', (await ver()) === 'v2' && (await p.locator('.upd').count()) === 1 && (await p.locator('[data-act=flip]').count()) === 1);
  await p.click('.upd');
  await p.waitForFunction(() => window.WORDSNAP_VERSION === 'v3', null, { timeout: 10000 }).catch(() => {});
  check('[4] 배너를 누르면 v3로 업데이트, 단어는 그대로', (await ver()) === 'v3' && (await words()) === 1 && (await p.locator('.upd').count()) === 0);

  // 반복 방지: 방금 자동 업데이트를 했는데도 다르면(서버/캐시 문제) 계속 새로고침하지 않고 배너만
  await startServer('v4');
  await p.evaluate(() => localStorage.setItem('wordsnap.updTry', String(Date.now())));
  const before = await p.evaluate(() => performance.timeOrigin);
  await p.evaluate(() => window.WORDSNAP_checkUpdate(true)); await sleep(1000);
  const after = await p.evaluate(() => performance.timeOrigin);
  check('[5] 방금 자동 업데이트했다면 반복해서 새로고침하지 않고 배너만 표시', before === after && (await p.locator('.upd').count()) === 1 && (await ver()) === 'v3');

  // 설정의 수동 새로고침
  await p.click('#tabs [data-go=settings]');
  check('[6] 설정 화면에도 "새 버전이 있어요" 표시', (await p.textContent('body')).includes('새 버전이 있어요'));
  await p.click('.card [data-act=apply-update]');
  await p.waitForFunction(() => window.WORDSNAP_VERSION === 'v4', null, { timeout: 10000 }).catch(() => {});
  check('[6] 앱 새로고침 버튼으로 최신(v4) 받기, 단어 그대로', (await ver()) === 'v4' && (await words()) === 1);

  // 화면 파일 캐시가 정말 새로 채워졌는가: 오프라인에서도 새 버전으로 열린다
  await p.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 5000 }).catch(() => {});
  await p.reload(); await sleep(500);
  await ctx.setOffline(true); await p.reload().catch(() => {}); await sleep(500);
  check('[7] 업데이트 후 오프라인으로 열어도 새 버전(v4)으로 열림', (await ver()) === 'v4');
  await ctx.setOffline(false);

  check('페이지 스크립트 오류 없음', errs.length === 0, errs.join(' / '));
  console.log(`\n업데이트 합계: ${R.filter(Boolean).length}/${R.length} 통과`);
  await b.close(); srv.kill();
  process.exit(R.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error('시뮬레이션 중단:', e); if (srv) srv.kill(); process.exit(1); });
