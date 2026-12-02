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
  // 이전 실행이 남긴 옛 서버에 연결해 엉뚱한 결과를 내는 일을 막는다
  if (/EADDRINUSE/.test(log)) { console.error(`포트 ${env.PORT}가 이미 사용 중입니다. 남은 서버를 종료한 뒤 다시 실행하세요: pkill -f "node server.mjs"`); process.exit(2); }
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

// ---- 시작할 때 API 키 인증 확인(토큰이 들지 않는 모델 조회) ----
const FK = { ANTHROPIC_BASE_URL: 'http://localhost:4999' };
const statusAi = async (port) => (await (await fetch(`http://localhost:${port}/api/status`, { headers: { 'x-access-code': 'test' } })).json()).ai;
await scenario('ok');
s = await startServer({ PORT: '3210', ANTHROPIC_API_KEY: 'sk-ant-api03-FAKEKEY1234567890', ...FK });
check('[인증확인] 정상 키: 시작 기록에 "성공"(messages 경로), 상태 ai=ok', s.getLog().includes('API 키 인증 확인: 성공 (messages 경로') && (await statusAi(3210)) === 'ok', s.getLog().split('\n').find((l) => l.includes('인증 확인')) || '(기록 없음)');
s.kill();
await scenario('modelcheck401');
s = await startServer({ PORT: '3210', ANTHROPIC_API_KEY: 'sk-ant-usr-SECRETPART-abcdefghijklmnopqrstuvwxyz', ...FK });
const lg = s.getLog();
check('[인증확인] 거부된 키: 기록에 "실패 (HTTP 401)", 상태 ai=bad', lg.includes('API 키 인증 확인: 실패 (HTTP 401)') && (await statusAi(3210)) === 'bad', lg.split('\n').find((l) => l.includes('인증 확인')) || '');
const stFull = await (await fetch('http://localhost:3210/api/status', { headers: { 'x-access-code': 'test' } })).json();
check('[진단] /api/status에 ai·거부 코드·백업 여부·버전 포함', stFull.ai === 'bad' && stFull.aiCode === 401 && stFull.backup === false && /^[0-9a-f]{7}$/.test(stFull.version), JSON.stringify({ ai: stFull.ai, aiCode: stFull.aiCode, backup: stFull.backup, version: stFull.version }));
check('[인증확인] 키 종류는 앞부분(sk-ant-usr-…)만 기록, 키 값은 기록하지 않음, "사용 불가"로 단정하지 않음', lg.includes('sk-ant-usr-…') && !lg.includes('SECRETPART') && !lg.includes('사용 불가'), lg.split('\n').find((l) => l.includes('키 확인')) || '');
s.kill();
// 워크스페이스에 묶이지 않은 개인 키: 헤더가 없으면 거부, 환경변수로 지정하면 통과(조회·사진 변환 요청 모두에 헤더 전달)
await scenario('needsworkspace');
s = await startServer({ PORT: '3210', ANTHROPIC_API_KEY: 'sk-ant-usr-FAKEPERSONALKEY-aaaaaaaaaaaaaaaa', ...FK });
const lw = s.getLog();
check('[워크스페이스] 헤더 없이 거부되면 기록에 ANTHROPIC_WORKSPACE_ID 힌트', lw.includes('실패 (HTTP 401)') && lw.includes('ANTHROPIC_WORKSPACE_ID') && lw.includes('워크스페이스 ID: 지정 안 함') && (await statusAi(3210)) === 'bad', lw.split('\n').find((l) => l.includes('인증 확인')) || '');
s.kill();
s = await startServer({ PORT: '3210', ANTHROPIC_API_KEY: 'sk-ant-usr-FAKEPERSONALKEY-aaaaaaaaaaaaaaaa', ANTHROPIC_WORKSPACE_ID: ' "wrkspc_test01" ', ...FK });
check('[워크스페이스] ID를 지정하면(따옴표·공백은 정리) 인증 통과, ai=ok', s.getLog().includes('API 키 인증 확인: 성공') && s.getLog().includes('워크스페이스 ID: 지정됨(wrkspc_te…') && (await statusAi(3210)) === 'ok', s.getLog().split('\n').filter((l) => l.includes('워크스페이스') || l.includes('인증')).join(' | '));
const exRes = await fetch('http://localhost:3210/api/extract', { method: 'POST', headers: { 'x-access-code': 'test', 'content-type': 'application/json' }, body: JSON.stringify({ image: 'data:image/jpeg;base64,/9j/AAAA' }) });
const wsLog = JSON.parse(await (await fetch('http://localhost:4999/__log')).text());
check('[워크스페이스] 개인 키로 사진 변환도 성공(200)', exRes.status === 200, `HTTP ${exRes.status}`);
const lastMsg = wsLog.filter((x) => String(x.url).startsWith('/v1/messages')).at(-1);   // 방금 보낸 사진 변환 요청(가짜 서버의 기록에는 앞선 시험의 요청도 남아 있다)
check('[워크스페이스] 방금 보낸 사진 변환 요청에 워크스페이스 헤더가 전달됨', lastMsg?.ws === 'wrkspc_test01', JSON.stringify(lastMsg?.ws));
s.kill();
// 시작 확인은 통과했는데 실제 사진 변환만 거부되는 경우(개인 키 등): 화면에 실제 코드, 상태가 bad로 바뀌고 힌트가 남는다
for (const [sc, code] of [['api403', 403], ['api401', 401]]) {
  await scenario('ok');
  s = await startServer({ PORT: '3212', ANTHROPIC_API_KEY: 'sk-ant-usr-FAKEPERSONALKEY-aaaaaaaaaaaaaaaa', ...FK });
  const okAtStart = (await statusAi(3212)) === 'ok';
  await scenario(sc);
  const rr = await fetch('http://localhost:3212/api/extract', { method: 'POST', headers: { 'x-access-code': 'test', 'content-type': 'application/json' }, body: JSON.stringify({ image: 'data:image/jpeg;base64,/9j/AAAA' }) });
  const jj = await rr.json(); await sleep(150);
  check(`[변환 거부 ${code}] 시작 확인은 통과 → 변환만 거부: 화면에 실제 코드(오류 ${code}), 상태 bad, 힌트 기록`, okAtStart && jj.error.includes(`(오류 ${code})`) && (await statusAi(3212)) === 'bad' && s.getLog().includes(`사진 변환 중 인증 거부(HTTP ${code})`) && s.getLog().includes('ANTHROPIC_WORKSPACE_ID'), jj.error);
  s.kill();
}
// 확인 경로 자체가 거부되면(변환은 돼도) 시작 기록에 실패가 남는다
await scenario('countfail401');
s = await startServer({ PORT: '3212', ANTHROPIC_API_KEY: 'sk-ant-api03-FAKEKEY1234567890', ...FK });
check('[인증확인] messages 경로(토큰 수 세기)가 거부되면 실패로 기록', s.getLog().includes('API 키 인증 확인: 실패 (HTTP 401)') && (await statusAi(3212)) === 'bad');
s.kill();
await scenario('model404');
s = await startServer({ PORT: '3210', ANTHROPIC_API_KEY: 'sk-ant-api03-FAKEKEY1234567890', ...FK });
check('[인증확인] 모델 이름이 틀리면 404 안내(CLAUDE_MODEL 확인)', s.getLog().includes('찾을 수 없어요 (HTTP 404)') && (await statusAi(3210)) === 'bad');
s.kill();
await scenario('ok');
s = await startServer({ PORT: '3210', ANTHROPIC_API_KEY: 'sk-ant-api03-FAKEKEY1234567890', ANTHROPIC_BASE_URL: 'http://localhost:1' });
check('[인증확인] 연결할 수 없으면 "확인하지 못함"(키 오류로 단정하지 않음), 서버는 정상', s.getLog().includes('확인하지 못함') && (await statusAi(3210)) === 'unknown' && (await fetch('http://localhost:3210/api/health')).status === 200);
s.kill();
s = await startServer({ PORT: '3210', MOCK_EXTRACT: '1' });
check('[인증확인] 테스트(MOCK) 모드는 확인을 건너뜀(ai=mock)', (await statusAi(3210)) === 'mock');
s.kill();

