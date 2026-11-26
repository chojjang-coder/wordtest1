// 아이폰처럼 공유 기능이 있는 기기 → 공유 시트로 백업 파일 전달 / 취소해도 오류 없음
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext();
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.addInitScript(() => {
    window.__shared = null; window.__cancel = false;
    navigator.canShare = (d) => !!(d && d.files && d.files.length);
    navigator.share = async (d) => { if (window.__cancel) throw new DOMException('cancel', 'AbortError'); window.__shared = { name: d.files[0].name, type: d.files[0].type, text: await d.files[0].text() }; };
  });
  await p.goto('http://localhost:3113/');
  await p.evaluate(() => localStorage.setItem('wordsnap.v1', JSON.stringify({ words: [{ id: 'a', en: 'borrow', ko: '빌리다', box: 2, due: '2026-12-01', added: '2026-11-20', right: 2, wrong: 0 }], stats: { xp: 20, days: {}, goals: {}, badges: [], goal: 10 } })));
  await p.reload(); await p.click('[data-go=settings]'); await p.click('[data-act=export]'); await p.waitForTimeout(300);
  const s = await p.evaluate(() => window.__shared);
  const ok = s && s.name.endsWith('.json') && JSON.parse(s.text).words[0].en === 'borrow';
  console.log(`${ok ? 'PASS' : 'FAIL'} | [아이폰 백업] 공유 시트로 JSON 파일 전달 | ${s ? s.name + ' ' + s.type : '호출 안 됨'}`);
  await p.evaluate(() => { window.__cancel = true; window.__shared = null; });
  let downloaded = false; p.on('download', () => (downloaded = true));
  await p.click('[data-act=export]'); await p.waitForTimeout(500);
  console.log(`${!downloaded && errs.length === 0 ? 'PASS' : 'FAIL'} | [아이폰 백업] 공유 취소 시 오류·중복 다운로드 없음 | 다운로드=${downloaded} 오류=${errs.join('/')}`);
  await b.close();
})();
