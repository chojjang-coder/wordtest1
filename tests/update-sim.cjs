// 새 버전 배포 → 아이폰에서 앱을 두 번 열면 새 버전이 반영되는가
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const APPJS = path.join(__dirname, '../public/app.js');
const MARK = "\n;window.__ver = 'NEW';\n";
(async () => {
  const orig = fs.readFileSync(APPJS, 'utf8');
  const b = await chromium.launch();
  const ctx = await b.newContext();
  try {
    const p = await ctx.newPage();
    await p.goto('http://localhost:3400/');
    await p.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 8000 }).catch(() => p.reload());
    await p.reload(); await p.waitForTimeout(500);
    fs.writeFileSync(APPJS, orig + MARK);                       // 새 버전 배포
    await p.reload(); await p.waitForTimeout(800);               // 1회차: 이전 버전 + 뒤에서 새 버전 받기
    await p.reload(); await p.waitForTimeout(300);               // 2회차
    const v = await p.evaluate(() => window.__ver || 'OLD');
    console.log(`${v === 'NEW' ? 'PASS' : 'FAIL'} | [업데이트] 새 버전 배포 후 두 번째 실행에서 반영 | ${v}`);
  } finally { fs.writeFileSync(APPJS, orig); await b.close(); }
})();
