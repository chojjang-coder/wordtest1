// WordSnap 서버: 정적 파일 제공 + 사진 → 단어·뜻 변환(Claude 비전) 프록시
// 사진과 변환 결과는 저장하지 않으며, API 키는 서버 환경변수로만 보관합니다.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { createBackup, BackupError, MAX_BACKUP_BYTES } from './backup.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const USAGE_FILE = path.join(__dirname, 'data', 'usage.json');

const PORT = Number(process.env.PORT || 3000);
const MOCK = process.env.MOCK_EXTRACT === '1';
const ACCESS_CODE = process.env.ACCESS_CODE || '';
const DAILY_LIMIT = Number(process.env.DAILY_LIMIT || 10);
const MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';
const MAX_BODY = 8 * 1024 * 1024;

// 앱 버전: 화면 파일 내용의 해시(배포할 때마다 달라지고, 서버가 다시 시작돼도 같다). 앱이 자기 버전과 비교해 새 버전을 알아챈다.
async function computeAppVersion() {
  if (process.env.APP_VERSION) return String(process.env.APP_VERSION).slice(0, 16);
  const h = crypto.createHash('sha1');
  for (const f of ['index.html', 'app.js', 'style.css', 'sw.js', 'manifest.webmanifest']) {
    try { h.update(await fs.readFile(path.join(PUBLIC_DIR, f))); } catch {}
  }
  return h.digest('hex').slice(0, 7);
}
const APP_VERSION = await computeAppVersion();
console.log(`앱 버전: ${APP_VERSION}`);
const MAX_FAILS = 5;                 // 같은 주소에서 연속 오입력 허용 횟수
const LOCK_MS = 15 * 60 * 1000;
const GLOBAL_MAX_FAILS = 30;         // 주소와 상관없이 1시간 동안 허용하는 오입력 총합
const GLOBAL_WINDOW_MS = 60 * 60 * 1000;
const GLOBAL_LOCK_MS = 30 * 60 * 1000;

if (!ACCESS_CODE) {
  console.error('ACCESS_CODE 환경변수(접속 코드)를 설정해야 서버를 시작할 수 있습니다.');
  process.exit(1);
}
if (!MOCK && !process.env.ANTHROPIC_API_KEY) {
  console.error('ANTHROPIC_API_KEY 환경변수가 없습니다. (테스트만 하려면 MOCK_EXTRACT=1)');
  process.exit(1);
}

// 붙여 넣기 실수(앞뒤 공백·따옴표)를 정리하고, 키 값은 숨긴 채 종류와 길이만 기록한다
const RAW_KEY = process.env.ANTHROPIC_API_KEY || '';
const API_KEY = RAW_KEY.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
const keyKind = (k) =>
  k.startsWith('sk-ant-api') ? '일반 API 키'
  : k.startsWith('sk-ant-admin') ? '관리자 키(사진 변환에는 보통 쓸 수 없음)'
  : k.startsWith('sk-ant-') ? `알려진 API 키 형식이 아님(${k.split('-').slice(0, 3).join('-')}-…) — 아래 "API 키 인증 확인" 결과를 보세요`
  : '알 수 없는 형식(sk-ant-로 시작해야 함)';
if (!MOCK) console.log(`API 키 확인: ${keyKind(API_KEY)}, ${API_KEY.length}자${API_KEY !== RAW_KEY.trim() ? ' (앞뒤 따옴표 제거함)' : ''}`);
// 개인 키(sk-ant-usr-…)처럼 워크스페이스에 묶이지 않은 키는 요청마다 워크스페이스 ID를 헤더로 보내야 할 수 있다.
const WORKSPACE_ID = (process.env.ANTHROPIC_WORKSPACE_ID || '').trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim();
if (!MOCK) console.log(`워크스페이스 ID: ${WORKSPACE_ID ? `지정됨(${WORKSPACE_ID.slice(0, 9)}…, ${WORKSPACE_ID.length}자)` : '지정 안 함'}`);
const client = MOCK ? null : new Anthropic({
  apiKey: API_KEY,
  defaultHeaders: WORKSPACE_ID ? { 'anthropic-workspace-id': WORKSPACE_ID } : undefined,
});
// 인증이 거부됐을 때 알려 줄 힌트
const wsHint = () => !WORKSPACE_ID && !API_KEY.startsWith('sk-ant-api')
  ? ' / 힌트: 이 키는 워크스페이스에 묶이지 않은 개인 키일 수 있어요. 환경변수 ANTHROPIC_WORKSPACE_ID에 콘솔의 워크스페이스 ID(wrkspc_… 형태)를 넣어 보세요'
  : WORKSPACE_ID ? ' / 힌트: ANTHROPIC_WORKSPACE_ID가 이 키가 속한 워크스페이스와 맞는지 확인하세요' : '';