// ---- 앱 버전(새 버전 감지) ----
s = await startServer({ PORT: '3211', MOCK_EXTRACT: '1' });
const v1 = (await (await fetch('http://localhost:3211/api/health')).json()).version;
const appJs = await (await fetch('http://localhost:3211/app.js')).text();
check('[버전] health가 버전을 알려 줌(7자리 해시)', /^[0-9a-f]{7}$/.test(v1), v1);
check('[버전] app.js에 같은 버전이 들어가고 자리표시자는 남지 않음', appJs.includes(`const APP_VERSION = '${v1}'`) && !appJs.includes("'__APP_VERSION__'"));
s.kill();
s = await startServer({ PORT: '3211', MOCK_EXTRACT: '1' });
check('[버전] 서버를 다시 시작해도 같은 버전(파일이 같으면)', (await (await fetch('http://localhost:3211/api/health')).json()).version === v1);
s.kill();
s = await startServer({ PORT: '3211', MOCK_EXTRACT: '1', APP_VERSION: 'abc1234' });
check('[버전] APP_VERSION 환경변수로 지정 가능', (await (await fetch('http://localhost:3211/api/health')).json()).version === 'abc1234' && (await (await fetch('http://localhost:3211/app.js')).text()).includes("'abc1234'"));
const hdr = (await fetch('http://localhost:3211/app.js')).headers.get('cache-control');
check('[버전] app.js는 항상 새로 확인하도록(no-cache)', hdr === 'no-cache', hdr);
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

