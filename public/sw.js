// 앱 화면 파일은 캐시에서 즉시 보여 주고(무료 서버가 잠들어 있어도 바로 열림),
// 뒤에서 새 버전을 받아 다음 실행 때 반영합니다. /api 요청은 캐시하지 않습니다.
const CACHE = 'wordsnap-v3';
const SHELL = ['/', '/style.css', '/app.js', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  // cache:'reload' — 브라우저가 가진 옛 파일을 쓰지 않고 서버에서 새로 받는다
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(SHELL.map((u) => c.add(new Request(u, { cache: 'reload' }))))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  const key = e.request.mode === 'navigate' ? '/' : e.request;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(key);
    // no-cache: 브라우저 HTTP 캐시(max-age)에 막혀 옛 파일을 다시 저장하지 않도록 서버에 확인
    const fresh = fetch(e.request, { cache: 'no-cache' }).then((res) => {
      if (res.ok) cache.put(key, res.clone());
      return res;
    });
    if (cached) { e.waitUntil(fresh.catch(() => {})); return cached; }
    return fresh.catch(() => cache.match('/'));
  }));
});