// 시작할 때 Anthropic에 실제로 인증해 본다. 사진 변환과 같은 messages 경로의 '토큰 수 세기'(비용 없음)를 쓴다.
// (모델 조회만으로는 개인 키처럼 경로마다 조건이 다른 키를 가려내지 못한다.) 키 값은 기록하지 않고 결과만 남긴다.
let aiState = MOCK ? 'mock' : 'unknown'; // ok | bad | unknown | mock
let aiCode = null;                         // 거부됐을 때의 HTTP 상태 코드(화면에 보여 줌)
let aiCheckedAt = 0;
async function checkAiKey() {
  if (MOCK) return;
  aiCheckedAt = Date.now();
  try {
    await client.messages.countTokens({ model: MODEL, messages: [{ role: 'user', content: 'ping' }] }, { timeout: 15000, maxRetries: 0 });
    aiState = 'ok'; aiCode = null;
    console.log(`API 키 인증 확인: 성공 (messages 경로, 모델 ${MODEL} 사용 가능)`);
  } catch (e) {
    const st = e?.status;
    if (st === 401 || st === 403) { aiState = 'bad'; aiCode = st; console.error(`API 키 인증 확인: 실패 (HTTP ${st}) — 이 키로는 사진 변환을 할 수 없어요. 키 값이나 종류를 확인하세요${wsHint()}`); }
    else if (st === 404) { aiState = 'bad'; aiCode = 404; console.error(`API 키 인증 확인: 모델 ${MODEL}을(를) 찾을 수 없어요 (HTTP 404) — CLAUDE_MODEL 값을 확인하세요`); }
    else { aiState = 'unknown'; console.error(`API 키 인증 확인: 확인하지 못함 (${st || e?.name || '연결 오류'}) — 잠시 후 다시 확인해요${st >= 400 && st < 500 ? wsHint() : ''}`); }
  }
}
checkAiKey(); // 시작을 막지 않는다

// ---------- 하루 사용 횟수 (한국 시간 기준) ----------
const kstDay = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
let usage = { day: kstDay(), count: 0 };
// 배포본(git)에는 data 폴더가 없으므로 시작할 때 만든다
await fs.mkdir(path.dirname(USAGE_FILE), { recursive: true }).catch(() => {});
try {
  const saved = JSON.parse(await fs.readFile(USAGE_FILE, 'utf8'));
  if (saved.day === usage.day) usage = saved;
} catch {}
async function saveUsage() {
  try { await fs.writeFile(USAGE_FILE, JSON.stringify(usage)); } catch {}
}
function currentUsage() {
  const d = kstDay();
  if (usage.day !== d) usage = { day: d, count: 0 };
  return usage;
}

// ---------- 접속 코드 확인 + 오입력 잠금 ----------
const fails = new Map(); // ip -> { n, until }
let globalFails = [];      // 최근 오입력 시각(주소 위조로 잠금을 피하는 추측 방지)
let globalLockUntil = 0;
// X-Forwarded-For의 앞부분은 요청자가 마음대로 쓸 수 있으므로 믿지 않는다.
// 프록시(Render·Fly.io 등) 뒤에서는 TRUST_PROXY=1: 프록시가 마지막에 덧붙인 주소만 사용한다.
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const clientIp = (req) => {
  if (TRUST_PROXY) {
    const last = String(req.headers['x-forwarded-for'] || '').split(',').pop().trim();
    if (last) return last;
  }
  return req.socket.remoteAddress || 'unknown';
};

