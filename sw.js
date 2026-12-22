// 惠鉅每日收支入口 — Service Worker（僅快取 App 外殼，資料不快取）
// v3：JS 檔案一律走網路不經快取，避免程式更新後瀏覽器仍跑舊版（2026-12-22 登入問題教訓）。
const CACHE = 'hj-acct-v3';
const SHELL = ['/', '/index.html', '/seed.json', '/manifest.webmanifest'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.indexOf('/api/') === 0) return;
  if (url.pathname.slice(-3) === '.js') return; // JS 不攔截、永遠拿最新版
  e.respondWith(
    fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match(e.request))
  );
});
