// 가짜 Upstash Redis(REST): GET / SET(NX·EX) / DEL, POST / 와 POST /pipeline, Bearer 토큰 확인
// 제어용: POST /__fail {mode:'down'|'ok'} · GET /__dump · POST /__seed {key,value} · GET /__stats · POST /__reset
const http = require('http');
const TOKEN = 'tok-test';
const kv = new Map(); let mode = 'ok'; let cmds = 0; let reqs = 0; const log = [];
const run = (c) => {
  const [name, key, ...rest] = c; const n = String(name).toUpperCase(); cmds++; log.push(n);
  if (n === 'GET') return { result: kv.has(key) ? kv.get(key) : null };
  if (n === 'DEL') { const had = kv.delete(key); return { result: had ? 1 : 0 }; }
  if (n === 'SET') {
    const val = rest[0]; const opts = rest.slice(1).map(String);
    if (opts.includes('NX') && kv.has(key)) return { result: null };
    kv.set(key, val); return { result: 'OK' };
  }
  return { error: `ERR unknown command '${name}'` };
};
http.createServer((req, res) => {
  let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => {
    const out = (st, o) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/__fail') { mode = JSON.parse(b).mode; return out(200, { mode }); }
    if (req.url === '/__dump') return out(200, Object.fromEntries(kv));
    if (req.url === '/__seed') { const { key, value } = JSON.parse(b); kv.set(key, value); return out(200, {}); }
    if (req.url === '/__stats') return out(200, { cmds, reqs, log });
    if (req.url === '/__reset') { kv.clear(); cmds = 0; reqs = 0; log.length = 0; mode = 'ok'; return out(200, {}); }
    reqs++;
    if (mode === 'down') return req.socket.destroy();
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return out(401, { error: 'Unauthorized' });
    let body; try { body = JSON.parse(b); } catch { return out(400, { error: 'ERR invalid body' }); }
    if (req.url === '/pipeline') return out(200, body.map(run));
    if (req.url === '/') { const r = run(body); return out(r.error ? 400 : 200, r); }
    out(404, { error: 'not found' });
  });
}).listen(4997, () => console.log('fake upstash :4997'));