// ---- 그룹 E: 서버 자동 백업 (가짜 Upstash) ----
const up = spawn('node', [`${APP}/tests/fake-upstash.cjs`], { stdio: 'ignore' });
await sleep(400);
const U = 'http://localhost:4997';
const upPost = (p, o) => fetch(U + p, { method: 'POST', body: JSON.stringify(o) });
const upDump = async () => (await fetch(U + '/__dump')).json();
const bk = (port, method, p = '', body, code = 'test') => fetch(`http://localhost:${port}/api/backup${p}`, {
  method, headers: { 'x-access-code': code, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
const D = (n, extra = {}) => ({ version: 2, folders: [{ id: 'f1', name: '2026-12-02-1', date: '2026-12-02', created: 1 }],
  words: Array.from({ length: n }, (_, i) => ({ id: 'w' + i, folderId: 'f1', en: 'word' + i, ko: '뜻' + i, box: 0, due: '2026-12-02', added: '2026-12-02', right: 0, wrong: 0 })), stats: { xp: 0, days: {}, goals: {}, badges: [], goal: 10 }, ...extra });

// 설정이 없으면 꺼짐으로 안내
s = await startServer({ PORT: '3207', MOCK_EXTRACT: '1' });
let r = await bk(3207, 'GET', '/status'); let j = await r.json();
check('[백업] 저장소 설정이 없으면 enabled:false', r.status === 200 && j.enabled === false, JSON.stringify(j));
r = await bk(3207, 'PUT', '', { baseRev: 0, data: D(2) });
check('[백업] 설정이 없을 때 저장 요청은 안내와 함께 거부(501)', r.status === 501, `HTTP ${r.status}`);
s.kill();

await upPost('/__reset', {});
const BENV = { PORT: '3208', MOCK_EXTRACT: '1', UPSTASH_REDIS_REST_URL: U, UPSTASH_REDIS_REST_TOKEN: 'tok-test' };
s = await startServer(BENV);
check('[진단] 백업 설정이 있으면 /api/status의 backup=true', (await (await fetch('http://localhost:3208/api/status', { headers: { 'x-access-code': 'test' } })).json()).backup === true);
check('[백업] 시작 기록: 사용 중 표시, 토큰 값은 기록하지 않음', s.getLog().includes('서버 백업: 사용') && !s.getLog().includes('tok-test'));

r = await bk(3208, 'GET', '/status', undefined, 'wrong');
check('[백업] 접속 코드 없이는 상태도 볼 수 없음(401)', r.status === 401);
r = await bk(3208, 'GET'); 
check('[백업] 백업이 없을 때 조회 → 404 안내', r.status === 404 && (await r.json()).error.includes('없어요'));

r = await bk(3208, 'PUT', '', { baseRev: 0, data: D(3) }); j = await r.json();
check('[백업] 첫 저장 → rev 1, 단어 3개·폴더 1개 기록', r.status === 200 && j.meta.rev === 1 && j.meta.words === 3 && j.meta.folders === 1, JSON.stringify(j.meta));
r = await bk(3208, 'GET'); j = await r.json();
check('[백업] 저장한 내용 그대로 조회', r.status === 200 && j.rev === 1 && j.data.words.length === 3 && j.data.words[2].ko === '뜻2');

r = await bk(3208, 'PUT', '', { baseRev: 0, data: D(5) }); j = await r.json();
check('[백업] 오래된 번호(baseRev 0)로 덮어쓰려 하면 충돌(409), 서버 내용 유지', r.status === 409 && j.meta.rev === 1 && (await (await bk(3208, 'GET')).json()).data.words.length === 3, `HTTP ${r.status}`);
r = await bk(3208, 'PUT', '', { baseRev: 1, data: D(5) }); j = await r.json();
check('[백업] 최신 번호(baseRev 1)로는 저장 → rev 2', r.status === 200 && j.meta.rev === 2 && j.meta.words === 5);

r = await bk(3208, 'PUT', '', { baseRev: 2, data: D(0, { folders: [] }) });
check('[백업] 빈 단어장은 저장 거부(서버 백업을 지우지 않도록, 400)', r.status === 400 && (await bk(3208, 'GET').then((x) => x.json())).data.words.length === 5);
r = await bk(3208, 'PUT', '', { baseRev: 2, data: { words: 'x' } });
check('[백업] 형식이 틀린 데이터는 거부(400)', r.status === 400);
const bigData = D(1); bigData.words[0].en = 'x'.repeat(900 * 1024);
r = await bk(3208, 'PUT', '', { baseRev: 2, data: bigData });
check('[백업] 너무 큰 데이터는 거부(413)', r.status === 413, `HTTP ${r.status}`);
r = await bk(3208, 'PUT', '', { baseRev: 2, data: D(1) });
check('[백업] 거부된 요청 뒤에도 서버가 정상', (await fetch('http://localhost:3208/api/health')).status === 200);
await bk(3208, 'PUT', '', { baseRev: 3, data: D(5) });   // 3: 위 성공 저장 1건 이후 상태 맞추기

// 날짜가 바뀐 뒤 첫 저장 → 전날 상태가 사본으로 남는다
const dump0 = await upDump();
const metaNow = JSON.parse(dump0['wordsnap:v1:meta']); const latestNow = dump0['wordsnap:v1:latest'];
const yMeta = { ...metaNow, updatedAt: '2026-11-20T03:00:00.000Z' };
await upPost('/__seed', { key: 'wordsnap:v1:meta', value: JSON.stringify(yMeta) });
await upPost('/__seed', { key: 'wordsnap:v1:latest', value: JSON.stringify({ ...JSON.parse(latestNow), updatedAt: yMeta.updatedAt }) });
r = await bk(3208, 'PUT', '', { baseRev: yMeta.rev, data: D(7) }); j = await r.json();
check('[백업] 날짜가 바뀐 뒤 첫 저장 성공', r.status === 200 && j.meta.words === 7);
r = await bk(3208, 'GET', '/status'); j = await r.json();
check('[백업] 전날 상태가 날짜별 사본으로 남음(목록에 2026-11-20)', j.snaps.length === 1 && j.snaps[0].date === '2026-11-20' && j.snaps[0].words === yMeta.words, JSON.stringify(j.snaps));
r = await bk(3208, 'GET', '?snap=2026-11-20'); j = await r.json();
check('[백업] 사본 조회: 전날 단어 수 그대로, 최신본은 영향 없음', r.status === 200 && j.data.words.length === yMeta.words && (await (await bk(3208, 'GET')).json()).data.words.length === 7, `사본 ${j.data?.words?.length}개`);
r = await bk(3208, 'GET', '?snap=../etc');
check('[백업] 잘못된 사본 날짜 형식은 거부(400)', r.status === 400);
r = await bk(3208, 'GET', '?snap=2020-01-01');
check('[백업] 없는 사본은 404', r.status === 404);
const dumpKeys = Object.keys(await upDump()).sort();
check('[백업] 저장소 키 구성(latest·meta·snap·snapindex)', dumpKeys.join() === ['wordsnap:v1:idx'.replace('idx', 'latest'), 'wordsnap:v1:meta', 'wordsnap:v1:snap:2026-11-20', 'wordsnap:v1:snapindex'].sort().join(), dumpKeys.join());

r = await bk(3208, 'DELETE'); 
const afterDel = await bk(3208, 'GET');
check('[백업] 삭제하면 최신 백업이 사라지고, 날짜별 사본은 남음', r.status === 200 && afterDel.status === 404 && (await (await bk(3208, 'GET', '?snap=2026-11-20')).json()).data.words.length === yMeta.words);
r = await bk(3208, 'PUT', '', { baseRev: 0, data: D(2) }); j = await r.json();
check('[백업] 삭제 뒤 새로 시작(baseRev 0)하면 rev 1부터', r.status === 200 && j.meta.rev === 1);

// 저장소가 죽었을 때
await upPost('/__fail', { mode: 'down' });
r = await bk(3208, 'PUT', '', { baseRev: 1, data: D(2) }); j = await r.json();
check('[백업] 저장소 연결 실패 → 안내(502), 서버는 계속 동작', r.status === 502 && j.error.includes('연결하지 못했어요') && (await fetch('http://localhost:3208/api/health')).status === 200, j.error);
await upPost('/__fail', { mode: 'ok' });
s.kill();

// 토큰이 틀린 경우: 토큰 값은 응답·기록에 드러나지 않는다
s = await startServer({ ...BENV, UPSTASH_REDIS_REST_TOKEN: 'secret-wrong-token-123' });
r = await bk(3208, 'PUT', '', { baseRev: 0, data: D(2) }); const txt = await r.text();
check('[백업] 저장소 토큰이 틀리면 안내(502) + 토큰 값은 응답·기록에 노출 안 됨', r.status === 502 && txt.includes('접속 정보') && !txt.includes('secret-wrong-token') && !s.getLog().includes('secret-wrong-token'), txt.slice(0, 80));
s.kill();
up.kill();

fake.kill();
console.log(`\n서버 합계: ${R.filter(Boolean).length}/${R.length} 통과`);
process.exit(0);