function checkCode(req) {
  const ip = clientIp(req);
  const rec = fails.get(ip);
  if (globalLockUntil > Date.now() || (rec && rec.until > Date.now())) {
    return { ok: false, status: 429, error: '접속 코드를 여러 번 틀렸습니다. 잠시 후 다시 시도해 주세요.' };
  }
  const given = Buffer.from(String(req.headers['x-access-code'] || ''));
  const real = Buffer.from(ACCESS_CODE);
  const same = given.length === real.length && crypto.timingSafeEqual(given, real);
  if (same) { fails.delete(ip); return { ok: true }; }
  const n = (rec?.n || 0) + 1;
  fails.set(ip, n >= MAX_FAILS ? { n: 0, until: Date.now() + LOCK_MS } : { n, until: 0 });
  const now = Date.now();
  globalFails = globalFails.filter((t) => now - t < GLOBAL_WINDOW_MS);
  globalFails.push(now);
  if (globalFails.length >= GLOBAL_MAX_FAILS) {
    globalLockUntil = now + GLOBAL_LOCK_MS; globalFails = []; fails.clear();
    console.warn('접속 코드 오입력이 많아 30분간 사진 변환을 잠급니다.');
  }
  return { ok: false, status: 401, error: '접속 코드가 맞지 않습니다. 설정에서 코드를 확인해 주세요.' };
}

// ---------- 사진 → 단어·뜻 ----------
const SCHEMA = {
  type: 'object',
  properties: {
    entries: {
      type: 'array',
      items: {
        type: 'object',
        properties: { en: { type: 'string' }, ko: { type: 'string' } },
        required: ['en', 'ko'],
        additionalProperties: false,
      },
    },
  },
  required: ['entries'],
  additionalProperties: false,
};

const PROMPT = `이 사진은 학원 영어 단어 프린트입니다. 영어 단어(또는 숙어)와 그 한국어 뜻을 짝지어 모두 추출하세요.

규칙:
- en: 영어 단어 또는 숙어만 적습니다. 번호, 품사 표기(n., v., adj. 등), 발음기호는 제외합니다.
- ko: 프린트에 적힌 한국어 뜻을 그대로 적습니다. 뜻이 여러 개면 쉼표로 이어 붙입니다.
- 예문, 제목, 안내 문구 등 단어와 뜻이 아닌 내용은 제외합니다.
- 뜻이 비어 있거나(빈칸 시험지) 읽을 수 없으면 ko를 빈 문자열로 둡니다.
- 위에서 아래, 왼쪽 열에서 오른쪽 열 순서로 적습니다.
- 단어 프린트가 아니거나 읽을 수 없으면 entries를 빈 배열로 반환합니다.`;

const MOCK_ENTRIES = [
  { en: 'achieve', ko: '달성하다' }, { en: 'borrow', ko: '빌리다' },
  { en: 'confident', ko: '자신감 있는' }, { en: 'give up', ko: '포기하다' },
  { en: 'environment', ko: '환경' }, { en: 'common', ko: '흔한, 공통의' },
];

// 사용자에게 그대로 보여 줄 안내 오류. SDK의 API 오류(영문 기술 메시지)와 구분하기 위해 표시를 붙인다.
const userError = (message, status) => Object.assign(new Error(message), { status, userFacing: true });

const clean = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

async function extract(dataUrl) {
  if (MOCK) { await new Promise((r) => setTimeout(r, 700)); return MOCK_ENTRIES; }
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl || '');
  if (!m) throw userError('지원하지 않는 사진 형식입니다.', 400);

  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 8000,
    // 드물게 모델이 처리를 거부하면 서버가 정한 대체 모델로 한 번 더 시도(지원하지 않는 모델에서는 무시됨)
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } },
        { type: 'text', text: PROMPT },
      ],
    }],
  });

  if (res.stop_reason === 'refusal') {
    throw userError('이 사진은 처리할 수 없습니다. 다른 사진으로 시도해 주세요.', 422);
  }
  if (res.stop_reason === 'max_tokens') {
    throw userError('단어가 너무 많습니다. 절반씩 나누어 촬영해 주세요.', 422);
  }
  const text = res.content.find((b) => b.type === 'text')?.text ?? '{}';
  const parsed = JSON.parse(text);
  return Array.isArray(parsed.entries) ? parsed.entries : [];
}

