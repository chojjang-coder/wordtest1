// 서버가 잠들어 응답이 10초 늦을 때, 홈 화면 아이콘으로 연 앱이 몇 초 만에 뜨는가
const { chromium } = require('playwright'); const fs = require('fs');
const DELAY_FILE = process.argv[2];
(async () => {
  fs.writeFileSync(DELAY_FILE, '0');
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 800 } });
  const p = await ctx.newPage();
  await p.goto('http://localhost:3400/');
  await p.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 8000 }).catch(() => p.reload());
  await p.waitForTimeout(500); await p.reload(); await p.waitForTimeout(500);
  await p.close();
  fs.writeFileSync(DELAY_FILE, '10000');           // 서버 잠듦
  const p2 = await ctx.newPage();
  const t0 = Date.now();
  await p2.goto('http://localhost:3400/', { waitUntil: 'commit', timeout: 30000 });
  await p2.waitForSelector('.ring', { timeout: 30000 });
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  console.log(`${Number(sec) < 3 ? 'PASS' : 'FAIL'} | [잠자기] 서버 응답 10초 지연 시 앱 화면 표시 | ${sec}초`);
  // 화면은 이전 버전이라도, 다음 실행 때 새 버전이 반영되어야 함
  fs.writeFileSync(DELAY_FILE, '0');
  await b.close();
})();
