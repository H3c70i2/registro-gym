// Guarda la app en el celular para que abra sin internet.
const CACHE = 'registro-gym-v82';
// las animaciones van aparte: no se borran cuando la app cambia de versión
const CACHE_ANIM = 'registro-gym-anim', revisadas = new Set();
const ARCHIVOS = ['./', 'index.html', 'local.js', 'motor.js', 'dashboard.html', 'manifest.json', 'icono.svg', 'icono-192.png', 'icono-512.png', 'icono-180.png', 'icono-maskable-512.png', 'iconos.js', 'equipos.json', 'reglas_musculos.json', 'anim/animaciones.json'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== CACHE_ANIM).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const url = new URL(r.url);
  // animaciones: primero la guardada; una vez por arranque revisa si el archivo cambió, para la próxima
  if (url.origin === location.origin && /\/anim\/[^/]+\.webp$/.test(url.pathname)) {
    const traer = () => fetch(r, {cache: 'no-cache'}).then(async res => { if (res.ok) { const c = res.clone(); await (await caches.open(CACHE_ANIM)).put(r, c); } return res; });
    const guardada = caches.open(CACHE_ANIM).then(c => c.match(r));
    e.respondWith(guardada.then(x => { if (!x) revisadas.add(r.url); return x || traer(); }).catch(() => Response.error()));
    e.waitUntil(guardada.then(x => { if (x && !revisadas.has(r.url)) { revisadas.add(r.url); return traer(); } }).catch(() => {}));
    return;
  }
  // la app: primero la versión nueva si hay internet, si no la guardada
  if (url.origin === location.origin) {
    e.respondWith(fetch(r, {cache: 'no-cache'}).then(res => { if (res.ok) { const c = res.clone(); caches.open(CACHE).then(x => x.put(r, c)); } return res; }).catch(() => caches.match(r, {ignoreSearch: true}).then(x => x || caches.match('index.html'))));
  } else if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(caches.match(r).then(x => x || fetch(r).then(res => { const c = res.clone(); caches.open(CACHE).then(k => k.put(r, c)); return res; })));
  }
});
