// 화면 파일을 폰에 저장해 두어, 인터넷이 끊겨도 「필수 문장」은 열리게 한다.
const CACHE = 'tongyeok-v7';
const FILES = ['./', 'index.html', 'style.css?v=7', 'app.js?v=7', 'kana.js?v=7', 'phrases.js?v=7', 'icon.svg', 'manifest.webmanifest'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  // 새 파일을 먼저 받고, 안 되면 저장해 둔 것을 쓴다
  e.respondWith(
    fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
