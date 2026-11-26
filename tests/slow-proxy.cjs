// 잠든 무료 서버 흉내: DELAY 파일에 적힌 밀리초만큼 응답을 늦춰 3113으로 전달
const http = require('http'); const fs = require('fs');
const DELAY_FILE = process.argv[2];
http.createServer((req, res) => {
  const delay = Number(fs.readFileSync(DELAY_FILE, 'utf8') || 0);
  setTimeout(() => {
    const up = http.request({ port: 3113, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  }, delay);
}).listen(3400);
