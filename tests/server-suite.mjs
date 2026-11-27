import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
const APP = new URL('..', import.meta.url).pathname.replace(/\/$/, '');
const R = [];
const check = (name, ok, detail = '') => { R.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ' | ' + detail : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fake = spawn('node', [`${APP}/tests/fake-anthropic.cjs`], { stdio: 'ignore' });

async function startServer(env) {
  try { fs.unlinkSync(`${APP}/data/usage.json`); } catch {}
  const p = spawn('node', ['server.mjs'], { cwd: APP, env: { ...process.env, ACCESS_CODE: 'test', ...env } });
  let log = ''; p.stdout.on('data', (d) => (log += d)); p.stderr.on('data', (d) => (log += d));
  await sleep(900);
  p.getLog = () => log;
  return p;
}
const alive = async (port) => { try { return (await fetch(`http://localhost:${port}/api/status`, { headers: { 'x-access-code': 'test' } })).status === 200; } catch { return false; } };
const scenario = (s) => fetch('http://localhost:4999/__scenario', { method: 'POST', body: s });
const extract = (port, extra = {}) => fetch(`http://localhost:${port}/api/extract`, { method: 'POST',
  headers: { 'x-access-code': 'test', 'content-type': 'application/json', ...extra }, body: JSON.stringify({ image: 'data:image/jpeg;base64,/9j/AAAA' }) });

// ---- 그룹 A: 실제 코드 경로(가짜 API) ----
let s = await startServer({ PORT: '3201', ANTHROPIC_API_KEY: 'sk-fake', ANTHROPIC_BASE_URL: 'http://localhost:4999', DAILY_LIMIT: '20' });
const cases = [
  ['ok', 200, (b) => b.entries.length === 3 && b.entries[0].en === 'achieve'],
  ['refusal', 422, (b) => b.error.includes('처리할 수 없습니다')],
  ['max_tokens', 422, (b) => b.error.includes('나누어')],
  ['badjson', 502, (b) => b.error.includes('잠시 후')],
  ['api400', null, (b) => /[가-힣]/.test(b.error) && !/invalid_request_error|\{/.test(b.error)],
  ['api401', 502, (b) => b.error.includes('API 키')],
  ['credit', 502, (b) => b.error.includes('크레딧')],
  ['api529', 502, (b) => b.error.includes('잠시 후')],
];
for (const [sc, st, fn] of cases) {
  await scenario(sc);
  const r = await extract(3201); const b = await r.json();
  check(`[API ${sc}] 사용자 안내 메시지`, (st === null || r.status === st) && fn(b), `HTTP ${r.status} ${JSON.stringify(b).slice(0, 110)}`);
}
const sent = JSON.parse(await (await fetch('http://localhost:4999/__log')).text()).at(-1);
check('[모델] 기본 모델 = claude-sonnet-5-5, effort low, 구조화 출력 유지', sent.model === 'claude-sonnet-5-5' && sent.output_config?.effort === 'low' && sent.output_config?.format?.type === 'json_schema' && sent.thinking === undefined, JSON.stringify({ model: sent.model, effort: sent.output_config?.effort, thinking: sent.thinking }));
check('[모델] 거부 시 대체 모델(fallbacks: default) + 베타 헤더', sent.fallbacks === 'default' && sent.beta.split(',').map((x) => x.trim()).includes('server-side-fallback-2026-07-01'), `fallbacks=${JSON.stringify(sent.fallbacks)} beta=${sent.beta}`);
const rem = await (await fetch('http://localhost:3201/api/status', { headers: { 'x-access-code': 'test' } })).json();
check('[API] 실패 요청은 횟수에서 제외(성공 1건만 차감)', rem.remaining === 19, `남은 ${rem.remaining}`);

// 잘못된 주소들 → 서버 생존
for (const path of ['/%E0%A4%A', '/%', '/%2e%2e/server.mjs', '/..%2fserver.mjs', '/data/usage.json']) {
  let st; try { st = (await fetch('http://localhost:3201' + path)).status; } catch (e) { st = 'conn-error'; }
  const ok = await alive(3201);
  check(`[B1] 잘못된 주소 ${path} 후 서버 생존`, ok && [400, 403, 404].includes(st), `HTTP ${st}, 생존=${ok}`);
  if (!ok) { s = await startServer({ PORT: '3201', ANTHROPIC_API_KEY: 'sk-fake', ANTHROPIC_BASE_URL: 'http://localhost:4999' }); }
}
s.kill();

// ---- 키 붙여 넣기 실수(앞뒤 공백·줄바꿈·따옴표) ----
for (const [label, key] of [['앞 공백', ' sk-ant-api03-GOODKEY'], ['뒤 줄바꿈', 'sk-ant-api03-GOODKEY\n'], ['따옴표', '"sk-ant-api03-GOODKEY"']]) {
  s = await startServer({ PORT: '3206', ANTHROPIC_API_KEY: key, ANTHROPIC_BASE_URL: 'http://localhost:4999' });
  await scenario('authcheck');
  const r = await extract(3206);
  check(`[키] ${label} 포함 키도 정상 인증`, r.status === 200, `HTTP ${r.status}`);
  check(`[키] ${label}: 시작 기록에 키 종류·길이만 표시(키 값 노출 없음)`, /API 키 확인: 일반 API 키, 20자/.test(s.getLog()) && !s.getLog().includes('GOODKEY'), s.getLog().split('\n').find((l) => l.includes('API 키')) || '(기록 없음)');
  s.kill();
}

// ---- 그룹 B: 하루 한도 경쟁 ----
s = await startServer({ PORT: '3202', MOCK_EXTRACT: '1', DAILY_LIMIT: '2' });
const body = JSON.stringify({ image: 'x' });
const slow = () => new Promise((res) => {
  const req = http.request({ port: 3202, path: '/api/extract', method: 'POST', headers: { 'x-access-code': 'test', 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) } },
    (r) => { r.resume(); r.on('end', () => res(r.statusCode)); });
  req.on('error', () => res('err')); req.flushHeaders(); setTimeout(() => req.end(body), 300);
});
const sts = await Promise.all([1, 2, 3, 4, 5].map(slow));
check('[B3] 한도 2장, 느린 동시요청 5건 → 2건만 성공', sts.filter((x) => x === 200).length === 2, sts.join(','));
const after = await (await fetch('http://localhost:3202/api/status', { headers: { 'x-access-code': 'test' } })).json();
check('[B3] 기록된 사용 횟수 = 한도', after.remaining === 0, `남은 ${after.remaining}`);
// 본문이 잘못된 요청은 횟수를 쓰지 않음
s.kill(); s = await startServer({ PORT: '3202', MOCK_EXTRACT: '1', DAILY_LIMIT: '2' });
await fetch('http://localhost:3202/api/extract', { method: 'POST', headers: { 'x-access-code': 'test' }, body: '{bad json' });
const r2 = await (await fetch('http://localhost:3202/api/status', { headers: { 'x-access-code': 'test' } })).json();
check('[B3] 잘못된 본문은 횟수 미차감', r2.remaining === 2, `남은 ${r2.remaining}`);
s.kill();

// ---- 그룹 C: 접속 코드 추측 방지 ----
s = await startServer({ PORT: '3203', MOCK_EXTRACT: '1' });
let locked = 0;
for (let i = 0; i < 20; i++) if ((await fetch('http://localhost:3203/api/status', { headers: { 'x-access-code': 'w' + i, 'x-forwarded-for': `10.0.0.${i}` } })).status === 429) locked++;
check('[B4] X-Forwarded-For 위조로 20회 오입력 → 잠금 발생', locked >= 15, `잠금 응답 ${locked}회`);
s.kill();
s = await startServer({ PORT: '3203', MOCK_EXTRACT: '1' });
const seq = [];
for (let i = 0; i < 7; i++) seq.push((await fetch('http://localhost:3203/api/status', { headers: { 'x-access-code': 'bad' } })).status);
check('[B4] 같은 곳에서 5회 오입력 후 잠금', seq.join(',') === '401,401,401,401,401,429,429', seq.join(','));
s.kill();
// 프록시 뒤(TRUST_PROXY=1): 프록시가 붙인 마지막 주소 기준
s = await startServer({ PORT: '3203', MOCK_EXTRACT: '1', TRUST_PROXY: '1' });
for (let i = 0; i < 5; i++) await fetch('http://localhost:3203/api/status', { headers: { 'x-access-code': 'bad', 'x-forwarded-for': `1.1.1.${i}, 9.9.9.9` } });
const lockedA = (await fetch('http://localhost:3203/api/status', { headers: { 'x-access-code': 'test', 'x-forwarded-for': '5.5.5.5, 9.9.9.9' } })).status;
const otherB = (await fetch('http://localhost:3203/api/status', { headers: { 'x-access-code': 'test', 'x-forwarded-for': '9.9.9.9, 8.8.8.8' } })).status;
check('[B4] 프록시 모드: 앞부분 위조 무시, 실제 주소(9.9.9.9) 잠금', lockedA === 429, `HTTP ${lockedA}`);
check('[B4] 프록시 모드: 다른 실제 주소는 정상 이용', otherB === 200, `HTTP ${otherB}`);
s.kill();

// 주소를 계속 바꾸는 추측(프록시가 위조 주소를 그대로 넘기는 최악의 경우) → 전체 잠금
s = await startServer({ PORT: '3204', MOCK_EXTRACT: '1', TRUST_PROXY: '1' });
let g429 = 0;
for (let i = 0; i < 40; i++) if ((await fetch('http://localhost:3204/api/status', { headers: { 'x-access-code': 'g' + i, 'x-forwarded-for': `7.7.${i}.1` } })).status === 429) g429++;
check('[B4] 주소를 바꿔 가며 40회 오입력 → 30회 이후 전체 잠금', g429 === 10, `잠금 응답 ${g429}회`);
s.kill();

// ---- 그룹 D: 배포 점검 ----
s = await startServer({ PORT: '3205', MOCK_EXTRACT: '1' });
const h = await fetch('http://localhost:3205/api/health');
check('[배포] /api/health 응답(코드 없이)', h.status === 200, `HTTP ${h.status}`);
s.kill();

fake.kill();
console.log(`\n서버 합계: ${R.filter(Boolean).length}/${R.length} 통과`);
process.exit(0);
