// 離線支援：網頁本體和行程資料都先抓網路（才拿得到新版），沒網路或太慢才用快取；地圖圖磚看過的會留著
// 改了快取方式時把 VERSION 加一，舊快取會被清掉
const VERSION = 'v2';
const NET_TIMEOUT = 4000; // 網路超過這麼久沒回應就先用快取
const SHELL = `shell-${VERSION}`;
const DATA = `data-${VERSION}`;
const TILES = `tiles-${VERSION}`;
const MAX_TILES = 600;

const SHELL_FILES = [
  './',
  'index.html',
  'style.css',
  'app.js',
  'icon.svg',
  'manifest.webmanifest',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => ![SHELL, DATA, TILES].includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;

  // 行程資料：網路優先
  if (url.pathname.endsWith('.json') && url.origin === location.origin) {
    const key = url.origin + url.pathname; // 忽略 ?v= 參數
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          const copy = res.clone();
          caches.open(DATA).then((c) => c.put(key, copy));
          return res;
        })
        .catch(() => caches.match(key))
    );
    return;
  }

  // 地圖圖磚：快取優先，背景更新
  if (url.hostname.endsWith('tile.openstreetmap.org')) {
    e.respondWith(
      caches.open(TILES).then(async (cache) => {
        const hit = await cache.match(e.request);
        const net = fetch(e.request)
          .then((res) => {
            cache.put(e.request, res.clone()).then(() => trim(TILES, MAX_TILES));
            return res;
          })
          .catch(() => hit);
        return hit || net;
      })
    );
    return;
  }

  // 網頁本體（同網域）：網路優先，失敗或太慢才用快取，改版後重新整理就會拿到新程式
  if (url.origin === location.origin) {
    e.respondWith(networkFirst(e.request));
    return;
  }

  // 其他外部檔案（Leaflet，網址帶版本號）：快取優先
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});

async function networkFirst(request) {
  const cache = await caches.open(SHELL);
  // 一般檔案略過瀏覽器 HTTP 快取；頁面導覽保持原樣，避免轉址出錯
  const net = (request.mode === 'navigate' ? fetch(request) : fetch(request, { cache: 'no-cache' })).then((res) => {
    if (res.ok) cache.put(request, res.clone());
    return res;
  });
  const timeout = new Promise((resolve) => setTimeout(resolve, NET_TIMEOUT));
  const hit = cache.match(request, { ignoreSearch: true });
  // 先等網路；網路太慢時有快取就先用快取
  const first = await Promise.race([net.catch(() => null), timeout.then(() => null)]);
  if (first) return first;
  return (await hit) || net;
}
