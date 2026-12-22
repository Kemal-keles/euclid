// Uygulamayı çevrimdışı çalıştırır. Sürüm değişince önbellek adı da değişir (build.mjs doldurur).
const CACHE = '__CACHE__', FILES = __FILES__;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(Object.entries(FILES).map(([f, integrity]) => new Request(f, { cache: 'reload', integrity })))));
});
// 'ozalit-' ve 'hizli-dwg-': uygulamanın eski adları; eski adreslerden kalan önbellek de temizlenir.
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => /^(euclid|ozalit|hizli-dwg)-/.test(k) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit || fetch(e.request)));
});