// ---------- HTTP ----------
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon',
};

const send = (res, status, obj) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
};

function readBody(req, max = MAX_BODY, tooBig = '사진 용량이 너무 큽니다.') {
  return new Promise((resolve, reject) => {
    let size = 0, over = false, done = false; const chunks = [];
    const finish = (fn, v) => { if (!done) { done = true; fn(v); } };
    const err = () => Object.assign(new Error(tooBig), { status: 413 });
    req.on('data', (c) => {
      size += c.length;
      if (size > max) {
        over = true;
        // 한도를 넘어도 연결을 끊지 않고 끝까지 읽어 버려야 413 안내를 돌려줄 수 있다(너무 크면 끊는다)
        if (size > max * 4) { finish(reject, err()); req.destroy(); }
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => (over ? finish(reject, err()) : finish(resolve, Buffer.concat(chunks).toString('utf8'))));
    req.on('error', (e) => finish(reject, e));
    req.on('close', () => finish(reject, err()));
  });
}

async function serveStatic(req, res) {
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname); }
  catch { res.writeHead(400); return res.end(); } // 잘못된 % 인코딩
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
  try {
    let data = await fs.readFile(file);
    if (file === path.join(PUBLIC_DIR, 'app.js')) data = Buffer.from(data.toString('utf8').replace('__APP_VERSION__', APP_VERSION));
    const ext = path.extname(file);
    res.writeHead(200, {
      'content-type': MIME[ext] || 'application/octet-stream',
      // 빠른 실행은 서비스 워커 캐시가 맡는다. 브라우저가 옛 파일을 1시간씩 붙잡지 않도록 항상 확인하게 한다.
      'cache-control': ext === '.png' || ext === '.svg' ? 'public, max-age=86400' : 'no-cache',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('찾을 수 없습니다.');
  }
}

// ---------- 서버 자동 백업 ----------
const backup = createBackup({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });
console.log(`서버 백업: ${backup.enabled ? '사용(Upstash Redis)' : '꺼짐 — UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN 이 없음'}`);

async function handleBackup(req, res, url) {
  const c = checkCode(req);
  if (!c.ok) return send(res, c.status, { error: c.error });
  try {
    const sub = url.pathname.slice('/api/backup'.length);
    if (req.method === 'GET' && sub === '/status') return send(res, 200, await backup.status());
    if (!backup.enabled) return send(res, 501, { error: '서버 백업이 설정되지 않았어요.' });

    if (req.method === 'GET' && sub === '') {
      const rec = await backup.get(url.searchParams.get('snap'));
      return rec ? send(res, 200, rec) : send(res, 404, { error: '저장된 백업이 없어요.' });
    }
    if (req.method === 'PUT' && sub === '') {
      let body;
      try { body = JSON.parse(await readBody(req, MAX_BACKUP_BYTES + 4096, '백업 용량이 너무 커요.')); }
      catch (e) { return send(res, e.status || 400, { error: e.status === 413 ? e.message : '요청 형식이 올바르지 않아요.' }); }
      const r = await backup.put(body.data, body.baseRev);
      return r.conflict
        ? send(res, 409, { error: '다른 기기에서 더 최근에 백업했어요.', meta: r.meta })
        : send(res, 200, { meta: r.meta });
    }
    if (req.method === 'DELETE' && sub === '') { await backup.del(); return send(res, 200, { ok: true }); }
    return send(res, 404, { error: '찾을 수 없습니다.' });
  } catch (err) {
    if (err instanceof BackupError) return send(res, err.status, { error: err.message });
    console.error('backup error:', err?.message || err);
    return send(res, 500, { error: '백업 중 오류가 났어요.' });
  }
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');

    if (req.method === 'GET' && url.pathname === '/api/health') return send(res, 200, { ok: true, version: APP_VERSION });

    if (url.pathname === '/api/backup' || url.pathname.startsWith('/api/backup/')) return await handleBackup(req, res, url);

    if (req.method === 'GET' && url.pathname === '/api/status') {
      const c = checkCode(req);
      if (!c.ok) return send(res, c.status, { error: c.error });
      const u = currentUsage();
      if (aiState !== 'ok' && aiState !== 'mock' && Date.now() - aiCheckedAt > 60000) checkAiKey(); // 아직 확인 못 했거나 실패면 가끔 다시 확인
      return send(res, 200, { limit: DAILY_LIMIT, remaining: Math.max(0, DAILY_LIMIT - u.count), ai: aiState, aiCode, backup: backup.enabled, version: APP_VERSION });
    }

    if (req.method === 'POST' && url.pathname === '/api/extract') {
      const c = checkCode(req);
      if (!c.ok) return send(res, c.status, { error: c.error });

      const u = currentUsage();
      if (u.count >= DAILY_LIMIT) {
        return send(res, 429, { error: `오늘 사진 변환 횟수(${DAILY_LIMIT}장)를 모두 사용했습니다. 내일 다시 이용해 주세요.` });
      }
      // 확인 직후(await 이전)에 한 칸을 예약해야 동시 요청이 한도를 넘지 못한다
      u.count += 1;
      let body;
      try { body = JSON.parse(await readBody(req)); }
      catch (e) {
        u.count = Math.max(0, u.count - 1);
        return send(res, e.status || 400, { error: e.status === 413 ? e.message : '요청 형식이 올바르지 않습니다.' });
      }

      await saveUsage();
      try {
        const raw = await extract(body.image);
        const seen = new Set();
        const entries = [];
        for (const e of raw.slice(0, 300)) {
          const en = clean(e.en, 60), ko = clean(e.ko, 100);
          const key = en.toLowerCase();
          if (!en || seen.has(key)) continue;
          seen.add(key); entries.push({ en, ko });
        }
        return send(res, 200, { entries, remaining: Math.max(0, DAILY_LIMIT - u.count) });
      } catch (err) {
        u.count = Math.max(0, u.count - 1); await saveUsage(); // 실패한 요청은 횟수에서 제외
        console.error('extract error:', err?.status || '', err?.message || err);
        if (err?.status === 401 || err?.status === 403) { aiState = 'bad'; aiCode = err.status; console.error(`사진 변환 중 인증 거부(HTTP ${err.status})${wsHint()}`); }
        const status = err?.userFacing ? err.status : 502;
        // 원인을 구분할 수 있게 하되, 영문 기술 메시지는 그대로 보여 주지 않는다
        const msg = err?.userFacing ? err.message
          : err?.status === 401 || err?.status === 403 ? `서버에 등록된 API 키가 올바르지 않거나 권한이 없습니다. 보호자에게 알려 주세요. (오류 ${err.status})`
          : err?.status === 400 && /credit balance/i.test(err?.message || '') ? 'AI 사용 크레딧이 부족합니다. 보호자에게 알려 주세요.'
          : '사진 변환 중 문제가 발생했습니다. 잠시 후 다시 시도해 주세요.';
        return send(res, status, { error: msg });
      }
    }

    // await 필수: 없으면 serveStatic 안의 오류가 이 try/catch를 빠져나가 서버 전체가 종료됨
    if (req.method === 'GET' || req.method === 'HEAD') return await serveStatic(req, res);
    res.writeHead(405); res.end();
  } catch (err) {
    console.error(err);
    if (!res.headersSent) send(res, 500, { error: '서버 오류가 발생했습니다.' });
  }
});

server.listen(PORT, () => {
  console.log(`WordSnap 서버 시작: http://localhost:${PORT} (모델: ${MOCK ? 'MOCK' : MODEL}, 하루 ${DAILY_LIMIT}장)`);
});
